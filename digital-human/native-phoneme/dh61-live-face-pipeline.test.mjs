import test from "node:test";
import assert from "node:assert/strict";
import { createDH61LiveFacePipeline } from "./dh61-live-face-pipeline.mjs";

const sha = "d".repeat(64);
const rig = { id: "synthetic-face", controls: [
  { name: "jawOpen", min: 0, max: 1, neutral: 0 },
  { name: "lipRound", min: 0, max: 1, neutral: 0 }
] };
const visemeControls = {
  closed: { jawOpen: 0, lipRound: 0 },
  open: { jawOpen: 1, lipRound: 0 },
  round: { jawOpen: 0.25, lipRound: 1 }
};
function setup() {
  const audioClock = { currentTime: 0, playbackRate: 1, paused: false, ended: false };
  const phonemeTimeline = {
    durationMs: 1000, frameRate: 30, sourceAudioSha256: sha,
    phonemes: [
      { phone: "p", status: "resolved", mappingStatus: "mapped", viseme: "closed", startMs: 100, endMs: 400 },
      { phone: "a", status: "resolved", mappingStatus: "mapped", viseme: "open", startMs: 400, endMs: 700 },
      { phone: "u", status: "resolved", mappingStatus: "mapped", viseme: "round", startMs: 700, endMs: 900 }
    ]
  };
  const mesh = { morphTargetDictionary: { jawOpen: 0, lipRound: 1 }, morphTargetInfluences: [0.13, 0.17] };
  const pipeline = createDH61LiveFacePipeline({
    audioClock, phonemeTimeline, rig, visemeControls,
    targets: [{ id: "face", mesh, controls: { jawOpen: "jawOpen", lipRound: "lipRound" } }],
    expectedSourceAudioSha256: sha
  });
  return { audioClock, phonemeTimeline, mesh, pipeline };
}

test("composes DH-60, DH-59 and DH-57 into one live sampling entrypoint", () => {
  const { audioClock, mesh, pipeline } = setup();
  audioClock.currentTime = 0.45;
  const result = pipeline.sample();
  assert.equal(result.frame.sourceAudioSha256, sha);
  assert.equal(mesh.morphTargetInfluences[0], result.frame.controls.jawOpen);
  assert.equal(mesh.morphTargetInfluences[1], result.frame.controls.lipRound);
  assert.equal(result.application.appliedMorphs, 2);
});

test("uses sub-frame values at arbitrary media playhead positions", () => {
  const { audioClock, mesh, pipeline } = setup();
  audioClock.currentTime = 0.43;
  const first = pipeline.sample();
  audioClock.currentTime = 0.47;
  const second = pipeline.sample();
  assert.notEqual(first.frame.controls.jawOpen, second.frame.controls.jawOpen);
  assert.equal(mesh.morphTargetInfluences[0], second.frame.controls.jawOpen);
});

test("supports backward seeking and paused media sampling", () => {
  const { audioClock, mesh, pipeline } = setup();
  audioClock.currentTime = 0.8;
  pipeline.sample();
  audioClock.currentTime = 0.2;
  audioClock.paused = true;
  const result = pipeline.sample();
  assert.equal(result.paused, true);
  assert.equal(mesh.morphTargetInfluences[0], result.frame.controls.jawOpen);
});

test("rejects source-audio mismatch before any mesh mutation", () => {
  const { audioClock, phonemeTimeline, mesh } = setup();
  const before = [...mesh.morphTargetInfluences];
  assert.throws(() => createDH61LiveFacePipeline({
    audioClock, phonemeTimeline, rig, visemeControls,
    targets: [{ id: "face", mesh, controls: { jawOpen: "jawOpen", lipRound: "lipRound" } }],
    expectedSourceAudioSha256: "e".repeat(64)
  }), /SOURCE_AUDIO_HASH_MISMATCH/);
  assert.deepEqual(mesh.morphTargetInfluences, before);
});

test("strict binding failure is rejected before first sample", () => {
  const { audioClock, phonemeTimeline, mesh } = setup();
  assert.throws(() => createDH61LiveFacePipeline({
    audioClock, phonemeTimeline, rig, visemeControls,
    targets: [{ id: "face", mesh, controls: { jawOpen: "missingMorph" } }],
    expectedSourceAudioSha256: sha
  }), /MORPH_TARGET_NOT_FOUND/);
  assert.deepEqual(mesh.morphTargetInfluences, [0.13, 0.17]);
});

test("exposes a concise timeline and runtime status", () => {
  const { pipeline } = setup();
  const summary = pipeline.getTimelineSummary();
  assert.equal(summary.sourceAudioSha256, sha);
  assert.equal(summary.frameCount, 30);
  assert.ok(summary.coarticulation.transitionFrames > 0);
  assert.equal(pipeline.getStatus().binding.targetCount, 1);
});

test("dispose restores baseline by default and prevents further sampling", () => {
  const { audioClock, mesh, pipeline } = setup();
  audioClock.currentTime = 0.5;
  pipeline.sample();
  assert.notDeepEqual(mesh.morphTargetInfluences, [0.13, 0.17]);
  pipeline.dispose();
  assert.deepEqual(mesh.morphTargetInfluences, [0.13, 0.17]);
  assert.throws(() => pipeline.sample(), /PIPELINE_DISPOSED/);
});

test("can dispose without restoring the last applied pose", () => {
  const { audioClock, mesh, pipeline } = setup();
  audioClock.currentTime = 0.5;
  pipeline.sample();
  const pose = [...mesh.morphTargetInfluences];
  pipeline.dispose({ restoreBaseline: false });
  assert.deepEqual(mesh.morphTargetInfluences, pose);
});

test("does not control the external media element", () => {
  const { audioClock, pipeline } = setup();
  const before = { ...audioClock };
  pipeline.sample();
  pipeline.dispose();
  assert.deepEqual(audioClock, before);
});

test("validates expected source hash and dispose options", () => {
  const { audioClock, phonemeTimeline, mesh, pipeline } = setup();
  assert.throws(() => createDH61LiveFacePipeline({
    audioClock, phonemeTimeline, rig, visemeControls,
    targets: [{ id: "face", mesh, controls: { jawOpen: "jawOpen" } }],
    expectedSourceAudioSha256: "bad"
  }), /EXPECTED_SOURCE_HASH_REQUIRED/);
  assert.throws(() => pipeline.dispose({ restoreBaseline: "yes" }), /RESTORE_FLAG_INVALID/);
});
