import test from "node:test";
import assert from "node:assert/strict";
import { trainDH49FromPcmManifest } from "./dh49-pcm-to-gru-training.mjs";

function makeCorpus() {
  const samples = [], pcmBySampleId = {};
  for (let n = 1; n <= 3; n++) {
    const sampleId = "sample-" + String(n).padStart(3, "0");
    const sha = String(n).repeat(64);
    samples.push({
      schemaVersion: "1.0.0", sampleId,
      audio: { sha256: sha, durationMs: 100, sampleRateHz: 16000, channels: 1, container: "wav" },
      rights: { basis: "explicit_consent", evidenceRef: "consent-record-" + n, usageScope: "training,evaluation", consentConfirmed: true },
      recording: { language: "zh-TW", speakerId: "speaker-" + n, mode: "speech", recordedOn: "2026-01-02" },
      transcript: { text: "啊一" },
      annotation: {
        status: "approved",
        provenance: { annotatorId: "annotator-001", annotatedOn: "2026-01-03", reviewerId: "reviewer-001", reviewedOn: "2026-01-04" },
        units: [
          { startMs: 0, endMs: 50, text: "啊", phone: "a", tone: 1, confidence: 1 },
          { startMs: 50, endMs: 100, text: "一", phone: "i", tone: 2, confidence: 1 }
        ]
      }
    });
    const pcm = new Float32Array(1600);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.45 * Math.sin(2 * Math.PI * (180 + n * 10) * i / 16000);
    }
    pcmBySampleId[sampleId] = { pcm, sampleRate: 16000, sourceAudioSha256: sha };
  }
  return { manifest: { schemaVersion: "1.0.0", datasetId: "dh49-test", samples }, pcmBySampleId };
}

test("extracts local PCM into DH-45-compatible features and trains DH-47", () => {
  const { manifest, pcmBySampleId } = makeCorpus();
  const result = trainDH49FromPcmManifest(manifest, pcmBySampleId, {
    seed: 49, hiddenSize: 4, epochs: 2, learningRate: 0.01
  });
  assert.equal(result.featureExtraction.featureDimensions, 46);
  assert.equal(result.featureExtraction.uploaded, false);
  assert.equal(result.featureExtraction.sourceAudioSha256Attestation, "CALLER_SUPPLIED_NOT_INDEPENDENTLY_RECOMPUTED");
  assert.equal(result.featureExtraction.extractedFrameCount, 24);
  assert.equal(result.model.training.trainingStatus, "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW");
  assert.ok(result.testMetrics.frames > 0);
});

test("rejects PCM whose source hash attestation differs from the manifest", () => {
  const { manifest, pcmBySampleId } = makeCorpus();
  pcmBySampleId["sample-001"].sourceAudioSha256 = "f".repeat(64);
  assert.throws(() => trainDH49FromPcmManifest(manifest, pcmBySampleId), /PCM_SOURCE_HASH_ATTESTATION_MISMATCH/);
});

test("rejects non-finite or out-of-range decoded PCM", () => {
  const first = makeCorpus();
  first.pcmBySampleId["sample-001"].pcm[5] = NaN;
  assert.throws(() => trainDH49FromPcmManifest(first.manifest, first.pcmBySampleId), /PCM_SAMPLE_OUT_OF_RANGE/);
  const second = makeCorpus();
  second.pcmBySampleId["sample-001"].pcm[5] = 1.5;
  assert.throws(() => trainDH49FromPcmManifest(second.manifest, second.pcmBySampleId), /PCM_SAMPLE_OUT_OF_RANGE/);
});

test("rejects sample-rate and duration mismatches", () => {
  const first = makeCorpus();
  first.pcmBySampleId["sample-001"].sampleRate = 22050;
  assert.throws(() => trainDH49FromPcmManifest(first.manifest, first.pcmBySampleId), /PCM_SAMPLE_RATE_MISMATCH/);
  const second = makeCorpus();
  second.pcmBySampleId["sample-001"].pcm = new Float32Array(16000);
  assert.throws(() => trainDH49FromPcmManifest(second.manifest, second.pcmBySampleId), /PCM_DURATION_MISMATCH/);
});

test("refuses a manifest without the required three approved speaker recordings", () => {
  const { manifest, pcmBySampleId } = makeCorpus();
  manifest.samples.pop();
  delete pcmBySampleId["sample-003"];
  assert.throws(() => trainDH49FromPcmManifest(manifest, pcmBySampleId), /THREE_OR_MORE_APPROVED_RECORDINGS/);
});

test("accepts model-training scope tokens and rejects substring-only scope", () => {
  const valid = makeCorpus();
  for (const sample of valid.manifest.samples) sample.rights.usageScope = "speech_model_training";
  const result = trainDH49FromPcmManifest(valid.manifest, valid.pcmBySampleId, {
    seed: 49, hiddenSize: 4, epochs: 1, learningRate: 0.01
  });
  assert.equal(result.model.training.trainingStatus, "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW");
  const invalid = makeCorpus();
  for (const sample of invalid.manifest.samples) sample.rights.usageScope = "nottraining";
  assert.throws(() => trainDH49FromPcmManifest(invalid.manifest, invalid.pcmBySampleId), /THREE_OR_MORE_APPROVED_RECORDINGS/);
});
test("caps manifest sample count before retaining decoded PCM", () => {
  const { manifest } = makeCorpus();
  const template = structuredClone(manifest.samples[0]);
  manifest.samples = Array.from({ length: 129 }, (_, i) => ({
    ...structuredClone(template),
    sampleId: "sample-" + String(i + 1).padStart(3, "0"),
    recording: { ...template.recording, speakerId: "speaker-" + (i + 1) }
  }));
  assert.throws(() => trainDH49FromPcmManifest(manifest, {}), /MANIFEST_SAMPLE_LIMIT_EXCEEDED/);
});
