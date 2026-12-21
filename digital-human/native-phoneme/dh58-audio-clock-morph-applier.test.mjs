import test from "node:test";
import assert from "node:assert/strict";
import {selectDH58FrameAtAudioTime,applyDH58MorphFrame,createDH58MorphPlayer} from "./dh58-audio-clock-morph-applier.mjs";
const sha="e".repeat(64);
function timeline(){return {sourceAudioSha256:sha,durationMs:1000,frameRate:24,frames:[
 {frameIndex:0,timeMs:0,nodes:[{nodeId:"face",weights:[0,.1]},{nodeId:"jaw",weights:[.2]}]},
 {frameIndex:1,timeMs:41.667,nodes:[{nodeId:"face",weights:[.5,.6]},{nodeId:"jaw",weights:[.7]}]},
 {frameIndex:2,timeMs:83.333,nodes:[{nodeId:"face",weights:[1,.9]},{nodeId:"jaw",weights:[1]}]}
]};}
test("selects the latest frame not later than supplied audio clock",()=>{
 const t=timeline();assert.equal(selectDH58FrameAtAudioTime(t,0).frameIndex,0);
 assert.equal(selectDH58FrameAtAudioTime(t,60).frameIndex,1);
 assert.equal(selectDH58FrameAtAudioTime(t,100).frameIndex,2);
 assert.equal(selectDH58FrameAtAudioTime(t,5000).frameIndex,2);
});
test("applies all mapped morph weights to resolved scene nodes",()=>{
 const scene={face:{morphTargetInfluences:[0,0]},jaw:{morphTargetInfluences:[0]}};
 const result=applyDH58MorphFrame({timeline:timeline(),audioTimeMs:60,resolveNode:id=>scene[id]});
 assert.deepEqual(scene.face.morphTargetInfluences,[.5,.6]);
 assert.deepEqual(scene.jaw.morphTargetInfluences,[.7]);
 assert.equal(result.appliedNodeCount,2);assert.equal(result.sourceAudioSha256,sha);
});
test("validates every destination before mutating any node",()=>{
 const scene={face:{morphTargetInfluences:[0,0]},jaw:{morphTargetInfluences:[]}};
 assert.throws(()=>applyDH58MorphFrame({timeline:timeline(),audioTimeMs:60,resolveNode:id=>scene[id]}),/MORPH_TARGET_COUNT_MISMATCH/);
 assert.deepEqual(scene.face.morphTargetInfluences,[0,0]);
});
test("rejects missing resolvers, missing scene nodes and invalid audio time",()=>{
 assert.throws(()=>applyDH58MorphFrame({timeline:timeline(),audioTimeMs:0}),/NODE_RESOLVER_REQUIRED/);
 assert.throws(()=>applyDH58MorphFrame({timeline:timeline(),audioTimeMs:0,resolveNode:()=>null}),/SCENE_NODE_OR_MORPH_INFLUENCES_MISSING/);
 assert.throws(()=>selectDH58FrameAtAudioTime(timeline(),-1),/AUDIO_TIME_INVALID/);
});
test("rejects duplicate node ids, malformed weights and source provenance",()=>{
 const a=timeline();a.frames[0].nodes.push({nodeId:"face",weights:[1]});
 assert.throws(()=>selectDH58FrameAtAudioTime(a,0),/NODE_WEIGHTS_INVALID/);
 const b=timeline();b.frames[0].nodes[0].weights[0]=NaN;
 assert.throws(()=>selectDH58FrameAtAudioTime(b,0),/NODE_WEIGHTS_INVALID/);
 const c=timeline();c.sourceAudioSha256="bad";
 assert.throws(()=>selectDH58FrameAtAudioTime(c,0),/MORPH_TIMELINE_REQUIRED/);
});

test("live player validates and resolves scene nodes once, then applies by audio clock",()=>{
 const scene={face:{morphTargetInfluences:[0,0]},jaw:{morphTargetInfluences:[0]}};
 const calls=[];const player=createDH58MorphPlayer({timeline:timeline(),resolveNode:id=>{calls.push(id);return scene[id];}});
 assert.deepEqual(calls,["face","jaw"]);
 const a=player.applyAtAudioTime(60),b=player.applyAtAudioTime(100);
 assert.equal(a.frameIndex,1);assert.equal(b.frameIndex,2);
 assert.deepEqual(calls,["face","jaw"]);
 assert.deepEqual(scene.face.morphTargetInfluences,[1,.9]);
});
test("live player rejects a missing node before creating a partial scene update",()=>{
 const scene={face:{morphTargetInfluences:[0,0]}};
 assert.throws(()=>createDH58MorphPlayer({timeline:timeline(),resolveNode:id=>scene[id]}),/SCENE_NODE_OR_MORPH_INFLUENCES_MISSING/);
 assert.deepEqual(scene.face.morphTargetInfluences,[0,0]);
});

test("live player snapshots validated timeline data against caller mutation",()=>{
 const source=timeline();
 const scene={face:{morphTargetInfluences:[0,0]},jaw:{morphTargetInfluences:[0]}};
 const player=createDH58MorphPlayer({timeline:source,resolveNode:id=>scene[id]});
 source.frames[1].nodes[0].weights[0]=NaN;
 source.frames[1].nodes[0].nodeId="untrusted-after-validation";
 const result=player.applyAtAudioTime(60);
 assert.equal(result.frameIndex,1);
 assert.deepEqual(scene.face.morphTargetInfluences,[.5,.6]);
});
