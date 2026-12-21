import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDH55PhonemeVisemeTimeline } from "./dh55-phoneme-viseme-sync.mjs";
import { compileDH56MandarinVisemeMap } from "./dh56-mandarin-darkstar-profile-map.mjs";
import { createDH57GltfMorphTimeline } from "./dh57-gltf-morph-target-adapter.mjs";
import { createDH60VisemeCoarticulationTimeline } from "./dh60-viseme-coarticulation.mjs";

const sha = "c".repeat(64);
const mappingSet = JSON.parse(readFileSync(new URL("./dh56-mandarin-darkstar-candidate-map.json", import.meta.url), "utf8"));
const bindingManifest = JSON.parse(readFileSync(new URL("./dh57-dark-star-channel-bindings.json", import.meta.url), "utf8"));
const modelManifest = JSON.parse(readFileSync(new URL("./dh57-dark-star-model-manifest.json", import.meta.url), "utf8"));
const compiled = compileDH56MandarinVisemeMap(mappingSet, bindingManifest, { includeCandidates: true });
const rig = {
  id: "dark-star-27-channel-test",
  controls: bindingManifest.bindings.map(binding => ({
    name: binding.channel, min: 0, max: 1, neutral: 0
  }))
};

function makeDH55(phoneSegments = [
  { phone: "b", status: "resolved", startMs: 100, endMs: 300, meanScore: 0.9 },
  { phone: "a", status: "resolved", startMs: 300, endMs: 600, meanScore: 0.9 },
  { phone: "u", status: "resolved", startMs: 600, endMs: 800, meanScore: 0.9 }
], options = {}) {
  const durationMs = options.durationMs ?? 1000;
  const frameRate = options.frameRate ?? 30;
  return createDH55PhonemeVisemeTimeline({
    phoneSegments,
    singingTimeline: { durationMs, sourceAudioSha256: sha, events: [] },
    visemeMap: compiled.visemeMap,
    durationMs, frameRate, sourceAudioSha256: sha
  });
}

function setup(options = {}) {
  const phonemeTimeline = options.phonemeTimeline ?? makeDH55();
  return createDH60VisemeCoarticulationTimeline({
    phonemeTimeline, rig, visemeControls: compiled.visemeControls,
    ...options
  });
}

test("consumes the real DH-55 phoneme timeline schema and preserves audio provenance", () => {
  const dh55 = makeDH55();
  const timeline = setup({ phonemeTimeline: dh55 });
  assert.equal(timeline.sourceAudioSha256, sha);
  assert.equal(timeline.frameCount, 30);
  assert.equal(timeline.frames[0].frameIndex, 0);
  assert.ok(timeline.frames.every(frame => Number.isFinite(frame.controls.face_mouth_open)));
  assert.equal(timeline.inferencePerformed, false);
  assert.equal(timeline.meshDeformed, false);
});

test("smoothly anticipates the next viseme before a phone boundary", () => {
  const timeline = setup({ anticipationMs: 70, releaseMs: 90 });
  const before = timeline.frames.find(frame => frame.timeMs === 266.667);
  assert.ok(before.activeVisemes.length >= 2);
  assert.ok(before.activeVisemes.every(item => item.weight > 0 && item.weight <= 1));
});

test("blends adjacent visemes around a shared phone boundary", () => {
  const timeline = setup({ anticipationMs: 100, releaseMs: 100 });
  const boundary = timeline.frames.find(frame => frame.timeMs === 300);
  assert.equal(boundary.activeVisemes.length, 2);
  assert.ok(boundary.controls.face_mouth_open >= 0 && boundary.controls.face_mouth_open <= 1);
});

test("fades the final viseme toward neutral after the final phone", () => {
  const timeline = setup({ anticipationMs: 0, releaseMs: 100 });
  const during = timeline.frames.find(frame => frame.timeMs === 800);
  const after = timeline.frames.find(frame => frame.timeMs === 966.667);
  assert.ok(during.controls.face_mouth_open >= after.controls.face_mouth_open);
  assert.equal(after.visemeStatus, "neutral");
});

