import test from "node:test";
import assert from "node:assert/strict";
import {
  createDH65VisualValidationSession,
  getDH65VisualSequenceDurationMs,
  analyzeDH65VisualSequence
} from "./dh65-real-model-visual-validation.mjs";

const asset = "a".repeat(40);
const sourceHash = "b".repeat(64);
const bindingSpecs = [
  ["face_mpb_up", "face", "MPB_Up"],
  ["face_mpb_down", "face", "MPB_Down"],
  ["face_ae_aa", "face", "AE_AA"],
  ["face_s", "face", "S"],
  ["face_uh_oo", "face", "UH_OO"],
  ["face_uw_u", "face", "UW_U"],
  ["face_mouth_open", "face", "MouthOpen"],
  ["teeth_mpb", "teeth", "MPB"],
  ["teeth_ae_aa", "teeth", "AE_AA"],
  ["teeth_s", "teeth", "S"],
  ["teeth_uh_oo", "teeth", "UH_OO"],
  ["teeth_uw_u", "teeth", "UW_U"],
  ["teeth_mouth_open", "teeth", "MouthOpen"]
];
const bindings = bindingSpecs.map(([channel, nodeId, targetName], i) => ({
  channel, nodeId, targetIndex: nodeId === "face" ? i < 7 ? i : i - 7 : i - 7,
  targetName, zeroWeight: 0, oneWeight: 1
}));
const faceTargets = bindings.filter(x => x.nodeId === "face").map(x => ({
  index: x.targetIndex, name: x.targetName, defaultWeight: 0, minWeight: 0, maxWeight: 1
}));
const teethTargets = bindings.filter(x => x.nodeId === "teeth").map(x => ({
  index: x.targetIndex, name: x.targetName, defaultWeight: 0, minWeight: 0, maxWeight: 1
}));
function fixture() {
  return {
    candidateMap: {
      schemaVersion: "1.0.0",
      mappingSetId: "dh56-candidate-test",
      assetGitBlobSha1: asset,
      mappingStatus: "CANDIDATE_NOT_APPROVED",
      profiles: {
        silence: {},
        bilabial_closure: { face_mpb_up: 0.8, face_mpb_down: 0.8, teeth_mpb: 0.8 },
        vowel_a: { face_ae_aa: 0.9, teeth_ae_aa: 0.9, face_mouth_open: 0.85, teeth_mouth_open: 0.85 },
        sibilant: { face_s: 0.8, teeth_s: 0.8 },
        vowel_o: { face_uh_oo: 0.85, teeth_uh_oo: 0.85, face_mouth_open: 0.45, teeth_mouth_open: 0.45 },
        vowel_u: { face_uw_u: 0.85, teeth_uw_u: 0.85, face_mouth_open: 0.3, teeth_mouth_open: 0.3 }
      },
      entries: [
        { phone: "p", viseme: "bilabial_closure", status: "candidate" },
        { phone: "a", viseme: "vowel_a", status: "candidate" },
        { phone: "s", viseme: "sibilant", status: "candidate" },
        { phone: "o", viseme: "vowel_o", status: "candidate" },
        { phone: "u", viseme: "vowel_u", status: "candidate" }
      ]
    },
    modelManifest: {
      asset: { gitBlobSha1: asset },
      nodes: [
        { nodeId: "face", morphTargets: faceTargets },
        { nodeId: "teeth", morphTargets: teethTargets }
      ]
    },
    channelBindings: bindings
  };
}
function build() {
  const session = createDH65VisualValidationSession(fixture());
  return { session, timeline: session.buildTimeline({ sourceAudioSha256: sourceHash }) };
}

test("builds a deterministic sequence for closed, open, sibilant and rounded poses", () => {
  const { session, timeline } = build();
  assert.equal(timeline.durationMs, getDH65VisualSequenceDurationMs());
  assert.equal(timeline.frameRate, 30);
  assert.equal(timeline.channelNames.length, bindingSpecs.length);
  assert.equal(timeline.profileSequence.length, 8);
  assert.equal(timeline.mappingStatus, "CANDIDATE_PREVIEW_ONLY");
  assert.equal(session.assetGitBlobSha1, asset);
});

