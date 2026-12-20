import test from "node:test";
import assert from "node:assert/strict";
import { validateCorpusSample, validateCorpusManifest } from "./dh39-corpus-schema.mjs";

const validSample = () => ({
  schemaVersion: "1.0.0",
  sampleId: "sample.synthetic.001",
  audio: { sha256: "a".repeat(64), durationMs: 1000, sampleRateHz: 16000, channels: 1, container: "wav" },
  rights: { basis: "original_recording", evidenceRef: "TEST_ONLY", usageScope: "synthetic unit test", consentConfirmed: true },
  recording: { language: "cmn-Hant-TW", speakerId: "speaker-test-01", mode: "speech", recordedOn: "2026-12-20" },
  transcript: { text: "你" },
  annotation: {
    status: "approved",
    provenance: { annotatorId: "annotator-test", annotatedOn: "2026-12-20", reviewerId: "reviewer-test", reviewedOn: "2026-12-20" },
    units: [{ startMs: 0, endMs: 500, text: "你", phone: "n", tone: 3, confidence: 0.9 }]
  }
});

test("accepts a structurally valid synthetic sample", () => {
  assert.equal(validateCorpusSample(validSample()).ok, true);
});

test("rejects unconfirmed rights and invalid audio hash", () => {
  const sample = validSample();
  sample.rights.consentConfirmed = false;
  sample.audio.sha256 = "not-a-hash";
  const result = validateCorpusSample(sample);
  assert.ok(result.errors.some(item => item.code === "CONSENT_NOT_CONFIRMED"));
  assert.ok(result.errors.some(item => item.code === "SHA256_REQUIRED"));
});

test("rejects annotation intervals outside audio duration and overlaps", () => {
  const sample = validSample();
  sample.annotation.units = [
    { startMs: 0, endMs: 700, text: "你", phone: "n", tone: 3, confidence: 0.9 },
    { startMs: 600, endMs: 1200, text: "好", phone: "h", tone: 3, confidence: 0.8 }
  ];
  const result = validateCorpusSample(sample);
  assert.ok(result.errors.some(item => item.code === "OVERLAPPING_OR_UNSORTED_UNIT"));
  assert.ok(result.errors.some(item => item.code === "TIME_RANGE_INVALID"));
});

test("approved annotations require a reviewer and review date", () => {
  const sample = validSample();
  delete sample.annotation.provenance.reviewerId;
  const result = validateCorpusSample(sample);
  assert.ok(result.errors.some(item => item.code === "APPROVAL_REQUIRES_REVIEWER_AND_DATE"));
});

test("manifest rejects duplicate sample IDs", () => {
  const sample = validSample();
  const result = validateCorpusManifest({ schemaVersion: "1.0.0", samples: [sample, sample] });
  assert.ok(result.errors.some(item => item.code === "DUPLICATE_SAMPLE_ID"));
});