test("unresolved and unmapped phones remain neutral rather than inventing controls", () => {
  const unresolved = makeDH55([
    { phone: null, status: "unresolved", startMs: 100, endMs: 900 }
  ]);
  const timeline = setup({ phonemeTimeline: unresolved });
  assert.equal(timeline.frames[15].visemeStatus, "neutral");
  assert.equal(timeline.frames[15].controls.face_mouth_open, 0);
  const unmapped = makeDH55([
    { phone: "not_in_dh37", status: "resolved", startMs: 100, endMs: 900 }
  ]);
  const unmappedTimeline = setup({ phonemeTimeline: unmapped });
  assert.equal(unmappedTimeline.frames[15].visemeStatus, "neutral");
});

test("rejects source hash omissions, invalid mappings and transition bounds", () => {
  const source = { durationMs: 1000, frameRate: 30, sourceAudioSha256: sha, phonemes: [] };
  assert.throws(() => setup({ phonemeTimeline: { ...source, sourceAudioSha256: "bad" } }), /SOURCE_AUDIO_SHA256_REQUIRED/);
  assert.throws(() => setup({ anticipationMs: 251 }), /TRANSITION_WINDOW_INVALID/);
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: makeDH55(), rig,
    visemeControls: { open: { unknown_control: 1 } }
  }), /VISEME_WEIGHT_INVALID/);
});

test("rejects overlapping source phone intervals and invalid control ranges", () => {
  const invalidTimeline = {
    durationMs: 1000, frameRate: 30, sourceAudioSha256: sha,
    phonemes: [
      { phone: "a", status: "resolved", mappingStatus: "mapped", viseme: "vowel_open", startMs: 100, endMs: 500 },
      { phone: "b", status: "resolved", mappingStatus: "mapped", viseme: "bilabial_closure", startMs: 400, endMs: 600 }
    ]
  };
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: invalidTimeline, rig, visemeControls: compiled.visemeControls
  }), /PHONE_SEGMENT_RANGE_INVALID/);
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: makeDH55(),
    rig: { controls: [{ name: "x", min: 1, max: 1 }] },
    visemeControls: compiled.visemeControls
  }), /CONTROL_RANGE_INVALID/);
});

test("supports custom frame rate and zero-width transitions", () => {
  const timeline = setup({ frameRate: 60, anticipationMs: 0, releaseMs: 0 });
  assert.equal(timeline.frameRate, 60);
  assert.equal(timeline.frameCount, 60);
  assert.equal(timeline.frames.find(frame => frame.timeMs === 300).activeVisemes.length, 1);
});

test("enforces source duration, frame count and active-transition bounds", () => {
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: makeDH55([], { durationMs: 600001 }), rig, visemeControls: compiled.visemeControls
  }), /DURATION_INVALID/);
  const tooMany = makeDH55([], { durationMs: 600000, frameRate: 60 });
  assert.throws(() => createDH60VisemeCoarticulationTimeline({
    phonemeTimeline: tooMany, rig, visemeControls: compiled.visemeControls, frameRate: 60
  }), /FRAME_LIMIT_EXCEEDED/);
});

test("converts coarticulated control frames into the actual Dark Star GLB morph timeline", () => {
  const timeline = setup();
  const morphTimeline = createDH57GltfMorphTimeline({
    faceControlTimeline: timeline,
    modelManifest,
    channelBindings: bindingManifest.bindings
  });
  assert.equal(morphTimeline.sourceAudioSha256, sha);
  assert.equal(morphTimeline.rendererApplied, false);
  assert.equal(morphTimeline.frames.length, timeline.frames.length);
  const face = morphTimeline.frames[9].nodes.find(node => node.nodeId === "H_DDS_HighRes");
  const teeth = morphTimeline.frames[9].nodes.find(node => node.nodeId === "h_TeethDown");
  assert.ok(face && teeth);
  assert.ok(face.weights.every(value => Number.isFinite(value) && value >= 0 && value <= 1));
  assert.ok(teeth.weights.every(value => Number.isFinite(value) && value >= 0 && value <= 1));
});

test("reports transition summaries and remains deterministic", () => {
  const a = setup(), b = setup();
  assert.deepEqual(a.frames, b.frames);
  assert.ok(a.summary.transitionFrames > 0);
  assert.equal(a.inferencePerformed, false);
  assert.equal(a.meshDeformed, false);
});
