import test from "node:test";
import assert from "node:assert/strict";
import {createDH56FaceControlTimeline} from "./dh56-coarticulated-face-controls.mjs";
const sha="c".repeat(64);
function input() {
  return {transitionMs:100,visemeDefinitions:{
    open:{jawOpen:1,mouthWide:.1},wide:{jawOpen:.1,mouthWide:1}
  },timeline:{sourceAudioSha256:sha,durationMs:1000,frameRate:30,
    phonemes:[
      {status:"resolved",viseme:"open",startMs:0,endMs:500,meanScore:1},
      {status:"resolved",viseme:"wide",startMs:500,endMs:900,meanScore:.8},
      {status:"unresolved",viseme:null,startMs:900,endMs:1000,meanScore:.2}
    ],frames:Array.from({length:30},(_,i)=>({pitchEventType:i>10?"VIBRATO_CANDIDATE":null,medianF0Hz:220}))}};
}
test("emits deterministic normalized control frames and carries source provenance",()=>{
  const out=createDH56FaceControlTimeline(input());
  assert.equal(out.frameCount,30);assert.equal(out.sourceAudioSha256,sha);
  assert.equal(out.frames[0].controls.jawOpen,1);
  assert.equal(out.frames[0].controls.mouthWide,.1);
  assert.equal(out.rendererApplied,false);
});
test("smoothly coarticulates adjacent visemes without inventing a mapping",()=>{
  const out=createDH56FaceControlTimeline(input());
  const before=out.frames[14].controls.mouthWide;
  const after=out.frames[15].controls.mouthWide;
  assert.ok(after>before);
  assert.ok(out.frames.some(f=>f.status==="coarticulated_transition"));
  const a=input();delete a.visemeDefinitions.wide;
  assert.throws(()=>createDH56FaceControlTimeline(a),/VISEME_DEFINITION_MISSING/);
});
test("scales mouth control by supplied confidence and keeps unresolved phones neutral",()=>{
  const a=input();const out=createDH56FaceControlTimeline(a);
  assert.ok(Math.abs(out.frames[25].controls.jawOpen-.08)<1e-9);
  assert.equal(out.frames[29].controls.jawOpen,0);
});
test("carries pitch metadata without allowing it to change mouth controls",()=>{
  const a=input(),b=input();
  b.timeline.frames.forEach(f=>{f.pitchEventType="PITCH_GLIDE_CANDIDATE";f.medianF0Hz=440;});
  const x=createDH56FaceControlTimeline(a),y=createDH56FaceControlTimeline(b);
  assert.deepEqual(x.frames.map(f=>f.controls),y.frames.map(f=>f.controls));
  assert.equal(y.frames[0].pitchEventType,"PITCH_GLIDE_CANDIDATE");
});
test("rejects invalid provenance, control values, transitions and frame budgets",()=>{
  const a=input();a.timeline.sourceAudioSha256="bad";
  assert.throws(()=>createDH56FaceControlTimeline(a),/SOURCE_HASH_REQUIRED/);
  const b=input();b.visemeDefinitions.open.jawOpen=2;
  assert.throws(()=>createDH56FaceControlTimeline(b),/CONTROL_VALUE_INVALID/);
  const c=input();c.transitionMs=300;
  assert.throws(()=>createDH56FaceControlTimeline(c),/TRANSITION_INVALID/);
  const d=input();d.timeline.durationMs=600000;d.timeline.frameRate=60;
  assert.throws(()=>createDH56FaceControlTimeline(d),/FRAME_BUDGET_EXCEEDED/);
});

test("rejects upstream frame-rate/count mismatch and does not blend across silence gaps",()=>{
  const a=input();a.timeline.frames.pop();
  assert.throws(()=>createDH56FaceControlTimeline(a),/UPSTREAM_FRAME_COUNT_MISMATCH/);
  const b=input();b.timeline.phonemes[1].startMs=600;b.timeline.phonemes[1].endMs=900;
  const out=createDH56FaceControlTimeline(b);
  const gapFrame=out.frames.find(f=>f.timeMs>=550&&f.timeMs<600);
  assert.equal(gapFrame.status,"silence_or_unaligned");
  assert.equal(gapFrame.controls.jawOpen,0);
});
