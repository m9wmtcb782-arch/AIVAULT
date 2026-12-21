import test from "node:test";
import assert from "node:assert/strict";
import { DH46_MODEL_SCHEMA } from "./dh46-bidirectional-gru-runtime.mjs";
import { DH47_TRAINING_SCHEMA } from "./dh47-cpu-gru-trainer.mjs";
import { exportDH48Checkpoint, importDH48Checkpoint } from "./dh48-checkpoint-integrity.mjs";

function direction(inputSize, hiddenSize) {
  return {
    inputKernel: new Array(3 * hiddenSize * inputSize).fill(0),
    recurrentKernel: new Array(3 * hiddenSize * hiddenSize).fill(0),
    inputBias: new Array(3 * hiddenSize).fill(0),
    recurrentBias: new Array(3 * hiddenSize).fill(0)
  };
}
function modelFixture() {
  const inputSize = 46, hiddenSize = 2, labels = [JSON.stringify(["a", 1]), JSON.stringify(["i", 2])];
  return {
    schema: DH46_MODEL_SCHEMA, version: "dh47-fixture-1", inputSize, hiddenSize, labels,
    normalization: { mean: new Array(inputSize).fill(0), scale: new Array(inputSize).fill(1) },
    forward: direction(inputSize, hiddenSize), backward: direction(inputSize, hiddenSize),
    outputKernel: new Array(labels.length * hiddenSize * 2).fill(0), outputBias: [1, 0],
    weightsSource: "AIVAULT_DH47_CPU_TRAINER", trainedWeightsVerified: false,
    training: {
      schema: DH47_TRAINING_SCHEMA,
      trainingStatus: "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW",
      weightsPersisted: false,
      sourceSampleIds: ["sample-001"],
      sourceAudioSha256: ["a".repeat(64)],
      speakerIds: { train: ["speaker-a"], validation: ["speaker-b"], test: ["speaker-c"] }
    }
  };
}

test("exports and imports a DH-47 model with a verified SHA-256 checksum", async () => {
  const exported = await exportDH48Checkpoint(modelFixture());
  assert.equal(exported.integrity, "SHA256_CHECKSUMMED_NOT_SIGNED");
  assert.equal(exported.persisted, false);
  const imported = await importDH48Checkpoint(exported.checkpoint);
  assert.equal(imported.integrity.checksumVerified, true);
  assert.equal(imported.integrity.signatureVerified, false);
  assert.equal(imported.integrity.weightsVerified, false);
  assert.deepEqual(imported.model.labels, modelFixture().labels);
  assert.equal(imported.sha256, exported.sha256);
});

test("rejects any payload mutation after export", async () => {
  const exported = await exportDH48Checkpoint(modelFixture());
  const envelope = JSON.parse(exported.checkpoint);
  envelope.payload.model.outputBias[0] = 123;
  await assert.rejects(() => importDH48Checkpoint(JSON.stringify(envelope)), /DIGEST_MISMATCH/);
});

test("rejects models without DH-47 training provenance", async () => {
  const model = modelFixture();
  delete model.training;
  await assert.rejects(() => exportDH48Checkpoint(model), /DH47_TRAINING_PROVENANCE_REQUIRED/);
});

test("rejects malformed DH-46 tensor shapes before export", async () => {
  const model = modelFixture();
  model.forward.inputKernel.pop();
  await assert.rejects(() => exportDH48Checkpoint(model), /FORWARD_INPUT_KERNEL_SHAPE_INVALID/);
});

test("rejects oversized checkpoints before parsing", async () => {
  await assert.rejects(() => importDH48Checkpoint("x".repeat(2048), { maxBytes: 1024 }), /CHECKPOINT_SIZE_LIMIT_EXCEEDED/);
});

test("rejects malformed checkpoint envelopes", async () => {
  await assert.rejects(() => importDH48Checkpoint(JSON.stringify({ schema: "wrong" })), /ENVELOPE_INVALID/);
});
