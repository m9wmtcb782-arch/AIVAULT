import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDH54SingingBenchmark } from "./dh54-singing-benchmark-evaluator.mjs";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
function sample(sampleId, speakerId, hash) {
  return {
    schemaVersion: "1.0.0", sampleId,
    audio: { sha256: hash, durationMs: 200, sampleRateHz: 16000, channels: 1, container: "wav" },
    rights: { basis: "explicit_consent", evidenceRef: "consent-record-" + sampleId,
      usageScope: "training,evaluation", consentConfirmed: true },
    recording: { language: "zh-TW", speakerId, mode: "singing", recordedOn: "2026-01-01" },
    transcript: { text: "你好" },
    annotation: {
      status: "approved",
      units: [
        { startMs: 0, endMs: 100, text: "你", phone: "ni3", tone: 3, confidence: 1 },
        { startMs: 100, endMs: 200, text: "好", phone: "hao3", tone: 3, confidence: 1 }
      ],
      provenance: { annotatorId: "annotator-1", annotatedOn: "2026-01-02",
        reviewerId: "reviewer-1", reviewedOn: "2026-01-03" }
    }
  };
}
const frames = [
  { centerMs: 25, voiced: true, f0Hz: 220, vibrato: true },
  { centerMs: 75, voiced: true, f0Hz: 220, vibrato: true },
  { centerMs: 125, voiced: false, f0Hz: null, vibrato: false },
  { centerMs: 175, voiced: true, f0Hz: 220, vibrato: false }
];
function fixture() {
  const manifest = { schemaVersion: "1.0.0", datasetId: "dh54-test", createdAt: "2026-01-01T00:00:00.000Z",
    samples: [sample("sample-001", "speaker-a", HASH_A),
      sample("sample-002", "speaker-b", HASH_B), sample("sample-003", "speaker-c", HASH_C)] };
  const split = { method: "SPEAKER_DISJOINT_HOLDOUT",
    trainSampleIds: ["sample-001"], testSampleIds: ["sample-002", "sample-003"],
    trainSpeakerIds: ["speaker-a"], testSpeakerIds: ["speaker-b", "speaker-c"] };
  const references = ["sample-002", "sample-003"].map((sampleId, index) => ({
    sampleId, sourceAudioSha256: index ? HASH_C : HASH_B,
    reviewerId: "frame-reviewer-" + index, reviewedOn: "2026-01-04", frames
  }));
  const predictions = ["sample-002", "sample-003"].map((sampleId, index) => ({
    sampleId, sourceAudioSha256: index ? HASH_C : HASH_B,
    units: [
      { startMs: 0, endMs: 100, phone: "ni3" },
      { startMs: 100, endMs: 200, phone: "hao3" }
    ],
    frames: [
      { centerMs: 25, voiced: true, f0Hz: 220, vibratoDetected: true },
      { centerMs: 75, voiced: true, f0Hz: 220, vibratoDetected: true },
      { centerMs: 125, voiced: false, f0Hz: null, vibratoDetected: false },
      { centerMs: 175, voiced: true, f0Hz: 220, vibratoDetected: false }
    ]
  }));
  return { manifest, split, references, predictions };
}

test("scores perfect held-out singing predictions across independent metrics", () => {
  const result = evaluateDH54SingingBenchmark(fixture());
  assert.equal(result.schema, "aivault.dh54.singing-benchmark.v1");
  assert.deepEqual(result.claims, {
    realWorldAccuracyEstablished: false, modelInferencePerformed: false,
    rightsGated: true, speakerDisjoint: true
  });
  assert.equal(result.overall.samples, 2);
  assert.equal(result.overall.phoneErrorRate, 0);
  assert.equal(result.overall.boundaryF1, 1);
  assert.equal(result.overall.voicedF1, 1);
  assert.equal(result.overall.meanAbsolutePitchErrorCents, 0);
  assert.equal(result.overall.vibratoF1, 1);
  assert.deepEqual(result.split.speakerOverlap, []);
});

test("rejects a source audio hash mismatch", () => {
  const input = fixture();
  input.predictions[0].sourceAudioSha256 = HASH_A;
  assert.throws(() => evaluateDH54SingingBenchmark(input), /SOURCE_AUDIO_HASH_MISMATCH/);
});

test("rejects speaker leakage and incorrect speaker-to-sample mapping", () => {
  const input = fixture();
  input.split.testSpeakerIds.push("speaker-a");
  assert.throws(() => evaluateDH54SingingBenchmark(input), /SPLIT_LEAKAGE_OR_DUPLICATE/);
});

test("requires evaluation scope, consent, approved annotations and human frame review", () => {
  const input = fixture();
  input.manifest.samples[1].rights.usageScope = "training";
  assert.throws(() => evaluateDH54SingingBenchmark(input), /SPLIT_SAMPLE_COVERAGE_INVALID/);
  const second = fixture();
  second.references[0].reviewerId = "";
  assert.throws(() => evaluateDH54SingingBenchmark(second), /FRAME_REFERENCE_REVIEW_PROVENANCE_REQUIRED/);
});

test("requires complete held-out predictions and references", () => {
  const input = fixture();
  input.predictions.pop();
  assert.throws(() => evaluateDH54SingingBenchmark(input), /HELD_OUT_COVERAGE_INCOMPLETE/);
});

test("counts missed reference frames and spurious predicted voiced frames", () => {
  const input = fixture();
  input.predictions[0].frames = [
    { centerMs: 25, voiced: false, f0Hz: null, vibratoDetected: false },
    { centerMs: 75, voiced: true, f0Hz: 220, vibratoDetected: true },
    { centerMs: 125, voiced: true, f0Hz: 220, vibratoDetected: true },
    { centerMs: 175, voiced: true, f0Hz: 220, vibratoDetected: false },
    { centerMs: 195, voiced: true, f0Hz: 220, vibratoDetected: true }
  ];
  const result = evaluateDH54SingingBenchmark(input);
  const row = result.rows.find(item => item.sampleId === "sample-002");
  assert.ok(row.frames.voiced.falsePositive >= 1);
  assert.ok(row.frames.voiced.falseNegative >= 1);
  assert.ok(row.frames.unmatchedReferenceFrames >= 0);
});

test("supports configurable boundary and pitch tolerances", () => {
  const input = fixture();
  input.predictions[0].units[0].endMs = 130;
  input.predictions[0].units[1].startMs = 130;
  input.predictions[0].frames[0].f0Hz = 226;
  const result = evaluateDH54SingingBenchmark(input, {
    boundaryToleranceMs: 20, pitchToleranceCents: 25
  });
  assert.equal(result.options.boundaryToleranceMs, 20);
  assert.equal(result.options.pitchToleranceCents, 25);
  assert.ok(result.overall.meanAbsolutePitchErrorCents > 0);
});