test("profile sample frames carry the expected candidate control vectors", () => {
  const { timeline } = build();
  const frameAt = name => timeline.frames.find(f => f.timeMs >= timeline.profileSampleTimes[name]);
  const closed = frameAt("bilabial_closure");
  const open = frameAt("vowel_a");
  const roundO = frameAt("vowel_o");
  const roundU = frameAt("vowel_u");
  assert.equal(closed.controls.face_mpb_up, 0.8);
  assert.equal(open.controls.face_mouth_open, 0.85);
  assert.equal(roundO.controls.face_uh_oo, 0.85);
  assert.equal(roundU.controls.face_uw_u, 0.85);
});

test("smooth transitions stay inside the frame-delta budget", () => {
  const { session, timeline } = build();
  const report = session.analyzeTimeline(timeline);
  assert.equal(report.withinContinuityBudget, true);
  assert.ok(report.maxFrameDelta <= 0.2);
  assert.equal(report.nonFiniteValues, 0);
  assert.equal(report.outOfRangeValues, 0);
  assert.equal(report.accepted, false);
  assert.equal(report.humanVisualReviewRequired, true);
});

test("rejects a candidate map pinned to a different GLB asset", () => {
  const input = fixture();
  input.modelManifest.asset.gitBlobSha1 = "c".repeat(40);
  assert.throws(() => createDH65VisualValidationSession(input), /MODEL_ASSET_MISMATCH/);
});

test("rejects missing required profiles, unknown channels and invalid weights", () => {
  const missing = fixture();
  delete missing.candidateMap.profiles.sibilant;
  assert.throws(() => createDH65VisualValidationSession(missing), /REQUIRED_PROFILE_MISSING/);
  const unknown = fixture();
  unknown.candidateMap.profiles.vowel_a.unknown_channel = 0.5;
  assert.throws(() => createDH65VisualValidationSession(unknown), /UNKNOWN_CHANNEL/);
  const range = fixture();
  range.candidateMap.profiles.vowel_o.face_uh_oo = 1.1;
  assert.throws(() => createDH65VisualValidationSession(range), /PROFILE_WEIGHT_INVALID/);
});

test("rejects approved or duplicate phone entries in the preview-only input", () => {
  const approved = fixture();
  approved.candidateMap.entries[0].status = "approved";
  assert.throws(() => createDH65VisualValidationSession(approved), /CANDIDATE_ENTRY_INVALID/);
  const duplicate = fixture();
  duplicate.candidateMap.entries.push({ phone: "p", viseme: "silence", status: "candidate" });
  assert.throws(() => createDH65VisualValidationSession(duplicate), /CANDIDATE_ENTRY_INVALID/);
});

test("requires a SHA-256 timebase and validates frame timing bounds", () => {
  const session = createDH65VisualValidationSession(fixture());
  assert.throws(() => session.buildTimeline({ sourceAudioSha256: "not-a-hash" }), /SOURCE_AUDIO_SHA256_REQUIRED/);
  assert.throws(() => session.buildTimeline({ sourceAudioSha256: sourceHash, frameRate: 15 }), /FRAME_RATE_INVALID/);
  assert.throws(() => session.buildTimeline({ sourceAudioSha256: sourceHash, transitionMs: 20 }), /TRANSITION_MS_INVALID/);
});

test("analyzer flags tampered frame values and non-monotonic timestamps", () => {
  const { timeline } = build();
  const invalid = structuredClone(timeline);
  invalid.frames[1].controls.face_mpb_up = 2;
  const report = analyzeDH65VisualSequence(invalid);
  assert.equal(report.withinContinuityBudget, false);
  assert.ok(report.outOfRangeValues > 0);
  const nonMonotonic = structuredClone(timeline);
  nonMonotonic.frames[2].timeMs = nonMonotonic.frames[1].timeMs;
  assert.equal(analyzeDH65VisualSequence(nonMonotonic).monotonicTimes, false);
});
