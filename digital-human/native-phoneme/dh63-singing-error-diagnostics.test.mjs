import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDH62IntegratedSingingBenchmark } from "./dh62-integrated-singing-benchmark.mjs";
import { analyzeDH63SingingErrors, DH63_SCHEMA } from "./dh63-singing-error-diagnostics.mjs";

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
      units: [{ startMs: 0, endMs: 500, text: "測", phone: "tsh", tone: 4, confidence: 1 },
        { startMs: 500, endMs: 1000, text: "試", phone: "si", tone: 4, confidence: 1 }],
      provenance: { annotatorId: "annotator-1", annotatedOn: "2026-01-02",
        reviewerId: "reviewer-1", reviewedOn: "2026-01-03" } }
  };
}
function fixture() {
  const manifest = { schemaVersion: "1.0.0", datasetId: "dh63-fixture",
    createdAt: "2026-01-01T00:00:00.000Z",
    samples: [sample("sample-001", "speaker-a", HASHES[0]),
      sample("sample-002", "speaker-b", HASHES[1]),
      sample("sample-003", "speaker-c", HASHES[2])] };
  const split = { method: "SPEAKER_DISJOINT_HOLDOUT",
    trainSampleIds: ["sample-001"], testSampleIds: ["sample-002", "sample-003"],
    trainSpeakerIds: ["speaker-a"], testSpeakerIds: ["speaker-b", "speaker-c"] };
  const references = ["sample-002", "sample-003"].map((sampleId, i) => ({
    sampleId, sourceAudioSha256: HASHES[i + 1], reviewerId: "frame-reviewer",
    reviewedOn: "2026-01-05",
    frames: [{ centerMs: 250, voiced: true, f0Hz: 220, vibrato: false },
      { centerMs: 750, voiced: true, f0Hz: 220, vibrato: true }]
  }));
  const predictions = ["sample-002", "sample-003"].map((sampleId, i) => ({
    sampleId, sourceAudioSha256: HASHES[i + 1],
    units: i === 0
      ? [{ startMs: 0, endMs: 400, phone: "tsh" }, { startMs: 400, endMs: 1000, phone: "si" }]
      : [{ startMs: 0, endMs: 500, phone: "tsh" }, { startMs: 500, endMs: 1000, phone: "si" }],
    frames: i === 0
      ? [{ centerMs: 250, voiced: true, f0Hz: 246.94, vibratoDetected: false },
        { centerMs: 750, voiced: false, vibratoDetected: false }]
      : [{ centerMs: 250, voiced: true, f0Hz: 220, vibratoDetected: false },
        { centerMs: 750, voiced: true, f0Hz: 220, vibratoDetected: true }]
  }));
  const profiles = ["sample-001", "sample-002", "sample-003"].map((sampleId, i) => ({
    sampleId, sourceAudioSha256: HASHES[i], recordingKind: i === 2 ? "synthetic" : "real_recording",
    accompaniment: i === 1 ? "high" : "none", techniques: i === 1 ? ["vibrato"] : ["legato"],
    vocalRange: "mid", environment: i === 1 ? "live" : "studio",
    reviewerId: "profile-reviewer", reviewedOn: "2026-01-06"
  }));
  const report = evaluateDH62IntegratedSingingBenchmark({ manifest, split, references, predictions, profiles });
  return { report, profiles };
}

test("ranks measured per-sample discrepancies without asserting a root cause", () => {
  const { report, profiles } = fixture();
  const result = analyzeDH63SingingErrors(report, { profiles });
  assert.equal(result.schema, DH63_SCHEMA);
  assert.equal(result.benchmarkSampleCount, 2);
  assert.equal(result.sampleDiagnostics[0].sampleId, "sample-002");
  assert.ok(result.sampleDiagnostics[0].findings.length > 0);
  assert.equal(result.claims.rootCauseEstablished, false);
  assert.equal(result.claims.waveformAnalyzed, false);
});

test("stratifies only reviewed real-recording profiles and keeps synthetic out", () => {
  const { report, profiles } = fixture();
  const result = analyzeDH63SingingErrors(report, { profiles });
  assert.equal(result.realRecordingStrata.accompaniment.high.sampleCount, 1);
  assert.equal(result.realRecordingStrata.techniques.vibrato.sampleCount, 1);
  assert.equal(result.realRecordingStrata.environment.live.sampleCount, 1);
  assert.equal(result.profileCoverage.realRecordingProfileCount, 1);
  assert.equal(result.profileCoverage.ignoredNonBenchmarkProfileCount, 1);
});

test("reports missing benchmark profiles without making up condition labels", () => {
  const { report } = fixture();
  const result = analyzeDH63SingingErrors(report);
  assert.deepEqual(result.profileCoverage.unprofiledBenchmarkSampleIds, ["sample-002", "sample-003"]);
  assert.deepEqual(result.realRecordingStrata.accompaniment, {});
});

test("rejects a non-DH62 report and duplicate or out-of-scope profiles", () => {
  const { report, profiles } = fixture();
  assert.throws(() => analyzeDH63SingingErrors({}), /DH62_REPORT_REQUIRED/);
  assert.throws(() => analyzeDH63SingingErrors(report, { profiles: [profiles[1], profiles[1]] }), /PROFILE_SAMPLE_INVALID/);
  const outOfScope = analyzeDH63SingingErrors(report, { profiles: [{ ...profiles[0], sampleId: "train-or-other-split" }] });
  assert.equal(outOfScope.profileCoverage.ignoredNonBenchmarkProfileCount, 1);
});

test("keeps aggregate diagnostics reproducible and explicitly non-inferential", () => {
  const { report, profiles } = fixture();
  const first = analyzeDH63SingingErrors(report, { profiles });
  const second = analyzeDH63SingingErrors(report, { profiles });
  assert.deepEqual(first.overall, second.overall);
  assert.equal(first.claims.modelInferencePerformed, false);
  assert.equal(first.claims.trainingPerformed, false);
  assert.equal(first.claims.realWorldAccuracyEstablished, false);
});
