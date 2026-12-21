import test from "node:test";
import assert from "node:assert/strict";
import { buildTemporalContextSamples, trainTemporalContextModel, predictTemporalSequence } from "./dh49-temporal-context-model.mjs";

function corpus(count = 6) {
  return Array.from({ length: count }, (_, i) => ({
    schemaVersion: "1.0.0", modelTraining: false, audioUploaded: false,
    rightsGate: "PASSED_DECLARATIONS_ONLY", annotationGate: "APPROVED_HUMAN_ANNOTATION",
    sampleId: "dh49-sample-" + i, speakerId: "anon-speaker-" + i,
    sourceAudioSha256: i.toString(16).padStart(1, "0") + "b".repeat(63),
    featureSpec: { type: "LOG_MEL", dimension: 8, melBins: 8 },
    phoneInventory: ["sil", "n", "i"],
    frames: Array.from({ length: 6 }, (_, j) => ({
      timeMs: j * 10,
      features: Array.from({ length: 8 }, (_, k) => (i + 1) * 0.01 + j * 0.1 + k * 0.001),
      target: { phoneId: (i + j) % 3, phone: ["sil", "n", "i"][(i + j) % 3], tone: (i + j) % 5 + 1 }
    }))
  }));
}

test("builds centered windows with edge replication and keeps frame targets", () => {
  const input = corpus(3);
  const output = buildTemporalContextSamples(input, { contextFrames: 3 });
  assert.equal(output[0].featureSpec.dimension, 24);
  assert.equal(output[0].frames[0].features.length, 24);
  assert.deepEqual(output[0].frames[0].features.slice(0, 8), input[0].frames[0].features);
  assert.deepEqual(output[0].frames[0].features.slice(8, 16), input[0].frames[0].features);
  assert.deepEqual(output[0].frames[0].features.slice(16, 24), input[0].frames[1].features);
  assert.deepEqual(output[0].frames[2].target, input[0].frames[2].target);
});

test("rejects even or out-of-range context windows", () => {
  assert.throws(() => buildTemporalContextSamples(corpus(3), { contextFrames: 4 }), /CONTEXT_WINDOW_MUST_BE_ODD_3_TO_9/);
  assert.throws(() => buildTemporalContextSamples(corpus(3), { contextFrames: 11 }), /CONTEXT_WINDOW_MUST_BE_ODD_3_TO_9/);
});

test("rejects non-monotonic frame timestamps", () => {
  const input = corpus(3);
  input[0].frames[2].timeMs = 5;
  assert.throws(() => buildTemporalContextSamples(input), /FRAME_TIMESTAMPS_NOT_STRICTLY_INCREASING/);
});

test("trains a temporal context model and predicts one output per frame", () => {
  const input = corpus(6);
  const result = trainTemporalContextModel(input, { contextFrames: 5, epochs: 2, hiddenSize: 8, seed: 49 });
  assert.equal(result.architecture, "AIVAULT_DH49_CONTEXT_WINDOW_MLP_V1");
  assert.equal(result.contextFrames, 5);
  assert.equal(result.baseModel.inputDim, 40);
  assert.equal(result.deployment, false);
  const predictions = predictTemporalSequence(input[0].frames.map(frame => frame.features), result);
  assert.equal(predictions.length, input[0].frames.length);
  assert.ok(predictions.every(p => ["sil", "n", "i"].includes(p.phone) && p.tone >= 1 && p.tone <= 5));
});

test("refuses malformed input feature vectors at inference", () => {
  const result = trainTemporalContextModel(corpus(6), { epochs: 1, hiddenSize: 8 });
  assert.throws(() => predictTemporalSequence([[1, 2]], result), /FEATURE_VECTOR_INVALID/);
});
