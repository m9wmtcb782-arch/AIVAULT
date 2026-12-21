import test from "node:test";
import assert from "node:assert/strict";
import { createDH56FacialRigControls } from "./dh56-facial-rig-controls.mjs";
import { createDH55PhonemeVisemeTimeline } from "./dh55-phoneme-viseme-sync.mjs";

const sha = "d".repeat(64);
function input() {
  return {
    timeline: {
      durationMs: 1000, frameRate: 24, frameCount: 3, sourceAudioSha256: sha,
      frames: [
        { frameIndex: 0, timeMs: 0, viseme: "open", visemeStatus: "mapped" },
        { frameIndex: 1, timeMs: 41.667, viseme: "wide", visemeStatus: "mapped" },
        { frameIndex: 2, timeMs: 83.333, viseme: null, visemeStatus: "not_applicable" }
      ]
    },
    rig: { id: "test-face-v1", controls: [
      { name: "jawOpen", min: 0, max: 1, neutral: 0 },
      { name: "mouthWide", min: 0, max: 1, neutral: 0 },
      { name: "smile", min: 0, max: 1, neutral: 0.1 }
    ] },
    visemeControls: {
      open: { jawOpen: 0.8 },
      wide: { mouthWide: 0.7, jawOpen: 0.1 }
    }
  };
}

test("retargets explicit viseme weights into named rig controls", () => {
  const result = createDH56FacialRigControls(input());
  assert.equal(result.frames[0].controls.jawOpen, 0.8);
  assert.equal(result.frames[1].controls.mouthWide, 0.7);
  assert.equal(result.frames[2].controls.jawOpen, 0);
  assert.equal(result.frames[2].controls.smile, 0.1);
  assert.equal(result.meshDeformed, false);
});

test("keeps unmapped visemes neutral and never invents a control map", () => {
  const cfg = input();
  cfg.timeline.frames[0].viseme = "unknown";
  const result = createDH56FacialRigControls(cfg);
  assert.equal(result.frames[0].visemeStatus, "unmapped");
  assert.equal(result.frames[0].controls.jawOpen, 0);
});

test("applies bounded expression events on top of viseme targets", () => {
  const cfg = input();
  cfg.expressionEvents = [{ expression: "smile", startMs: 0, endMs: 50, controls: { smile: 0.3, jawOpen: -0.2 } }];
  const result = createDH56FacialRigControls(cfg);
  assert.equal(result.frames[0].controls.smile, 0.4);
  assert.equal(result.frames[0].controls.jawOpen, 0.6);
  assert.deepEqual(result.frames[1].activeExpressions, ["smile"]);
  assert.deepEqual(result.frames[2].activeExpressions, []);
});

test("clamps additive expression values to rig bounds", () => {
  const cfg = input();
  cfg.expressionEvents = [{ expression: "strong-smile", startMs: 0, endMs: 100, controls: { smile: 1.8 } }];
  const result = createDH56FacialRigControls(cfg);
  assert.equal(result.frames[0].controls.smile, 1);
});

test("smoothing reduces abrupt control changes deterministically", () => {
  const cfg = input();
  cfg.smoothingMs = 100;
  const a = createDH56FacialRigControls(cfg);
  const b = createDH56FacialRigControls(cfg);
  assert.deepEqual(a.frames, b.frames);
  assert.ok(a.frames[0].controls.jawOpen < 0.8);
  assert.ok(a.frames[1].controls.jawOpen < 0.8);
});

test("preserves source audio provenance and timeline timing", () => {
  const result = createDH56FacialRigControls(input());
  assert.equal(result.sourceAudioSha256, sha);
  assert.deepEqual(result.frames.map(x => x.timeMs), [0, 41.667, 83.333]);
  assert.equal(result.rigProfileId, "test-face-v1");
});

test("rejects missing hash, malformed frame order and bad frame rate", () => {
  const hash = input(); hash.timeline.sourceAudioSha256 = "bad";
  assert.throws(() => createDH56FacialRigControls(hash), /SHA256_REQUIRED/);
  const order = input(); order.timeline.frames[1].timeMs = 0;
  assert.throws(() => createDH56FacialRigControls(order), /TIMELINE_ORDER_INVALID/);
  const rate = input(); rate.timeline.frameRate = 120;
  assert.throws(() => createDH56FacialRigControls(rate), /FRAME_RATE_INVALID/);
});

