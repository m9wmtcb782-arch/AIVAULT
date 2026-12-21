import test from "node:test";
import assert from "node:assert/strict";
import {createDH57GltfMorphTimeline} from "./dh57-gltf-morph-target-adapter.mjs";
const sha="d".repeat(64);
function input(){
 return {faceControlTimeline:{sourceAudioSha256:sha,durationMs:1000,frameRate:24,
  frames:Array.from({length:24},(_,i)=>({frameIndex:i,timeMs:i*1000/24,controls:{jawOpen:i/23,mouthWide:.25}}))},
  modelManifest:{nodes:[{nodeId:"face",morphTargets:[
   {index:0,name:"JawOpen",defaultWeight:0,minWeight:0,maxWeight:1},
   {index:1,name:"MouthWide",defaultWeight:.1,minWeight:0,maxWeight:1}]},
   {nodeId:"eye",morphTargets:[{index:0,name:"Blink",defaultWeight:0,minWeight:0,maxWeight:1}]}]},
  channelBindings:[{channel:"jawOpen",nodeId:"face",targetIndex:0,zeroWeight:0,oneWeight:1},
   {channel:"mouthWide",nodeId:"face",targetIndex:1,zeroWeight:.1,oneWeight:.9}]};
}
test("maps DH56 controls to exact caller-verified glTF target indices",()=>{
 const out=createDH57GltfMorphTimeline(input());
 assert.equal(out.sourceAudioSha256,sha);assert.equal(out.frameCount,24);
 assert.equal(out.frames[0].nodes[0].weights[0],0);
 assert.equal(out.frames[0].nodes[0].weights[1],.3);
 assert.equal(out.frames[23].nodes[0].weights[0],1);
 assert.equal(out.frames[0].nodes[1].weights[0],0);
 assert.equal(out.glbParsed,false);assert.equal(out.rendererApplied,false);
});
test("preserves unbound morph target defaults and emits independent node arrays",()=>{
 const out=createDH57GltfMorphTimeline(input());
 assert.equal(out.frames[10].nodes[1].weights[0],0);
 assert.notEqual(out.frames[0].nodes[0].weights,out.frames[1].nodes[0].weights);
});
test("rejects absent targets, duplicate target binding and invalid control values",()=>{
 const a=input();a.channelBindings[0].targetIndex=9;
 assert.throws(()=>createDH57GltfMorphTimeline(a),/TARGET_NOT_FOUND/);
 const b=input();b.channelBindings[1].targetIndex=0;
 assert.throws(()=>createDH57GltfMorphTimeline(b),/DUPLICATE_TARGET_BINDING/);
 const c=input();c.faceControlTimeline.frames[0].controls.jawOpen=2;
 assert.throws(()=>createDH57GltfMorphTimeline(c),/CONTROL_CHANNEL_INVALID/);
});
test("rejects source hash, frame-count and target weight range errors",()=>{
 const a=input();a.faceControlTimeline.sourceAudioSha256="bad";
 assert.throws(()=>createDH57GltfMorphTimeline(a),/TIMELINE_REQUIRED/);
 const b=input();b.faceControlTimeline.frames.pop();
 assert.throws(()=>createDH57GltfMorphTimeline(b),/FRAME_BUDGET_OR_COUNT_INVALID/);
 const c=input();c.channelBindings[0].oneWeight=4;
 assert.throws(()=>createDH57GltfMorphTimeline(c),/BINDING_WEIGHT_OUT_OF_RANGE/);
});
test("supports one-to-many channel fan-out and rejects duplicate target assignments",()=>{
 const a=input();a.channelBindings.push({channel:"jawOpen",nodeId:"eye",targetIndex:0,zeroWeight:0,oneWeight:1});
 const out=createDH57GltfMorphTimeline(a);
 assert.equal(out.bindings.filter(x=>x.channel==="jawOpen").length,2);
 assert.equal(out.frames[23].nodes[1].weights[0],1);
 const b=input();b.channelBindings.push({channel:"jawOpen",nodeId:"face",targetIndex:0});
 assert.throws(()=>createDH57GltfMorphTimeline(b),/DUPLICATE_TARGET_BINDING/);
 const c=input();c.channelBindings[0].targetName="WrongName";
 assert.throws(()=>createDH57GltfMorphTimeline(c),/TARGET_NAME_MISMATCH/);
});

import {readFileSync} from "node:fs";
const darkStarManifest=JSON.parse(readFileSync(new URL("./dh57-dark-star-model-manifest.json",import.meta.url),"utf8"));
const darkStarBindings=JSON.parse(readFileSync(new URL("./dh57-dark-star-channel-bindings.json",import.meta.url),"utf8"));
test("verified Dark Star GLB manifest bindings resolve to exact node, index and target names",()=>{
 assert.equal(darkStarManifest.asset.gitBlobSha1,"a73ecfec3d383ec27b9f50642e039bf1427f1c18");
 assert.deepEqual(darkStarManifest.nodes.map(n=>[n.nodeId,n.morphTargets.length]),[["H_DDS_HighRes",65],["h_TeethDown",31]]);
 const controls=Object.fromEntries(darkStarBindings.bindings.map(b=>[b.channel,.5]));
 const out=createDH57GltfMorphTimeline({faceControlTimeline:{sourceAudioSha256:"a".repeat(64),durationMs:1000,frameRate:24,frames:Array.from({length:24},(_,i)=>({frameIndex:i,timeMs:i*1000/24,controls}))},modelManifest:darkStarManifest,channelBindings:darkStarBindings.bindings});
 assert.equal(out.bindings.length,24);
 for(const b of darkStarBindings.bindings){
  const node=darkStarManifest.nodes.find(n=>n.nodeId===b.nodeId);
  assert.equal(node.morphTargets[b.targetIndex].name,b.targetName);
 }
});


import {createDH56FacialRigControls} from "./dh56-facial-rig-controls.mjs";
test("connects the mainline DH-56 rig-control output to verified Dark Star GLTF face and teeth nodes",()=>{
 const channels=Object.fromEntries(darkStarBindings.bindings.map(binding=>[binding.channel,0.6]));
 const timeline={
  sourceAudioSha256:"e".repeat(64),durationMs:1000,frameRate:24,frameCount:24,
  frames:Array.from({length:24},(_,i)=>({
   frameIndex:i,timeMs:i*1000/24,viseme:"open",visemeStatus:"mapped"
  }))
 };
 const faceControls=createDH56FacialRigControls({
  timeline,
  rig:{id:"dark-star-verified-v1",controls:Object.keys(channels).map(name=>({
   name,min:0,max:1,neutral:0
  }))},
  visemeControls:{open:channels}
 });
 const out=createDH57GltfMorphTimeline({
  faceControlTimeline:faceControls,
  modelManifest:darkStarManifest,
  channelBindings:darkStarBindings.bindings
 });
 assert.equal(out.frameCount,24);
 assert.equal(out.bindings.length,24);
 const face=out.frames[0].nodes.find(node=>node.nodeId==="H_DDS_HighRes");
 const teeth=out.frames[0].nodes.find(node=>node.nodeId==="h_TeethDown");
 assert.equal(face.weights[0],0.6);
 assert.equal(face.weights[26],0.6);
 assert.equal(teeth.weights[12],0.6);
 assert.equal(teeth.weights[29],0.6);
 assert.equal(out.sourceAudioSha256,timeline.sourceAudioSha256);
 assert.equal(out.rendererApplied,false);
});
