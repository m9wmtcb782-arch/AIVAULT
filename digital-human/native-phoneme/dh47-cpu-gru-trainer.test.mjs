import test from "node:test";
import assert from "node:assert/strict";
import { trainDH47FromManifest, inferDH47Sequence } from "./dh47-cpu-gru-trainer.mjs";

function makeCorpus() {
  const samples = [], sequencesBySampleId = {};
  for (let n = 1; n <= 3; n++) {
    const sampleId = "sample-" + String(n).padStart(3, "0");
    const sha = String(n).repeat(64);
    samples.push({
      schemaVersion: "1.0.0",
      sampleId,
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
    const frames = [];
    for (const [phone, tone, start, base] of [["a", 1, 10, 0.1], ["i", 2, 60, 0.9]]) {
      for (let k = 0; k < 4; k++) {
        const features = Array.from({ length: 46 }, (_, i) => base + i * 0.0005 + n * 0.0001 + k * 0.0002);
        frames.push({ timestampMs: start + k * 10, features, phone, tone });
      }
    }
    sequencesBySampleId[sampleId] = { sourceAudioSha256: sha, frames };
  }
  return { manifest: { schemaVersion: "1.0.0", datasetId: "dh47-test", samples }, sequencesBySampleId };
}

test("trains an in-memory DH-46-compatible CPU GRU model", () => {
  const { manifest, sequencesBySampleId } = makeCorpus();
  const result = trainDH47FromManifest(manifest, sequencesBySampleId, {
    seed: 47, hiddenSize: 4, epochs: 3, learningRate: 0.01
  });
  assert.equal(result.model.inputSize, 46);
  assert.equal(result.model.hiddenSize, 4);
  assert.equal(result.model.labels.length, 2);
  assert.equal(result.model.training.trainingStatus, "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW");
  assert.equal(result.model.training.weightsPersisted, false);
  assert.equal(result.history.length, 3);
  assert.ok(result.testMetrics.frames > 0);
  assert.deepEqual(
    [...result.split.speakerIds.train, ...result.split.speakerIds.validation, ...result.split.speakerIds.test].sort(),
    ["speaker-1", "speaker-2", "speaker-3"]
  );
  const all = [
    ...result.split.speakerIds.train,
    ...result.split.speakerIds.validation,
    ...result.split.speakerIds.test
  ];
  assert.equal(new Set(all).size, 3);
  const prediction = inferDH47Sequence(result.model, Array.from({ length: 2 }, (_, i) =>
    Array.from({ length: 46 }, () => i ? 0.9 : 0.1)
  ), { timestampsMs: [10, 60], abstainThreshold: 0 });
  assert.equal(prediction.frames.length, 2);
  assert.ok("tone" in prediction.frames[0]);
  assert.equal(prediction.uploaded, false);
});

test("refuses PCM feature sequences whose source hash does not match the manifest", () => {
  const { manifest, sequencesBySampleId } = makeCorpus();
  sequencesBySampleId["sample-001"].sourceAudioSha256 = "f".repeat(64);
  assert.throws(() => trainDH47FromManifest(manifest, sequencesBySampleId), /SOURCE_AUDIO_HASH_ATTESTATION_MISMATCH/);
});

test("refuses feature labels that disagree with approved DH-39 annotation", () => {
  const { manifest, sequencesBySampleId } = makeCorpus();
  sequencesBySampleId["sample-001"].frames[0].phone = "wrong";
  assert.throws(() => trainDH47FromManifest(manifest, sequencesBySampleId), /FRAME_LABEL_DOES_NOT_MATCH_APPROVED_ANNOTATION/);
});

test("refuses speaker leakage when fewer than three distinct speakers exist", () => {
  const { manifest, sequencesBySampleId } = makeCorpus();
  manifest.samples[1].recording.speakerId = "speaker-1";
  manifest.samples[2].recording.speakerId = "speaker-1";
  assert.throws(() => trainDH47FromManifest(manifest, sequencesBySampleId), /THREE_OR_MORE_DISTINCT_SPEAKERS/);
});

test("refuses malformed feature dimensions and non-finite values", () => {
  const first = makeCorpus();
  first.sequencesBySampleId["sample-001"].frames[0].features.pop();
  assert.throws(() => trainDH47FromManifest(first.manifest, first.sequencesBySampleId), /FEATURE_FRAME_0_SHAPE_INVALID/);
  const second = makeCorpus();
  second.sequencesBySampleId["sample-001"].frames[0].features[0] = Infinity;
  assert.throws(() => trainDH47FromManifest(second.manifest, second.sequencesBySampleId), /FEATURE_FRAME_0_NON_FINITE/);
});

test("rejects invalid hyperparameters", () => {
  const { manifest, sequencesBySampleId } = makeCorpus();
  assert.throws(() => trainDH47FromManifest(manifest, sequencesBySampleId, { hiddenSize: 0 }), /HIDDEN_SIZE_INVALID/);
  assert.throws(() => trainDH47FromManifest(manifest, sequencesBySampleId, { epochs: 101 }), /EPOCHS_INVALID/);
});

test("accepts explicit model-training scope tokens but rejects substring-only scope", () => {
  const valid = makeCorpus();
  for (const sample of valid.manifest.samples) sample.rights.usageScope = "speech_model_training";
  const result = trainDH47FromManifest(valid.manifest, valid.sequencesBySampleId, {
    seed: 47, hiddenSize: 4, epochs: 1, learningRate: 0.01
  });
  assert.equal(result.model.training.trainingStatus, "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW");
  const invalid = makeCorpus();
  for (const sample of invalid.manifest.samples) sample.rights.usageScope = "nottraining";
  assert.throws(() => trainDH47FromManifest(invalid.manifest, invalid.sequencesBySampleId), /THREE_OR_MORE_APPROVED_RECORDINGS/);
});
test("rejects the same source audio assigned to different speakers", () => {
  const { manifest, sequencesBySampleId } = makeCorpus();
  manifest.samples[1].audio.sha256 = manifest.samples[0].audio.sha256;
  sequencesBySampleId["sample-002"].sourceAudioSha256 = manifest.samples[0].audio.sha256;
  assert.throws(() => trainDH47FromManifest(manifest, sequencesBySampleId), /DUPLICATE_AUDIO_HASH_ACROSS_SPEAKERS/);
});
test("rejects invalid seeds and excessive estimated CPU work", () => {
  const small = makeCorpus();
  assert.throws(() => trainDH47FromManifest(small.manifest, small.sequencesBySampleId, { seed: -1 }), /DH47_SEED_INVALID/);
  const large = makeCorpus();
  for (const sample of large.manifest.samples) {
    sample.audio.durationMs = 400;
    sample.annotation.units = [
      { startMs: 0, endMs: 200, text: "啊", phone: "a", tone: 1, confidence: 1 },
      { startMs: 200, endMs: 400, text: "一", phone: "i", tone: 2, confidence: 1 }
    ];
    const frames = Array.from({ length: 400 }, (_, i) => ({
      timestampMs: i + 0.5,
      features: Array.from({ length: 46 }, (_, j) => 0.1 + i * 0.00001 + j * 0.0001),
      phone: i < 200 ? "a" : "i",
      tone: i < 200 ? 1 : 2
    }));
    large.sequencesBySampleId[sample.sampleId] = { sourceAudioSha256: sample.audio.sha256, frames };
  }
  assert.throws(() => trainDH47FromManifest(large.manifest, large.sequencesBySampleId, {
    seed: 47, hiddenSize: 64, epochs: 100
  }), /DH47_TRAINING_COMPUTE_BUDGET_EXCEEDED/);
});
