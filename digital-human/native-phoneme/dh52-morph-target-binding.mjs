/**
 * DH-52 — GLB morph-target viseme binding and CPU frame sampler.
 * No Three.js dependency: accepts the morphTargetDictionary and
 * morphTargetInfluences shape exposed by THREE.Mesh / GLTF mesh primitives.
 */
const finite=Number.isFinite;
const SHA256=/^[a-f0-9]{64}$/i;
const clamp=(n,min=0,max=1)=>Math.max(min,Math.min(max,n));

function validateTimeline(timeline){
 if(!timeline||timeline.schema!=="aivault.dh51.performance-timeline.v1"||
    !Array.isArray(timeline.tracks))throw new TypeError("DH52_DH51_TIMELINE_REQUIRED");
 const track=timeline.tracks.find(t=>t.trackId==="face.mouth.viseme");
 if(!track||!Array.isArray(track.events))throw new TypeError("DH52_VISEME_TRACK_REQUIRED");
 if(timeline.sourceAudioSha256!=null&&!SHA256.test(timeline.sourceAudioSha256))
  throw new TypeError("DH52_SOURCE_AUDIO_SHA256_INVALID");
 for(const [i,e] of track.events.entries()){
  if(!finite(e.startMs)||!finite(e.endMs)||e.startMs<0||e.endMs<=e.startMs||
     !finite(e.blendInMs)||!finite(e.blendOutMs)||e.blendInMs<0||e.blendOutMs<0||
     e.blendInMs>(e.endMs-e.startMs)/2||e.blendOutMs>(e.endMs-e.startMs)/2||
     typeof e.viseme!=="string"||!e.viseme)
   throw new RangeError("DH52_EVENT_INVALID_"+i);
 }
 return track;
}

export function bindDH52MorphTargets(mesh,timeline,visemeToMorphTarget){
 const track=validateTimeline(timeline);
 if(!mesh||!mesh.morphTargetDictionary||!Array.isArray(mesh.morphTargetInfluences))
  throw new TypeError("DH52_MORPH_MESH_REQUIRED");
 if(!visemeToMorphTarget||typeof visemeToMorphTarget!=="object"||Array.isArray(visemeToMorphTarget))
  throw new TypeError("DH52_VISEME_MAP_REQUIRED");
 const dictionary=mesh.morphTargetDictionary;
 const mapping={};
 const missing=[];
 for(const viseme of new Set(track.events.map(e=>e.viseme))){
  const name=visemeToMorphTarget[viseme];
  if(typeof name!=="string"||!name){missing.push({viseme,reason:"NO_MAPPING"});continue;}
  const index=dictionary[name];
  if(!Number.isInteger(index)||index<0||index>=mesh.morphTargetInfluences.length){
   missing.push({viseme,morphTarget:name,reason:"TARGET_NOT_FOUND"});continue;
  }
  mapping[viseme]={name,index};
 }
 const required=track.events.filter(e=>e.status==="READY");
 const unresolved=required.filter(e=>!mapping[e.viseme]);
 return {
  schema:"aivault.dh52.morph-binding.v1",
  meshName:typeof mesh.name==="string"?mesh.name:"",
  morphTargetCount:mesh.morphTargetInfluences.length,
  mapping,missing,readyEventCount:required.length,
  unresolvedReadyEventCount:unresolved.length,
  status:unresolved.length?"REQUIRES_REVIEW":"BOUND",
  sourceAudioSha256:timeline.sourceAudioSha256??null,
  policy:"NO_AUTOMATIC_MORPH_TARGET_GUESSING"
 };
}

export function sampleDH52MorphFrame(binding,timeline,timeMs){
 if(!binding||binding.schema!=="aivault.dh52.morph-binding.v1"||
    !binding.mapping||!finite(binding.morphTargetCount)||binding.morphTargetCount<0)
  throw new TypeError("DH52_BINDING_REQUIRED");
 if(!finite(timeMs)||timeMs<0)throw new RangeError("DH52_TIME_INVALID");
 const track=validateTimeline(timeline);
 if(binding.sourceAudioSha256!== (timeline.sourceAudioSha256??null))
  throw new TypeError("DH52_SOURCE_AUDIO_MISMATCH");
 const weights=Array(binding.morphTargetCount).fill(0);
 const active=[];
 for(const event of track.events){
  if(event.status!=="READY"||timeMs<event.startMs||timeMs>=event.endMs)continue;
  const target=binding.mapping[event.viseme];
  if(!target)continue;
  const elapsed=timeMs-event.startMs,remaining=event.endMs-timeMs;
  const inWeight=event.blendInMs===0?1:clamp(elapsed/event.blendInMs);
  const outWeight=event.blendOutMs===0?1:clamp(remaining/event.blendOutMs);
  const weight=Math.min(inWeight,outWeight);
  weights[target.index]=Math.max(weights[target.index],weight);
  active.push({viseme:event.viseme,morphTarget:target.name,index:target.index,weight});
 }
 return {schema:"aivault.dh52.morph-frame.v1",timeMs,weights,active,
  sourceAudioSha256:timeline.sourceAudioSha256??null};
}

export function applyDH52MorphFrame(mesh,binding,timeline,timeMs){
 if(!mesh||!Array.isArray(mesh.morphTargetInfluences)||
    mesh.morphTargetInfluences.length!==binding?.morphTargetCount)
  throw new TypeError("DH52_MESH_BINDING_MISMATCH");
 const frame=sampleDH52MorphFrame(binding,timeline,timeMs);
 for(let i=0;i<frame.weights.length;i++)mesh.morphTargetInfluences[i]=frame.weights[i];
 return frame;
}
