/**
 * DH-57 maps DH-56 normalized controls to verified caller-supplied glTF morph-target metadata.
 * It does not parse GLB files or mutate a renderer.
 */
const finite=Number.isFinite;
const HASH=/^[a-f0-9]{64}$/i;
const MAX_FRAMES=30000,MAX_NODES=256,MAX_TARGETS_PER_NODE=256,MAX_CHANNELS=64;
function validate(input){
 const {faceControlTimeline,modelManifest,channelBindings}=input??{};
 if(!faceControlTimeline||!Array.isArray(faceControlTimeline.frames)||
  typeof faceControlTimeline.sourceAudioSha256!=="string"||!HASH.test(faceControlTimeline.sourceAudioSha256))
  throw new TypeError("DH57_FACE_CONTROL_TIMELINE_REQUIRED");
 if(!finite(faceControlTimeline.durationMs)||faceControlTimeline.durationMs<=0||
  !Number.isInteger(faceControlTimeline.frameRate)||faceControlTimeline.frameRate<24||faceControlTimeline.frameRate>60)
  throw new RangeError("DH57_TIMELINE_RANGE_INVALID");
 const expectedFrames=Math.ceil(faceControlTimeline.durationMs*faceControlTimeline.frameRate/1000);
 if(expectedFrames>MAX_FRAMES||faceControlTimeline.frames.length!==expectedFrames)
  throw new RangeError("DH57_FRAME_BUDGET_OR_COUNT_INVALID");
 if(!modelManifest||!Array.isArray(modelManifest.nodes)||!modelManifest.nodes.length||modelManifest.nodes.length>MAX_NODES)
  throw new TypeError("DH57_MODEL_MANIFEST_REQUIRED");
 if(!Array.isArray(channelBindings)||!channelBindings.length||channelBindings.length>MAX_CHANNELS)
  throw new TypeError("DH57_CHANNEL_BINDINGS_REQUIRED");
 const nodes=new Map();
 for(const node of modelManifest.nodes){
  if(!node||typeof node.nodeId!=="string"||!node.nodeId.trim()||
   !Array.isArray(node.morphTargets)||node.morphTargets.length>MAX_TARGETS_PER_NODE||nodes.has(node.nodeId))
   throw new TypeError("DH57_MODEL_NODE_INVALID");
  const targets=new Map();
  for(const target of node.morphTargets){
   if(!target||!Number.isInteger(target.index)||target.index<0||target.index>=node.morphTargets.length||
    typeof target.name!=="string"||!target.name.trim()||targets.has(target.index)||
    !finite(target.defaultWeight??0))
    throw new TypeError("DH57_MORPH_TARGET_INVALID");
   const minWeight=target.minWeight??-1,maxWeight=target.maxWeight??1,defaultWeight=target.defaultWeight??0;
   if(!finite(minWeight)||!finite(maxWeight)||minWeight>maxWeight||
    defaultWeight<minWeight||defaultWeight>maxWeight)
    throw new RangeError("DH57_MORPH_TARGET_RANGE_INVALID");
   targets.set(target.index,{...target,minWeight,maxWeight,defaultWeight});
  }
  if(targets.size!==node.morphTargets.length)throw new RangeError("DH57_MORPH_TARGET_INDEX_GAP");
  nodes.set(node.nodeId,{nodeId:node.nodeId,targets});
 }
 const seenChannels=new Set(),seenTargets=new Set(),bindings=[];
 for(const binding of channelBindings){
  if(!binding||typeof binding.channel!=="string"||! /^[a-z][a-zA-Z0-9_]{0,47}$/.test(binding.channel)||
   typeof binding.nodeId!=="string"||!Number.isInteger(binding.targetIndex))
   throw new TypeError("DH57_BINDING_INVALID");
  const node=nodes.get(binding.nodeId),target=node?.targets.get(binding.targetIndex);
  if(!target)throw new Error("DH57_TARGET_NOT_FOUND_"+binding.channel);\n  if(binding.targetName!==undefined&&binding.targetName!==target.name)throw new Error("DH57_TARGET_NAME_MISMATCH_"+binding.channel);
  const key=binding.nodeId+":"+binding.targetIndex;
  if(seenTargets.has(key))throw new Error("DH57_DUPLICATE_TARGET_BINDING");
  const zeroWeight=binding.zeroWeight??target.defaultWeight,oneWeight=binding.oneWeight??target.maxWeight;
  if(!finite(zeroWeight)||!finite(oneWeight)||zeroWeight<target.minWeight||zeroWeight>target.maxWeight||
   oneWeight<target.minWeight||oneWeight>target.maxWeight)
   throw new RangeError("DH57_BINDING_WEIGHT_OUT_OF_RANGE");
  seenChannels.add(binding.channel);seenTargets.add(key);
  bindings.push({channel:binding.channel,nodeId:binding.nodeId,targetIndex:binding.targetIndex,targetName:target.name,zeroWeight,oneWeight});
 }
 for(let i=0;i<faceControlTimeline.frames.length;i++){
  const frame=faceControlTimeline.frames[i];
  if(!frame||frame.frameIndex!==i||!finite(frame.timeMs)||frame.timeMs<0||frame.timeMs>faceControlTimeline.durationMs||\n   (i>0&&frame.timeMs<=faceControlTimeline.frames[i-1].timeMs)||!frame.controls||typeof frame.controls!=="object")
   throw new TypeError("DH57_CONTROL_FRAME_INVALID_"+i);
  for(const binding of bindings){
   const value=frame.controls[binding.channel];
   if(!finite(value)||value<0||value>1)throw new RangeError("DH57_CONTROL_CHANNEL_INVALID_"+binding.channel);
  }
 }
 return {faceControlTimeline,nodes,bindings};
}
export function createDH57GltfMorphTimeline(input){
 const {faceControlTimeline,nodes,bindings}=validate(input);
 const nodeOrder=[...nodes.values()].map(node=>({nodeId:node.nodeId,targetCount:node.targets.size,
  defaults:Array.from({length:node.targets.size},(_,i)=>node.targets.get(i).defaultWeight)}));
 const frames=faceControlTimeline.frames.map(frame=>{
  const weights=new Map(nodeOrder.map(node=>[node.nodeId,[...node.defaults]]));
  for(const binding of bindings){
   const value=frame.controls[binding.channel];
   weights.get(binding.nodeId)[binding.targetIndex]=Number((binding.zeroWeight+
    (binding.oneWeight-binding.zeroWeight)*value).toFixed(6));
  }
  return {frameIndex:frame.frameIndex,timeMs:frame.timeMs,
   nodes:nodeOrder.map(node=>({nodeId:node.nodeId,weights:weights.get(node.nodeId)}))};
 });
 return {schemaVersion:"1.0.0",method:"DH57_CALLER_VERIFIED_GLTF_MORPH_BINDINGS",
  sourceAudioSha256:faceControlTimeline.sourceAudioSha256,durationMs:faceControlTimeline.durationMs,
  frameRate:faceControlTimeline.frameRate,frameCount:frames.length,
  bindings:bindings.map(({channel,nodeId,targetIndex,targetName,zeroWeight,oneWeight})=>({channel,nodeId,targetIndex,targetName,zeroWeight,oneWeight})),
  frames,rendererApplied:false,glbParsed:false,
  limitations:["Model node and morph-target metadata must be supplied by a glTF loader or verified manifest.",
   "Channel-to-target bindings are caller supplied; no facial anatomy mapping is inferred.",
   "This output is a morph-weight timeline and does not load GLB, deform a mesh, render frames or play audio.",
   "Target weight bounds default to [-1,1] only when the manifest omits bounds; provide actual asset bounds when known."]};
}
