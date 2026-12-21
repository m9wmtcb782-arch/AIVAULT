/**
 * DH-59 validates a loaded Three.js GLTF scene against a pinned morph manifest.
 * It binds real scene objects by node name and exact morph dictionary index.
 */
import {createDH58MorphPlayer,selectDH58FrameAtAudioTime} from "./dh58-audio-clock-morph-applier.mjs";
const SHA1=/^[a-f0-9]{40}$/i;
function validateAsset(manifest,assetGitBlobSha1){
 if(!manifest||!manifest.asset||!SHA1.test(manifest.asset.gitBlobSha1??"")||
  !SHA1.test(assetGitBlobSha1??"")||manifest.asset.gitBlobSha1.toLowerCase()!==assetGitBlobSha1.toLowerCase())
  throw new Error("DH59_ASSET_FINGERPRINT_MISMATCH");
 if(!Array.isArray(manifest.nodes)||!manifest.nodes.length)throw new TypeError("DH59_MODEL_MANIFEST_REQUIRED");
}
export function createDH59ThreeGltfSceneAdapter({gltf,modelManifest,channelBindings,assetGitBlobSha1}){
 validateAsset(modelManifest,assetGitBlobSha1);
 if(!gltf?.scene||typeof gltf.scene.traverse!=="function")throw new TypeError("DH59_LOADED_GLTF_SCENE_REQUIRED");
 if(!Array.isArray(channelBindings)||!channelBindings.length)throw new TypeError("DH59_CHANNEL_BINDINGS_REQUIRED");
 const objects=new Map(),duplicates=new Set();
 gltf.scene.traverse(object=>{
  if(typeof object?.name!=="string"||!object.name)return;
  if(objects.has(object.name))duplicates.add(object.name);
  else objects.set(object.name,object);
 });
 const resolved=new Map(),manifestNodeIds=new Set();
 for(const spec of modelManifest.nodes){
  if(!spec||typeof spec.nodeId!=="string"||!spec.nodeId.trim()||manifestNodeIds.has(spec.nodeId)||!Array.isArray(spec.morphTargets)||
   !spec.morphTargets.length)throw new TypeError("DH59_MANIFEST_NODE_INVALID");
  manifestNodeIds.add(spec.nodeId);
  if(duplicates.has(spec.nodeId))throw new Error("DH59_DUPLICATE_SCENE_NODE_NAME_"+spec.nodeId);
  const object=objects.get(spec.nodeId);
  if(!object||object.isMesh!==true||!object.morphTargetDictionary||
   !Array.isArray(object.morphTargetInfluences))
   throw new Error("DH59_MORPH_MESH_NOT_FOUND_"+spec.nodeId);
  const dictionary=object.morphTargetDictionary;
  const entries=Object.entries(dictionary);
  if(entries.length!==spec.morphTargets.length||object.morphTargetInfluences.length!==spec.morphTargets.length)
   throw new Error("DH59_MORPH_TARGET_COUNT_MISMATCH_"+spec.nodeId);
  for(const target of spec.morphTargets){
   if(!target||typeof target.name!=="string"||!Number.isInteger(target.index)||
    dictionary[target.name]!==target.index||!Object.hasOwn(dictionary,target.name))
    throw new Error("DH59_MORPH_TARGET_NAME_INDEX_MISMATCH_"+spec.nodeId+"_"+target?.index);
  }
  resolved.set(spec.nodeId,object);
 }
 for(const binding of channelBindings){
  if(!binding||typeof binding.channel!=="string"||!binding.channel.trim()||typeof binding.nodeId!=="string"||
   typeof binding.targetName!=="string"||!Number.isInteger(binding.targetIndex))
   throw new TypeError("DH59_BINDING_INVALID");
  const spec=modelManifest.nodes.find(n=>n.nodeId===binding.nodeId);
  const target=spec?.morphTargets[binding.targetIndex];
  if(!target||target.name!==binding.targetName)
   throw new Error("DH59_BINDING_MANIFEST_MISMATCH_"+binding.channel);
 }
 const resolveNode=nodeId=>resolved.get(nodeId)??null;
 const expectedBindings=new Set(channelBindings.map(binding=>
  binding.channel+"|"+binding.nodeId+"|"+binding.targetIndex+"|"+binding.targetName));
 function validateTimelineBindings(timeline,audioTimeMs){
  selectDH58FrameAtAudioTime(timeline,audioTimeMs);
  if(!Array.isArray(timeline.bindings)||!timeline.bindings.length)
   throw new Error("DH59_TIMELINE_BINDINGS_MISMATCH");
  const seenBindings=new Set();
  for(const binding of timeline.bindings){
   const key=binding.channel+"|"+binding.nodeId+"|"+binding.targetIndex+"|"+binding.targetName;
   if(!expectedBindings.has(key)||seenBindings.has(key))
    throw new Error("DH59_TIMELINE_BINDING_NOT_IN_MANIFEST");
   seenBindings.add(key);
  }
  for(const frame of timeline.frames){
   if(!Array.isArray(frame.nodes)||frame.nodes.length!==resolved.size)
    throw new Error("DH59_TIMELINE_NODE_COUNT_MISMATCH");
   const seenNodes=new Set();
   for(const item of frame.nodes){
    const actual=resolved.get(item.nodeId);
    if(!actual||seenNodes.has(item.nodeId)||!Array.isArray(item.weights)||
     item.weights.length!==actual.morphTargetInfluences.length)
     throw new Error("DH59_TIMELINE_MORPH_COUNT_MISMATCH_"+item.nodeId);
    seenNodes.add(item.nodeId);
   }
   if(seenNodes.size!==resolved.size)throw new Error("DH59_TIMELINE_NODE_SET_MISMATCH");
  }
  return true;
 }
 function createPlayer(timeline){
  validateTimelineBindings(timeline,0);
  return createDH58MorphPlayer({timeline,resolveNode});
 }
 function applyFrame({timeline,audioTimeMs}){
  validateTimelineBindings(timeline,audioTimeMs);
  return createDH58MorphPlayer({timeline,resolveNode}).applyAtAudioTime(audioTimeMs);
 }
 return {assetGitBlobSha1:modelManifest.asset.gitBlobSha1,
  resolvedNodeCount:resolved.size,verifiedBindingCount:channelBindings.length,
  resolveNode,createPlayer,applyFrame};
}
