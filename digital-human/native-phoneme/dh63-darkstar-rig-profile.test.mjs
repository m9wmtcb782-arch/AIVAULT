import test from "node:test";
import assert from "node:assert/strict";
import { createDH63DarkStarRigProfile, createDH63DarkStarLiveFacePipeline } from "./dh63-darkstar-rig-profile.mjs";

const sha = "d".repeat(64);
function mesh() {
  return {
    morphTargetDictionary: {
      "h_expressions.MouthOpen_h": 0,
      "h_expressions.MPB_Up_h": 1,
      "h_expressions.FV_h": 2,
      "h_expressions.S_h": 3,
      "h_expressions.SH_CH_h": 4,
      "h_expressions.KG_h": 5
    },
    morphTargetInfluences: [0, 0, 0, 0, 0, 0]
  };
}
const visemeControls = {
  open: { "h_expressions.MouthOpen_h": 1 },
  closed: { "h_expressions.MPB_Up_h": 1 },
  labiodental: { "h_expressions.FV_h": 1 },
  sibilant: { "h_expressions.S_h": 1, "h_expressions.SH_CH_h": 0.25 },
  velar: { "h_expressions.KG_h": 1 }
};
const timeline = {
  sourceAudioSha256: sha, durationMs: 1000, frameRate: 30,
  phonemes: [
    { phone: "a", status: "resolved", mappingStatus: "mapped", viseme: "open", startMs: 100, endMs: 400 },
    { phone: "m", status: "resolved", mappingStatus: "mapped", viseme: "closed", startMs: 400, endMs: 700 }
  ]
};

test("builds rig controls only from actual host mesh morph dictionary", () => {
  const target = mesh();
  const profile = createDH63DarkStarRigProfile({ mesh: target, visemeControls });
  assert.equal(profile.rig.controls.length, 6);
  assert.deepEqual(profile.getAvailableMorphTargets(), Object.keys(target.morphTargetDictionary));
  assert.equal(profile.profile.mappingAuthorship, "CALLER_SUPPLIED");
  assert.equal(profile.targets[0].controls["h_expressions.MouthOpen_h"].morphTarget,
    "h_expressions.MouthOpen_h");
});

test("rejects mappings that refer to morphs absent from the actual mesh", () => {
  assert.throws(() => createDH63DarkStarRigProfile({
    mesh: mesh(), visemeControls: { bad: { nonexistent: 1 } }
  }), /DH63_VISEME_TARGET_NOT_FOUND/);
});

test("rejects duplicate indices, invalid influences and out-of-range weights", () => {
  const duplicate = mesh();
  duplicate.morphTargetDictionary.second = 0;
  assert.throws(() => createDH63DarkStarRigProfile({ mesh: duplicate, visemeControls }), /DH63_MORPH_TARGET_INVALID/);
  const invalid = mesh();
  invalid.morphTargetInfluences[0] = NaN;
  assert.throws(() => createDH63DarkStarRigProfile({ mesh: invalid, visemeControls }), /DH63_MORPH_TARGET_INVALID/);
  assert.throws(() => createDH63DarkStarRigProfile({
    mesh: mesh(), visemeControls: { open: { "h_expressions.MouthOpen_h": 1.2 } }
  }), /DH63_VISEME_WEIGHT_INVALID/);
});

test("connects caller-supplied timeline and viseme profile through DH61 into mesh weights", () => {
  const target = mesh();
  let currentTime = 0.2;
  const pipeline = createDH63DarkStarLiveFacePipeline({
    mesh: target,
    visemeControls,
    audioClock: { get currentTime() { return currentTime; }, playbackRate: 1 },
    phonemeTimeline: timeline,
    expectedSourceAudioSha256: sha,
    frameRate: 30,
    anticipationMs: 0,
    releaseMs: 0,
    presentationOffsetMs: 0
  });
  const first = pipeline.sample();
  assert.equal(first.application.applied, true);
  assert.equal(target.morphTargetInfluences[0], 1);
  currentTime = 0.55;
  pipeline.sample();
  assert.equal(target.morphTargetInfluences[1], 1);
  assert.equal(pipeline.getRigProfile().controlCount, 6);
  pipeline.dispose({ restoreBaseline: true });
  assert.deepEqual(target.morphTargetInfluences, [0, 0, 0, 0, 0, 0]);
});

test("does not mutate mesh when source audio hash validation fails", () => {
  const target = mesh();
  assert.throws(() => createDH63DarkStarLiveFacePipeline({
    mesh: target, visemeControls,
    audioClock: { currentTime: 0, playbackRate: 1 },
    phonemeTimeline: { ...timeline, sourceAudioSha256: "e".repeat(64) },
    expectedSourceAudioSha256: sha
  }), /DH61_SOURCE_AUDIO_HASH_MISMATCH/);
  assert.deepEqual(target.morphTargetInfluences, [0, 0, 0, 0, 0, 0]);
});