test("rejects unknown controls and out-of-range viseme values", () => {
  const unknown = input(); unknown.visemeControls.open = { nonexistent: 0.5 };
  assert.throws(() => createDH56FacialRigControls(unknown), /VISEME_WEIGHT_INVALID/);
  const range = input(); range.visemeControls.open = { jawOpen: 2 };
  assert.throws(() => createDH56FacialRigControls(range), /VISEME_WEIGHT_INVALID/);
});

test("rejects invalid expression ranges and oversized smoothing", () => {
  const range = input(); range.expressionEvents = [{ expression: "bad", startMs: 20, endMs: 10, controls: {} }];
  assert.throws(() => createDH56FacialRigControls(range), /EXPRESSION_EVENT_RANGE_INVALID/);
  const smoothing = input(); smoothing.smoothingMs = 251;
  assert.throws(() => createDH56FacialRigControls(smoothing), /SMOOTHING_INVALID/);
});

test("rejects duplicate controls and malformed neutral ranges", () => {
  const duplicate = input(); duplicate.rig.controls.push({ name: "jawOpen" });
  assert.throws(() => createDH56FacialRigControls(duplicate), /CONTROL_NAME_INVALID/);
  const neutral = input(); neutral.rig.controls[0].neutral = 2;
  assert.throws(() => createDH56FacialRigControls(neutral), /CONTROL_RANGE_INVALID/);
});

test("consumes the actual DH-55 timeline output without reshaping its frame contract", () => {
  const dh55 = createDH55PhonemeVisemeTimeline({
    durationMs: 1000, frameRate: 24, sourceAudioSha256: sha,
    phoneSegments: [{ phone: "a", startMs: 0, endMs: 300, meanScore: 0.9 }],
    singingTimeline: { durationMs: 1000, events: [] },
    visemeMap: { a: "open" }
  });
  const cfg = input();
  cfg.timeline = dh55;
  const result = createDH56FacialRigControls(cfg);
  assert.equal(result.frameCount, dh55.frameCount);
  assert.equal(result.frames[0].viseme, "open");
  assert.equal(result.frames[0].controls.jawOpen, 0.8);
  assert.equal(result.sourceAudioSha256, sha);
});

test("preserves phone and singing metadata from the DH-55 timeline",()=>{
  const cfg=input();
  cfg.timeline.frames[0].phone="a";
  cfg.timeline.frames[0].phonemeStatus="resolved";
  cfg.timeline.frames[0].pitchEventType="VIBRATO_CANDIDATE";
  cfg.timeline.frames[0].medianF0Hz=220;
  const result=createDH56FacialRigControls(cfg);
  assert.equal(result.frames[0].phone,"a");
  assert.equal(result.frames[0].phonemeStatus,"resolved");
  assert.equal(result.frames[0].pitchEventType,"VIBRATO_CANDIDATE");
  assert.equal(result.frames[0].medianF0Hz,220);
});
test("rejects unknown viseme status and out-of-range rig control ranges",()=>{
  const status=input();status.timeline.frames[0].visemeStatus="maybe";
  assert.throws(()=>createDH56FacialRigControls(status),/FRAME_VISEME_STATUS_INVALID/);
  const range=input();range.rig.controls[0].max=3;
  assert.throws(()=>createDH56FacialRigControls(range),/CONTROL_RANGE_INVALID/);
});
test("bounds concurrent expression events and aggregate profile weights",()=>{
  const concurrent=input();
  concurrent.expressionEvents=Array.from({length:65},(_,i)=>({
    expression:"e"+i,startMs:0,endMs:100,controls:{smile:0.01}
  }));
  assert.throws(()=>createDH56FacialRigControls(concurrent),/ACTIVE_EXPRESSION_LIMIT/);
  const many=input();
  many.rig.controls=Array.from({length:128},(_,i)=>({name:"c"+i,min:0,max:1,neutral:0}));
  many.visemeControls=Object.fromEntries(Array.from({length:80},(_,v)=>[
    "v"+v,Object.fromEntries(Array.from({length:128},(_,i)=>["c"+i,0.1]))
  ]));
  assert.throws(()=>createDH56FacialRigControls(many),/TOTAL_VISEME_WEIGHT_LIMIT/);
});
