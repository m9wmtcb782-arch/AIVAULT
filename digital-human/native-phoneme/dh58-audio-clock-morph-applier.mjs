/**
 * DH-58 applies DH-57 morph-weight frames to a caller-resolved loaded scene node.
 * Audio time is supplied by the host; this module owns no timer or playback.
 */
const finite=Number.isFinite;
function validateTimeline(timeline){
 if(!timeline||!Array.isArray(timeline.frames)||!timeline.frames.length||
  typeof timeline.sourceAudioSha256!=="string"||!/^[a-f0-9]{64}$/i.test(timeline.sourceAudioSha256))
  throw new TypeError("DH58_MORPH_TIMELINE_REQUIRED");
 if(!finite(timeline.durationMs)||timeline.durationMs<=0||
  !Number.isInteger(timeline.frameRate)||timeline.frameRate<24||timeline.frameRate>60||
  timeline.frames.length>30000)throw new RangeError("DH58_TIMELINE_RANGE_INVALID");
 let previous=-Infinity;
 for(let i=0;i<timeline.frames.length;i++){
  const frame=timeline.frames[i];
  if(!frame||frame.frameIndex!==i||!finite(frame.timeMs)||frame.timeMs<0||
   frame.timeMs>timeline.durationMs||frame.timeMs<=previous||!Array.isArray(frame.nodes))
   throw new TypeError("DH58_FRAME_INVALID_"+i);
  previous=frame.timeMs;
  const seen=new Set();
  for(const node of frame.nodes){
   if(!node||typeof node.nodeId!=="string"||!node.nodeId.trim()||seen.has(node.nodeId)||
    !Array.isArray(node.weights)||node.weights.some(w=>!finite(w)))
    throw new TypeError("DH58_NODE_WEIGHTS_INVALID_"+i);
   seen.add(node.nodeId);
  }
 }
}
function selectValidatedFrame(timeline,audioTimeMs){
 if(!finite(audioTimeMs)||audioTimeMs<0)throw new RangeError("DH58_AUDIO_TIME_INVALID");
 const bounded=Math.min(audioTimeMs,timeline.durationMs);
 let lo=0,hi=timeline.frames.length;
 while(lo<hi){const mid=(lo+hi)>>1;if(timeline.frames[mid].timeMs<=bounded)lo=mid+1;else hi=mid;}
 return timeline.frames[Math.max(0,lo-1)];
}
export function selectDH58FrameAtAudioTime(timeline,audioTimeMs){
 validateTimeline(timeline);
 return selectValidatedFrame(timeline,audioTimeMs);
}
export function applyDH58MorphFrame({timeline,audioTimeMs,resolveNode}){
 if(typeof resolveNode!=="function")throw new TypeError("DH58_NODE_RESOLVER_REQUIRED");
 const frame=selectDH58FrameAtAudioTime(timeline,audioTimeMs);
 const updates=[];
 for(const item of frame.nodes){
  const node=resolveNode(item.nodeId);
  if(!node||!Array.isArray(node.morphTargetInfluences))
   throw new Error("DH58_SCENE_NODE_OR_MORPH_INFLUENCES_MISSING_"+item.nodeId);
  if(node.morphTargetInfluences.length<item.weights.length)
   throw new RangeError("DH58_SCENE_MORPH_TARGET_COUNT_MISMATCH_"+item.nodeId);
  updates.push({node,weights:item.weights,nodeId:item.nodeId});
 }
 // Validate every destination before mutating any scene node.
 for(const update of updates){
  for(let i=0;i<update.weights.length;i++)update.node.morphTargetInfluences[i]=update.weights[i];
 }
 return {frameIndex:frame.frameIndex,timeMs:frame.timeMs,audioTimeMs,
  sourceAudioSha256:timeline.sourceAudioSha256,appliedNodeCount:updates.length,
  appliedMorphWeightCount:updates.reduce((sum,x)=>sum+x.weights.length,0)};
}

/**
 * Creates a reusable live player. Timeline validation and scene-node resolution happen once,
 * not on every animation frame. Call applyAtAudioTime() from the host audio/render clock.
 */
function snapshotTimeline(timeline){
 return {
  sourceAudioSha256:timeline.sourceAudioSha256,
  durationMs:timeline.durationMs,
  frameRate:timeline.frameRate,
  frames:timeline.frames.map(frame=>({
   frameIndex:frame.frameIndex,
   timeMs:frame.timeMs,
   nodes:frame.nodes.map(node=>({nodeId:node.nodeId,weights:[...node.weights]}))
  }))
 };
}
export function createDH58MorphPlayer({timeline,resolveNode}){
 if(typeof resolveNode!=="function")throw new TypeError("DH58_NODE_RESOLVER_REQUIRED");
 validateTimeline(timeline);
 const snapshot=snapshotTimeline(timeline);
 const maxWeights=new Map();
 for(const frame of snapshot.frames)for(const item of frame.nodes)
  maxWeights.set(item.nodeId,Math.max(maxWeights.get(item.nodeId)??0,item.weights.length));
 const sceneNodes=new Map();
 for(const [nodeId,count] of maxWeights){
  const node=resolveNode(nodeId);
  if(!node||!Array.isArray(node.morphTargetInfluences))
   throw new Error("DH58_SCENE_NODE_OR_MORPH_INFLUENCES_MISSING_"+nodeId);
  if(node.morphTargetInfluences.length<count)
   throw new RangeError("DH58_SCENE_MORPH_TARGET_COUNT_MISMATCH_"+nodeId);
  sceneNodes.set(nodeId,node);
 }
 return {applyAtAudioTime(audioTimeMs){
  const frame=selectValidatedFrame(snapshot,audioTimeMs);
  const updates=frame.nodes.map(item=>({node:sceneNodes.get(item.nodeId),weights:item.weights,nodeId:item.nodeId}));
  for(const update of updates){
   if(!update.node||!Array.isArray(update.node.morphTargetInfluences)||
    update.node.morphTargetInfluences.length<update.weights.length)
    throw new Error("DH58_SCENE_NODE_CHANGED_"+update.nodeId);
  }
  for(const update of updates)for(let i=0;i<update.weights.length;i++)
   update.node.morphTargetInfluences[i]=update.weights[i];
  return {frameIndex:frame.frameIndex,timeMs:frame.timeMs,audioTimeMs,
   sourceAudioSha256:timeline.sourceAudioSha256,appliedNodeCount:updates.length,
   appliedMorphWeightCount:updates.reduce((sum,x)=>sum+x.weights.length,0)};
 }};
}
