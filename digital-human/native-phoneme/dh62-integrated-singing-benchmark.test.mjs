import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDH62IntegratedSingingBenchmark, DH62_SCHEMA } from "./dh62-integrated-singing-benchmark.mjs";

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
const split = {
  method: "SPEAKER_DISJOINT_HOLDOUT",
  trainSampleIds: ["sample-001"], testSampleIds: ["sample-002", "sample-003"],
  trainSpeakerIds: ["speaker-a"], testSpeakerIds: ["speaker-b", "speaker-c"]
};
function fixture() {
  const manifest = { schemaVersion: "1.0.0", datasetId: "dh62-fixture",
    createdAt: "2026-01-01T00:00:00.000Z",
    samples: [sample("sample-001", "speaker-a", HASHES[0]),
      sample("sample-002", "speaker-b", HASHES[1]),
      sample("sample-003", "speaker-c", HASHES[2])] };
  const references = ["sample-002", "sample-003"].map((sampleId, i) => ({
    sampleId, sourceAudioSha256: HASHES[i + 1], reviewerId: "frame-reviewer",
    reviewedOn: "2026-01-05",
    frames: [{ centerMs: 500, voiced: true, f0Hz: 220, vibrato: false }]
  }));
  const predictions = ["sample-002", "sample-003"].map((sampleId, i) => ({
    sampleId, sourceAudioSha256: HASHES[i + 1],
    units: [{ startMs: 0, endMs: 1000, phone: "test" }],
    frames: [{ centerMs: 500, voiced: true, f0Hz: 220, vibratoDetected: false }]
  }));
  const profiles = ["sample-001", "sample-002", "sample-003"].map((sampleId, i) => ({
    sampleId, sourceAudioSha256: HASHES[i], recordingKind: i === 2 ? "synthetic" : "real_recording",
    accompaniment: "none", techniques: ["legato"], vocalRange: "mid",
    environment: "studio", reviewerId: "profile-reviewer", reviewedOn: "2026-01-06"
  }));
  return { manifest, split, references, predictions, profiles };
}

test("runs DH-54 benchmark and DH-56 coverage in one report", () => {
  const result = evaluateDH62IntegratedSingingBenchmark(fixture());
  assert.equal(result.schema, DH62_SCHEMA);
  assert.equal(result.benchmark.overall.samples, 2);
  assert.equal(result.benchmark.overall.phoneErrorRate, 0);
  assert.equal(result.corpusCoverage.profileCoverage.coverageRate, 1);
  assert.equal(result.corpusCoverage.recordingKinds.realRecording.profileCount, 2);
  assert.equal(result.corpusCoverage.recordingKinds.synthetic.profileCount, 1);
  assert.equal(result.claims.realWorldAccuracyEstablished, false);
});

test("omitted metadata profiles are reported as missing instead of fabricated", () => {
  const input = fixture();
  delete input.profiles;
  const result = evaluateDH62IntegratedSingingBenchmark(input);
  assert.equal(result.corpusCoverage.profileCoverage.profiledSampleCount, 0);
  assert.equal(result.corpusCoverage.profileCoverage.missingProfileCount, 3);
  assert.equal(result.corpusCoverage.profileCoverage.coverageRate, 0);
});

test("accepts DH-61 candidate adapter output only through its aligned DH-54 prediction", () => {
  const input = fixture();
  const prediction = input.predictions[0];
  input.predictions[0] = {
    schema: "aivault.dh61.nmf-benchmark-prediction-adapter.v1",
    sampleId: prediction.sampleId,
    sourceAudioSha256: prediction.sourceAudioSha256,
    benchmarkPrediction: prediction
  };
  const result = evaluateDH62IntegratedSingingBenchmark(input);
  assert.equal(result.predictionSources.dh61NmfAdapterPredictionCount, 1);
  assert.equal(result.predictionSources.directDH54PredictionCount, 1);
  assert.equal(result.predictionSources.vocalIsolationEstablished, false);
});

test("rejects DH-61 adapter provenance mismatch and missing alignment", () => {
  const input = fixture();
  const prediction = input.predictions[0];
  input.predictions[0] = {
    schema: "aivault.dh61.nmf-benchmark-prediction-adapter.v1",
    sampleId: prediction.sampleId,
    sourceAudioSha256: HASHES[0],
    benchmarkPrediction: prediction
  };
  assert.throws(() => evaluateDH62IntegratedSingingBenchmark(input), /PROVENANCE_MISMATCH/);
  const second = fixture();
  second.predictions[0] = {
    schema: "aivault.dh61.nmf-benchmark-prediction-adapter.v1",
    sampleId: prediction.sampleId,
    sourceAudioSha256: prediction.sourceAudioSha256,
    benchmarkPrediction: null
  };
  assert.throws(() => evaluateDH62IntegratedSingingBenchmark(second), /ALIGNMENT_REQUIRED/);
});
