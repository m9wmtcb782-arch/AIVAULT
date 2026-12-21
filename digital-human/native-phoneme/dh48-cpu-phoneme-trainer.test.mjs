import test from "node:test";
import assert from "node:assert/strict";
import { splitBySpeaker, trainCpuPhonemeModel, predictPhonemeFrame, createDh48Checkpoint, verifyDh48Checkpoint } from "./dh48-cpu-phoneme-trainer.mjs";
function corpus(speakerCount = 6) {
  return Array.from({ length: speakerCount }, (_, i) => ({
    schemaVersion: "1.0.0", modelTraining: false, audioUploaded: false,
    rightsGate: "PASSED_DECLARATIONS_ONLY", annotationGate: "APPROVED_HUMAN_ANNOTATION",
    sampleId: "sample-" + String(i).padStart(3, "0"), speakerId: "speaker-anon-" + String(i).padStart(3, "0"),
    sourceAudioSha256: (i.toString(16).padStart(1, "0") + "a".repeat(63)).slice(0, 64),
    featureSpec: { type: "LOG_MEL", dimension: 8 }, phoneInventory: ["sil", "n", "i"],
    frames: Array.from({ length: 12 }, (_, j) => ({
      timeMs: j * 10, features: Array.from({ length: 8 }, (_, k) => Math.sin((i + 1) * (j + 1) * (k + 1) * 0.03)),
      target: { phoneId: (i + j) % 3, tone: (i + j) % 5 + 1 }
    }))
  }));
}
test("speaker-disjoint deterministic train/validation/test partitions", () => {
  const data = corpus(6), a = splitBySpeaker(data, { seed: 7 }), b = splitBySpeaker(data, { seed: 7 });
  assert.deepEqual(a.speakers, b.speakers);
  for (const x of a.speakers.train) assert.ok(!a.speakers.validation.includes(x) && !a.speakers.test.includes(x));
  for (const x of a.speakers.validation) assert.ok(!a.speakers.test.includes(x));
  assert.ok(a.train.length && a.validation.length && a.test.length);
});
test("three speakers are sufficient to create three nonempty disjoint splits", () => {
  const split = splitBySpeaker(corpus(3));
  assert.equal(split.speakers.train.length, 1);
  assert.equal(split.speakers.validation.length, 1);
  assert.equal(split.speakers.test.length, 1);
});
test("rejects fewer than three distinct speakers", () => {
  const data = corpus(3);
  data[2].speakerId = data[1].speakerId;
  assert.throws(() => splitBySpeaker(data), /AT_LEAST_THREE_DISTINCT_SPEAKERS_REQUIRED/);
});
test("trains phone and tone heads and returns held-out metrics", () => {
  const result = trainCpuPhonemeModel(corpus(), { epochs: 3, hiddenSize: 8, seed: 13 });
  assert.equal(result.model.architecture, "AIVAULT_DH48_FRAME_MLP_V1");
  assert.equal(result.model.trainedEpochs, 3);
  assert.equal(result.modelTraining, true);
  assert.equal(result.deployment, false);
  assert.ok(result.metrics.test.phoneConfusionMatrix.length === 3);
  assert.ok(result.metrics.test.toneConfusionMatrix.length === 5);
  assert.equal(result.splitManifest.leakageChecked, true);
  const prediction = predictPhonemeFrame(corpus()[0].frames[0].features, result.model);
  assert.ok(["sil", "n", "i"].includes(prediction.phone));
  assert.ok(prediction.tone >= 1 && prediction.tone <= 5);
});
test("refuses mixed feature dimensions, phone inventories, and malformed labels", () => {
  const a = corpus(); a[1].featureSpec.dimension = 9;
  assert.throws(() => splitBySpeaker(a), /FEATURE_DIMENSION_MISMATCH/);
  const b = corpus(); b[1].phoneInventory = ["sil", "n"];
  assert.throws(() => splitBySpeaker(b), /PHONE_INVENTORY_MISMATCH/);
  const c = corpus(); c[0].frames[0].target.tone = 0;
  assert.throws(() => splitBySpeaker(c), /TONE_TARGET_INVALID/);
});
test("checkpoint contains SHA-256 integrity digest when Web Crypto is available", async () => {
  const result = trainCpuPhonemeModel(corpus(), { epochs: 1, hiddenSize: 8 });
  if (!globalThis.crypto?.subtle) return;
  const checkpoint = await createDh48Checkpoint(result);
  assert.match(checkpoint.checkpointSha256, /^[a-f0-9]{64}$/);
  assert.equal(checkpoint.integrity, "SHA256_OF_CANONICAL_PAYLOAD");
});

test("rejects identical source audio assigned to different speakers", () => {
  const data = corpus(); data[1].sourceAudioSha256 = data[0].sourceAudioSha256;
  assert.throws(() => splitBySpeaker(data), /SOURCE_AUDIO_CROSSES_SPEAKERS/);
});

test("normalizes case when checking duplicate source-audio hashes across speakers", () => {
  const data = corpus();
  data[1].sourceAudioSha256 = data[0].sourceAudioSha256.toUpperCase();
  assert.throws(() => splitBySpeaker(data), /SOURCE_AUDIO_CROSSES_SPEAKERS/);
});
test("rejects duplicate phone inventory labels and non-finite features", () => {
  const a = corpus(); a[0].phoneInventory = ["sil", "sil", "i"];
  assert.throws(() => splitBySpeaker(a), /PHONE_INVENTORY_REQUIRED/);
  const b = corpus(); b[0].frames[0].features[0] = Number.NaN;
  assert.throws(() => splitBySpeaker(b), /FEATURE_VECTOR_INVALID/);
});
test("same seed and corpus produce identical model parameters", () => {
  const data = corpus();
  const a = trainCpuPhonemeModel(data, { epochs: 2, hiddenSize: 8, seed: 77 });
  const b = trainCpuPhonemeModel(data, { epochs: 2, hiddenSize: 8, seed: 77 });
  assert.deepEqual(a.model, b.model);
  assert.deepEqual(a.metrics, b.metrics);
});

test("checkpoint verifier detects payload tampering", async () => {
  const result = trainCpuPhonemeModel(corpus(), { epochs: 1, hiddenSize: 8 });
  if (!globalThis.crypto?.subtle) return;
  const checkpoint = await createDh48Checkpoint(result);
  const verified = await verifyDh48Checkpoint(checkpoint);
  assert.equal(verified.valid, true);
  const tampered = structuredClone(checkpoint);
  tampered.model.trainedEpochs += 1;
  assert.equal((await verifyDh48Checkpoint(tampered)).valid, false);
});
test("rejects phone text that disagrees with its numeric target", () => {
  const data = corpus(); data[0].frames[0].target.phone = "wrong-label";
  assert.throws(() => splitBySpeaker(data), /PHONE_LABEL_ID_MISMATCH/);
});
