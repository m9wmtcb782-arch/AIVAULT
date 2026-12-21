import test from "node:test";
import assert from "node:assert/strict";
import { createDH64VisualCalibrationSession } from "./dh64-visual-calibration-workbench.mjs";

const asset = "a".repeat(40);
const bindings = [
  { channel: "face_mpb_up", nodeId: "face", targetIndex: 0, targetName: "MPB_Up" },
  { channel: "teeth_mpb", nodeId: "teeth", targetIndex: 1, targetName: "MPB_Teeth" },
  { channel: "face_mouth_open", nodeId: "face", targetIndex: 2, targetName: "MouthOpen" }
];
function fixture() {
  return {
    candidateMap: {
      schemaVersion: "1.0.0",
      mappingSetId: "dh56-candidate-fixture",
      assetGitBlobSha1: asset,
      mappingStatus: "CANDIDATE_NOT_APPROVED",
      profiles: {
        bilabial_closure: { face_mpb_up: 0.8, teeth_mpb: 0.8 },
        vowel_a: { face_mouth_open: 0.85 }
      },
      entries: [
        { phone: "b", viseme: "bilabial_closure", status: "candidate" },
        { phone: "a", viseme: "vowel_a", status: "candidate" }
      ]
    },
    modelManifest: { asset: { gitBlobSha1: asset } },
    channelBindings: bindings
  };
}

test("creates a session only for a candidate map pinned to the same GLB asset", () => {
  const session = createDH64VisualCalibrationSession(fixture());
  assert.deepEqual(session.profileNames, ["bilabial_closure", "vowel_a"]);
  assert.equal(session.getSnapshot().approvalEligible, false);
});

test("accepts Mandarin sibilant phones and rejects whitespace tokens", () => {
  const input = fixture();
  input.candidateMap.entries.push({ phone: "sh", viseme: "bilabial_closure", status: "candidate" });
  const session = createDH64VisualCalibrationSession(input);
  assert.ok(session.profileNames.includes("bilabial_closure"));
  const invalid = fixture();
  invalid.candidateMap.entries.push({ phone: "s h", viseme: "bilabial_closure", status: "candidate" });
  assert.throws(() => createDH64VisualCalibrationSession(invalid), /CANDIDATE_ENTRY_INVALID/);
});

test("rejects a different model asset", () => {
  const input = fixture();
  input.modelManifest.asset.gitBlobSha1 = "b".repeat(40);
  assert.throws(() => createDH64VisualCalibrationSession(input), /ASSET_PROVENANCE_MISMATCH/);
});

test("rejects unknown morph channels and out-of-range baseline weights", () => {
  const unknown = fixture();
  unknown.candidateMap.profiles.bilabial_closure.unknown = 0.4;
  assert.throws(() => createDH64VisualCalibrationSession(unknown), /UNKNOWN_CHANNEL/);
  const range = fixture();
  range.candidateMap.profiles.vowel_a.face_mouth_open = 1.2;
  assert.throws(() => createDH64VisualCalibrationSession(range), /WEIGHT_OUT_OF_RANGE/);
});

test("rejects duplicate phones and non-candidate entries", () => {
  const duplicate = fixture();
  duplicate.candidateMap.entries.push({ phone: "b", viseme: "vowel_a", status: "candidate" });
  assert.throws(() => createDH64VisualCalibrationSession(duplicate), /CANDIDATE_ENTRY_INVALID/);
  const approved = fixture();
  approved.candidateMap.entries[0].status = "approved";
  assert.throws(() => createDH64VisualCalibrationSession(approved), /CANDIDATE_ENTRY_INVALID/);
});

test("updates one selected profile without mutating source data", () => {
  const input = fixture();
  const original = structuredClone(input.candidateMap.profiles);
  const session = createDH64VisualCalibrationSession(input);
  session.setProfile("bilabial_closure");
  const snapshot = session.setWeight("face_mpb_up", 0.42);
  assert.equal(snapshot.profiles.bilabial_closure.face_mpb_up, 0.42);
  assert.deepEqual(input.candidateMap.profiles, original);
});

test("requires profile selection and rejects channels outside the selected profile", () => {
  const session = createDH64VisualCalibrationSession(fixture());
  assert.throws(() => session.setWeight("face_mpb_up", 0.5), /PROFILE_NOT_SELECTED/);
  session.setProfile("vowel_a");
  assert.throws(() => session.setWeight("face_mpb_up", 0.5), /PROFILE_CHANNEL_NOT_FOUND/);
});

test("reset restores only the selected profile baseline", () => {
  const session = createDH64VisualCalibrationSession(fixture());
  session.setProfile("bilabial_closure");
  session.setWeight("face_mpb_up", 0.2);
  const snapshot = session.resetProfile();
  assert.equal(snapshot.profiles.bilabial_closure.face_mpb_up, 0.8);
  assert.equal(snapshot.profiles.vowel_a.face_mouth_open, 0.85);
});

test("export remains a non-approved draft with no invented review or corpus evidence", () => {
  const session = createDH64VisualCalibrationSession(fixture());
  session.setProfile("bilabial_closure");
  session.setWeight("face_mpb_up", 0.3);
  const draft = session.exportDraft();
  assert.equal(draft.mappingStatus, "DRAFT_NOT_APPROVED");
  assert.equal(draft.approvalEligible, false);
  assert.equal(draft.reviewEvidence, null);
  assert.equal(draft.corpusEvidence, null);
  assert.ok(draft.entries.every(entry => entry.status === "candidate"));
  assert.equal(draft.profiles.bilabial_closure.face_mpb_up, 0.3);
});
