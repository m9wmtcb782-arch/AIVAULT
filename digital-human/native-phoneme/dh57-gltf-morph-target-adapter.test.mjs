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
