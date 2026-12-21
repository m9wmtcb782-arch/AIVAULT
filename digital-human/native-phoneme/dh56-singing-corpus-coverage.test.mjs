import test from "node:test";
import assert from "node:assert/strict";
import { auditDH56SingingCorpusCoverage } from "./dh56-singing-corpus-coverage.mjs";

const HASHES = ["a".repeat(64), "b".repeat(64), "c".repeat(64)];
function sample(sampleId, speakerId, hash) {
  return {
    schemaVersion: "1.0.0", sampleId,
    audio: { sha256: hash, durationMs: 1000, sampleRateHz: 16000, channels: 1, container: "wav" },
    rights: { basis: "explicit_consent", evidenceRef: "consent-" + sampleId,
      usageScope: "training,evaluation", consentConfirmed: true },
    recording: { language: "zh-TW", speakerId, mode: "singing", recordedOn: "2026-01-01" },
    transcript: { text: "測試歌詞" },
    annotation: { status: "approved",
      units: [{ startMs: 0, endMs: 1000, text: "測試", phone: "test", tone: 1, confidence: 1 }],
      provenance: { annotatorId: "annotator-1", annotatedOn: "2026-01-02",
        reviewerId: "reviewer-1", reviewedOn: "2026-01-03" } }
  };
}
function profile(sampleId, hash, overrides = {}) {
  return { sampleId, sourceAudioSha256: hash, recordingKind: "real_recording",
    accompaniment: "none", techniques: ["legato"], vocalRange: "mid",
    environment: "studio", reviewerId: "metadata-reviewer", reviewedOn: "2026-01-04",
    ...overrides };
}
function fixture() {
  const manifest = { schemaVersion: "1.0.0", datasetId: "dh56-fixture",
    createdAt: "2026-01-01T00:00:00.000Z",
    samples: [sample("sample-001", "speaker-a", HASHES[0]),
      sample("sample-002", "speaker-b", HASHES[1]),
      sample("sample-003", "speaker-c", HASHES[2])] };
  const split = { method: "SPEAKER_DISJOINT_HOLDOUT",
    trainSampleIds: ["sample-001"], testSampleIds: ["sample-002", "sample-003"],
    trainSpeakerIds: ["speaker-a"], testSpeakerIds: ["speaker-b", "speaker-c"] };
  const profiles = [
    profile("sample-001", HASHES[0]),
    profile("sample-002", HASHES[1], { accompaniment: "high", techniques: ["vibrato", "melisma"], environment: "live", vocalRange: "high" }),
    profile("sample-003", HASHES[2], { recordingKind: "synthetic", accompaniment: "medium", techniques: ["portamento"] })
  ];
  return { manifest, split, profiles };
}

test("separates real recordings from synthetic samples in coverage reports", () => {
  const result = auditDH56SingingCorpusCoverage(fixture());
  assert.equal(result.profileCoverage.coverageRate, 1);
  assert.equal(result.recordingKinds.realRecording.profileCount, 2);
  assert.equal(result.recordingKinds.synthetic.profileCount, 1);
  assert.equal(result.realRecordingCoverage.accompaniment.high.sampleCount, 1);
  assert.equal(result.realRecordingCoverage.accompaniment.medium.sampleCount, 0);
  assert.equal(result.realRecordingCoverage.techniques.vibrato.sampleCount, 1);
  assert.equal(result.claims.syntheticSamplesCountedAsReal, false);
  assert.equal(result.claims.realRecordingAccuracyEstablished, false);
});

test("reports missing profiles and unobserved real-recording categories without inventing samples", () => {
  const input = fixture();
  input.profiles.pop();
  const result = auditDH56SingingCorpusCoverage(input);
  assert.equal(result.profileCoverage.missingProfileCount, 1);
  assert.deepEqual(result.profileCoverage.missingProfileSampleIds, ["sample-003"]);
  assert.ok(result.unobservedRealRecordingCategories.accompaniment.includes("medium"));
  assert.equal(result.recordingKinds.synthetic.profileCount, 0);
});

test("rejects source audio hash mismatches", () => {
  const input = fixture();
  input.profiles[0].sourceAudioSha256 = HASHES[2];
  assert.throws(() => auditDH56SingingCorpusCoverage(input), /SOURCE_AUDIO_HASH_MISMATCH/);
});

test("rejects speaker leakage and mismatched speaker split declarations", () => {
  const input = fixture();
  input.split.testSpeakerIds.push("speaker-a");
  assert.throws(() => auditDH56SingingCorpusCoverage(input), /SPLIT_LEAKAGE_OR_DUPLICATE/);
});

test("rejects unreviewed metadata and unknown vocal technique labels", () => {
  const input = fixture();
  input.profiles[0].reviewerId = "";
  assert.throws(() => auditDH56SingingCorpusCoverage(input), /PROFILE_REVIEW_PROVENANCE_REQUIRED/);
  const second = fixture();
  second.profiles[0].techniques = ["robot-singing"];
  assert.throws(() => auditDH56SingingCorpusCoverage(second), /TECHNIQUES_INVALID/);
});

test("rejects non-evaluation samples from the benchmark eligible set", () => {
  const input = fixture();
  input.manifest.samples[0].rights.usageScope = "training";
  assert.throws(() => auditDH56SingingCorpusCoverage(input), /SPLIT_SAMPLE_COVERAGE_INVALID/);
});

test("keeps synthetic coverage separate and makes no acoustic inference claim", () => {
  const result = auditDH56SingingCorpusCoverage(fixture());
  assert.equal(result.claims.audioAnalyzed, false);
  assert.equal(result.claims.vocalTraitsInferred, false);
  assert.equal(result.claims.profileLabelsHumanReviewed, true);
  assert.equal(result.split.speakerOverlap.length, 0);
});
