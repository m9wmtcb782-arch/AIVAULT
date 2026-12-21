import test from "node:test";
import assert from "node:assert/strict";
import { createDH60VisemeCoarticulationTimeline } from "./dh60-viseme-coarticulation.mjs";
import { createDH59SubframeInterpolator } from "./dh59-subframe-interpolation.mjs";
import { createDH57MorphTargetBinding } from "./dh57-morph-target-binding.mjs";

const sha = "c".repeat(64);
const rig = { id: "test-face", controls: [
  { name: "jawOpen", min: 0, max: 1, neutral: 0 },
  { name: "lipRound", min: 0, max: 1, neutral: 0 }
] };
const visemeControls = {
  closed: { jawOpen: 0, lipRound: 0 },
  open: { jawOpen: 1, lipRound: 0 },
  round: { jawOpen: 0.25, lipRound: 1 }
};
function setup(options = {}) {
  const phonemeTimeline = {
    durationMs: 1000, frameRate: 30, sourceAudioSha256: sha,
    phonemes: [
      { phone: "p", status: "resolved", mappingStatus: "mapped", viseme: "closed", startMs: 100, endMs: 400 },
      { phone: "a", status: "resolved", mappingStatus: "mapped", viseme: "open", startMs: 400, endMs: 700 },
      { phone: "u", status: "resolved", mappingStatus: "mapped", viseme: "round", startMs: 700, endMs: 800 }
    ]
  };
  return createDH60VisemeCoarticulationTimeline({
    phonemeTimeline, rig, visemeControls, ...options
  });
}

test("generates DH-59-compatible control frames and preserves source audio hash", () => {
  const timeline = setup();
  assert.equal(timeline.sourceAudioSha256, sha);
  assert.equal(timeline.frameCount, 30);
  assert.equal(timeline.frames[0].frameIndex, 0);
  assert.ok(timeline.frames.every(frame => Number.isFinite(frame.controls.jawOpen)));
});

test("smoothly anticipates the next viseme before a phone boundary", () => {
  const timeline = setup({ anticipationMs: 100, releaseMs: 100 });
  const before = timeline.frames.find(frame => frame.timeMs === 333.333);
  assert.ok(before.controls.jawOpen > 0);
  assert.ok(before.controls.jawOpen < 1);
});

test("blends adjacent visemes around a shared phone boundary", () => {
  const timeline = setup({ anticipationMs: 100, releaseMs: 100 });
  const boundary = timeline.frames.find(frame => frame.timeMs === 400);
  assert.equal(boundary.activeVisemes.length, 2);
  assert.ok(boundary.controls.jawOpen > 0 && boundary.controls.jawOpen < 1);
  assert.ok(boundary.activeVisemes.every(item => item.weight > 0 && item.weight <= 1));
});

test("fades the final viseme toward neutral after the final phone", () => {
  const timeline = setup({ anticipationMs: 0, releaseMs: 100 });
  const during = timeline.frames.find(frame => frame.timeMs === 800);
  const after = timeline.frames.find(frame => frame.timeMs === 966.667);
  assert.ok(during.controls.lipRound > after.controls.lipRound);
  assert.equal(after.visemeStatus, "neutral");
});

test("unresolved and unmapped phones remain neutral rather than inventing controls", () => {
  const timeline = setup();
  const altered = {
    durationMs: 1000, frameRate: 30, sourceAudioSha256: sha,
    phonemes: [{ phone: null, status: "unresolved", mappingStatus: "not_applicable",
      viseme: null, startMs: 100, endMs: 900 }]
  };
  const output = createDH60VisemeCoarticulationTimeline({ phonemeTimeline: altered, rig, visemeControls });
  assert.equal(output.frames[15].visemeStatus, "neutral");
  assert.equal(output.frames[15].controls.jawOpen, 0);
});

test("rejects source hash omissions, invalid mappings and transition bounds", () => {
  const source = {
    durationMs: 1000, frameRate: 30, sourceAudioSha256: sha, phonemes: []
  };
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: { ...source, sourceAudioSha256: "bad" }, rig, visemeControls
  }), /SOURCE_AUDIO_SHA256_REQUIRED/);
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: source, rig, visemeControls, anticipationMs: 251
  }), /TRANSITION_WINDOW_INVALID/);
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: source, rig, visemeControls: { open: { unknown: 1 } }
  }), /VISEME_WEIGHT_INVALID/);
});

test("rejects overlapping source phone intervals and invalid control ranges", () => {
  const source = {
    durationMs: 1000, frameRate: 30, sourceAudioSha256: sha,
    phonemes: [
      { phone: "a", status: "resolved", mappingStatus: "mapped", viseme: "open", startMs: 100, endMs: 500 },
      { phone: "b", status: "resolved", mappingStatus: "mapped", viseme: "round", startMs: 400, endMs: 600 }
    ]
  };
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: source, rig, visemeControls
  }), /PHONE_SEGMENT_RANGE_INVALID/);
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: { durationMs: 1000, frameRate: 30, sourceAudioSha256: sha, phonemes: [] }, rig: { controls: [{ name: "x", min: 1, max: 1 }] }, visemeControls
  }), /CONTROL_RANGE_INVALID/);
});

test("supports custom frame rate and zero-width transitions", () => {
  const timeline = setup({ frameRate: 60, anticipationMs: 0, releaseMs: 0 });
  assert.equal(timeline.frameRate, 60);
  assert.equal(timeline.frameCount, 60);
  assert.equal(timeline.frames.find(frame => frame.timeMs === 400).controls.jawOpen, 1);
});

test("enforces source-audio provenance and creates a valid DH-59 interpolator", () => {
  const timeline = setup();
  const clock = { currentTime: 0.45, playbackRate: 1 };
  const interpolator = createDH59SubframeInterpolator({
    audioClock: clock, timeline, expectedSourceAudioSha256: sha, applyFrame() {}
  });
  assert.equal(interpolator.sample().frame.sourceAudioSha256, sha);
});

test("applies coarticulated control output to DH-57 morph targets", () => {
  const timeline = setup();
  const mesh = { morphTargetDictionary: { jawOpen: 0, lipRound: 1 }, morphTargetInfluences: [0, 0] };
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "face", mesh,
    controls: { jawOpen: "jawOpen", lipRound: "lipRound" } }] });
  const frame = timeline.frames.find(item => item.timeMs === 400);
  binding.apply(frame);
  assert.equal(mesh.morphTargetInfluences[0], frame.controls.jawOpen);
  assert.equal(mesh.morphTargetInfluences[1], frame.controls.lipRound);
});

test("reports transition summaries and remains deterministic", () => {
  const a = setup(), b = setup();
  assert.deepEqual(a.frames, b.frames);
  assert.ok(a.summary.transitionFrames > 0);
  assert.equal(a.inferencePerformed, false);
  assert.equal(a.meshDeformed, false);
});
