import test from "node:test";
import assert from "node:assert/strict";
import { createDH59SubframeInterpolator } from "./dh59-subframe-interpolation.mjs";
import { createDH57MorphTargetBinding } from "./dh57-morph-target-binding.mjs";

const sha = "a".repeat(64);
function setup(options = {}) {
  const audioClock = { currentTime: 0, playbackRate: 1, paused: false, ended: false };
  const timeline = {
    durationMs: 1000, frameCount: 3, sourceAudioSha256: sha,
    frames: [
      { frameIndex: 0, timeMs: 0, controls: { jawOpen: 0, smile: 0.2 }, viseme: "closed" },
      { frameIndex: 1, timeMs: 500, controls: { jawOpen: 1, smile: 0.4 }, viseme: "open" },
      { frameIndex: 2, timeMs: 900, controls: { jawOpen: 0.2, smile: 0.8 }, viseme: "wide" }
    ]
  };
  const outputs = [];
  const interpolator = createDH59SubframeInterpolator({
    audioClock, timeline, expectedSourceAudioSha256: sha,
    applyFrame: frame => { outputs.push(frame); return { applied: true }; },
    ...options
  });
  return { audioClock, timeline, outputs, interpolator };
}

test("interpolates numeric controls halfway between adjacent timeline frames", () => {
  const { audioClock, interpolator } = setup();
  audioClock.currentTime = 0.25;
  const result = interpolator.sample();
  assert.equal(result.frame.controls.jawOpen, 0.5);
  assert.equal(result.frame.controls.smile, 0.3);
  assert.deepEqual(result.frame.interpolation, { fromFrameIndex: 0, toFrameIndex: 1, alpha: 0.5 });
});

test("samples continuously within a source frame instead of deduplicating", () => {
  const { audioClock, interpolator, outputs } = setup();
  audioClock.currentTime = 0.1; interpolator.sample();
  audioClock.currentTime = 0.2; interpolator.sample();
  audioClock.currentTime = 0.3; interpolator.sample();
  assert.equal(outputs.length, 3);
  assert.ok(outputs[0].controls.jawOpen < outputs[1].controls.jawOpen);
  assert.ok(outputs[1].controls.jawOpen < outputs[2].controls.jawOpen);
});

test("uses latest lower-frame metadata while interpolating continuous controls", () => {
  const { audioClock, interpolator } = setup();
  audioClock.currentTime = 0.3;
  const frame = interpolator.sample().frame;
  assert.equal(frame.viseme, "closed");
  assert.equal(frame.controls.jawOpen, 0.6);
});

test("handles exact frame boundaries and the final timeline frame", () => {
  const { audioClock, interpolator } = setup();
  audioClock.currentTime = 0.5;
  assert.deepEqual(interpolator.sample().frame.interpolation, { fromFrameIndex: 1, toFrameIndex: 2, alpha: 0 });
  audioClock.currentTime = 1;
  const last = interpolator.sample().frame;
  assert.equal(last.frameIndex, 2);
  assert.equal(last.controls.jawOpen, 0.2);
});

test("clamps presentation offset and playhead at timeline boundaries", () => {
  const before = setup({ presentationOffsetMs: -100 });
  before.audioClock.currentTime = 0.02;
  assert.equal(before.interpolator.sample().timeMs, 0);
  const after = setup({ presentationOffsetMs: 100 });
  after.audioClock.currentTime = 0.95;
  assert.equal(after.interpolator.sample().timeMs, 1000);
});

test("applies caller-calibrated positive presentation offset", () => {
  const { audioClock, interpolator } = setup({ presentationOffsetMs: 100 });
  audioClock.currentTime = 0.2;
  const result = interpolator.sample();
  assert.equal(result.rawTimeMs, 200);
  assert.equal(result.timeMs, 300);
  assert.equal(result.frame.controls.jawOpen, 0.6);
});

test("preserves media playback state and reports playback rate", () => {
  const { audioClock, interpolator } = setup();
  audioClock.playbackRate = 1.5;
  audioClock.paused = true;
  const result = interpolator.sample();
  assert.equal(result.playbackRate, 1.5);
  assert.equal(result.paused, true);
});

test("rejects source hash mismatch and invalid presentation offset", () => {
  const cfg = setup();
  assert.throws(() => createDH59SubframeInterpolator({
    audioClock: cfg.audioClock, timeline: cfg.timeline, expectedSourceAudioSha256: "b".repeat(64), applyFrame() {}
  }), /SOURCE_AUDIO_HASH_MISMATCH/);
  assert.throws(() => setup({ presentationOffsetMs: 251 }), /PRESENTATION_OFFSET_INVALID/);
});

test("rejects inconsistent frame control schemas and non-finite values", () => {
  const cfg = setup();
  cfg.timeline.frames[1].controls.extra = 0.2;
  assert.throws(() => createDH59SubframeInterpolator({
    audioClock: cfg.audioClock, timeline: cfg.timeline, expectedSourceAudioSha256: sha, applyFrame() {}
  }), /CONTROL_SCHEMA_MISMATCH/);
  const invalid = setup();
  invalid.timeline.frames[0].controls.jawOpen = NaN;
  assert.throws(() => createDH59SubframeInterpolator({
    audioClock: invalid.audioClock, timeline: invalid.timeline, expectedSourceAudioSha256: sha, applyFrame() {}
  }), /CONTROL_VALUE_INVALID/);
});

test("propagates renderer failure without counting successful samples", () => {
  const cfg = setup();
  const broken = createDH59SubframeInterpolator({
    audioClock: cfg.audioClock, timeline: cfg.timeline, expectedSourceAudioSha256: sha,
    applyFrame() { throw new Error("mesh write failed"); }
  });
  assert.throws(() => broken.sample(), /mesh write failed/);
  assert.equal(broken.getStatus().samples, 0);
});

test("integrates sub-frame interpolation with DH-57 morph target writes", () => {
  const { audioClock, timeline } = setup();
  const face = { morphTargetDictionary: { jawOpen: 0 }, morphTargetInfluences: [0] };
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "face", mesh: face,
    controls: { jawOpen: "jawOpen" } }] });
  const interpolator = createDH59SubframeInterpolator({
    audioClock, timeline, expectedSourceAudioSha256: sha,
    applyFrame: frame => binding.apply(frame)
  });
  audioClock.currentTime = 0.25;
  const result = interpolator.sample();
  assert.equal(face.morphTargetInfluences[0], 0.5);
  assert.equal(result.application.appliedMorphs, 1);
});

test("disposes without changing the external media clock", () => {
  const cfg = setup();
  const before = { ...cfg.audioClock };
  cfg.interpolator.dispose();
  assert.deepEqual(cfg.audioClock, before);
  assert.throws(() => cfg.interpolator.sample(), /INTERPOLATOR_DISPOSED/);
});
