import test from "node:test";
import assert from "node:assert/strict";
import { DH46_MODEL_SCHEMA, inferDH46Sequence } from "./dh46-bidirectional-gru-runtime.mjs";

function makeDirection(inputSize, hiddenSize) {
  return {
    inputKernel: new Array(3 * hiddenSize * inputSize).fill(0),
    recurrentKernel: new Array(3 * hiddenSize * hiddenSize).fill(0),
    inputBias: new Array(3 * hiddenSize).fill(0),
    recurrentBias: new Array(3 * hiddenSize).fill(0)
  };
}
function fixture() {
  const inputSize = 3, hiddenSize = 2, labels = ["a", "i"];
  return {
    schema: DH46_MODEL_SCHEMA, version: "fixture-1",
    inputSize, hiddenSize, labels,
    normalization: { mean: [0, 0, 0], scale: [1, 1, 1] },
    forward: makeDirection(inputSize, hiddenSize),
    backward: makeDirection(inputSize, hiddenSize),
    outputKernel: new Array(labels.length * hiddenSize * 2).fill(0),
    outputBias: [2, 0],
    weightsSource: "SYNTHETIC_TEST_FIXTURE",
    trainedWeightsVerified: false
  };
}
test("runs deterministic bidirectional sequence inference on CPU", () => {
  const model = fixture();
  const frames = [[0.1, 0.2, 0.3], [0.2, 0.3, 0.4], [0.3, 0.4, 0.5]];
  const result = inferDH46Sequence(model, frames, { timestampsMs: [0, 10, 20] });
  assert.equal(result.engine, "AIVAULT_DH46_NATIVE_CPU_BIDIRECTIONAL_GRU");
  assert.equal(result.frameCount, 3);
  assert.deepEqual(result.frames.map(frame => frame.phone), ["a", "a", "a"]);
  assert.equal(result.frames[2].timestampMs, 20);
  assert.equal(result.inferenceOnly, true);
  assert.equal(result.uploaded, false);
});
test("abstains when the confidence threshold is deliberately high", () => {
  const result = inferDH46Sequence(fixture(), [[0, 0, 0]], { abstainThreshold: 1 });
  assert.equal(result.frames[0].phone, null);
  assert.equal(result.frames[0].status, "unresolved");
});
test("rejects an invalid input feature dimension", () => {
  assert.throws(() => inferDH46Sequence(fixture(), [[1, 2]]), /FRAME_0_SHAPE_INVALID/);
});
test("rejects non-finite input features", () => {
  assert.throws(() => inferDH46Sequence(fixture(), [[1, NaN, 2]]), /NON_FINITE/);
});
test("rejects incomplete or malformed GRU tensor shapes", () => {
  const model = fixture();
  model.backward.inputKernel.pop();
  assert.throws(() => inferDH46Sequence(model, [[1, 2, 3]]), /BACKWARD_INPUT_KERNEL_SHAPE_INVALID/);
});
test("rejects duplicate labels and invalid normalization", () => {
  const duplicate = fixture();
  duplicate.labels = ["a", "a"];
  assert.throws(() => inferDH46Sequence(duplicate, [[1, 2, 3]]), /LABELS_INVALID/);
  const badScale = fixture();
  badScale.normalization.scale[0] = 0;
  assert.throws(() => inferDH46Sequence(badScale, [[1, 2, 3]]), /SCALE_INVALID/);
});
test("refuses empty and oversized sequences", () => {
  assert.throws(() => inferDH46Sequence(fixture(), []), /SEQUENCE_LENGTH_INVALID/);
  assert.throws(() => inferDH46Sequence(fixture(), new Array(20001).fill([0, 0, 0])), /SEQUENCE_LENGTH_INVALID/);
});
test("reports that synthetic fixture weights are not verified training weights", () => {
  const result = inferDH46Sequence(fixture(), [[0, 0, 0]]);
  assert.equal(result.trainedWeightsVerified, false);
  assert.equal(result.modelWeightsSource, "SYNTHETIC_TEST_FIXTURE");
});

test("rejects timestamp arrays that do not align with the frame count", () => {
  assert.throws(() => inferDH46Sequence(fixture(), [[0, 0, 0], [1, 1, 1]], {
    timestampsMs: [0]
  }), /TIMESTAMP_COUNT_MISMATCH/);
});
test("rejects non-finite logits caused by numeric overflow", () => {
  const model = fixture();
  model.forward.inputBias[4] = 1;
  model.forward.inputBias[5] = 1;
  model.backward.inputBias[4] = 1;
  model.backward.inputBias[5] = 1;
  model.outputKernel.fill(1.7e308);
  assert.throws(() => inferDH46Sequence(model, [[0, 0, 0]]), /LOGIT_NUMERICAL_OVERFLOW/);
});

test("rejects duplicate or descending inference timestamps", () => {
  assert.throws(() => inferDH46Sequence(fixture(), [[0,0,0],[1,1,1]], { timestampsMs:[10,10] }), /TIMESTAMPS_NOT_STRICTLY_INCREASING/);
  assert.throws(() => inferDH46Sequence(fixture(), [[0,0,0],[1,1,1]], { timestampsMs:[20,10] }), /TIMESTAMPS_NOT_STRICTLY_INCREASING/);
});
