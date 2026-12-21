/**
 * DH-46 — AIVAULT native CPU bidirectional-GRU temporal phone inference runtime.
 *
 * Inference-only contract. It consumes DH-45-compatible acoustic feature frames
 * and caller-supplied trained weights. It does not train weights or claim a
 * production Mandarin/singing model exists.
 */
export const DH46_MODEL_SCHEMA = "aivault.dh46.native-bidirectional-gru.v1";
const MAX_FRAMES = 20_000;
const MAX_FEATURES = 256;
const MAX_HIDDEN = 256;
const MAX_LABELS = 512;

function finiteArray(value, length, name) {
  if ((!Array.isArray(value) && !ArrayBuffer.isView(value)) || value.length !== length) {
    throw new TypeError(name + "_SHAPE_INVALID");
  }
  for (let i = 0; i < value.length; i++) {
    if (!Number.isFinite(value[i])) throw new TypeError(name + "_NON_FINITE");
  }
}
function sigmoid(value) {
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const e = Math.exp(value);
  return e / (1 + e);
}
function softmax(logits) {
  const max = Math.max(...logits);
  const exp = logits.map(value => Math.exp(value - max));
  const sum = exp.reduce((a, b) => a + b, 0);
  return exp.map(value => value / sum);
}
function validateDirection(direction, inputSize, hiddenSize, name) {
  const gates = hiddenSize * 3;
  finiteArray(direction.inputKernel, gates * inputSize, name + "_INPUT_KERNEL");
  finiteArray(direction.recurrentKernel, gates * hiddenSize, name + "_RECURRENT_KERNEL");
  finiteArray(direction.inputBias, gates, name + "_INPUT_BIAS");
  finiteArray(direction.recurrentBias, gates, name + "_RECURRENT_BIAS");
}
function validateModel(model) {
  if (!model || model.schema !== DH46_MODEL_SCHEMA) throw new TypeError("DH46_MODEL_REQUIRED");
  const inputSize = model.inputSize;
  const hiddenSize = model.hiddenSize;
  if (!Number.isInteger(inputSize) || inputSize < 1 || inputSize > MAX_FEATURES) {
    throw new RangeError("DH46_INPUT_SIZE_INVALID");
  }
  if (!Number.isInteger(hiddenSize) || hiddenSize < 1 || hiddenSize > MAX_HIDDEN) {
    throw new RangeError("DH46_HIDDEN_SIZE_INVALID");
  }
  if (!Array.isArray(model.labels) || model.labels.length < 2 || model.labels.length > MAX_LABELS ||
      model.labels.some(label => typeof label !== "string" || !label.trim()) ||
      new Set(model.labels).size !== model.labels.length) {
    throw new TypeError("DH46_LABELS_INVALID");
  }
  if (!model.normalization || typeof model.normalization !== "object") {
    throw new TypeError("DH46_NORMALIZATION_REQUIRED");
  }
  finiteArray(model.normalization.mean, inputSize, "DH46_NORMALIZATION_MEAN");
  finiteArray(model.normalization.scale, inputSize, "DH46_NORMALIZATION_SCALE");
  if (model.normalization.scale.some(value => value <= 0)) throw new RangeError("DH46_NORMALIZATION_SCALE_INVALID");
  if (!model.forward || !model.backward) throw new TypeError("DH46_BIDIRECTIONAL_WEIGHTS_REQUIRED");
  validateDirection(model.forward, inputSize, hiddenSize, "DH46_FORWARD");
  validateDirection(model.backward, inputSize, hiddenSize, "DH46_BACKWARD");
  const outputSize = model.labels.length;
  finiteArray(model.outputKernel, outputSize * hiddenSize * 2, "DH46_OUTPUT_KERNEL");
  finiteArray(model.outputBias, outputSize, "DH46_OUTPUT_BIAS");
  return { inputSize, hiddenSize, outputSize };
}
function affineRow(matrix, row, width, vector, bias) {
  let sum = bias[row];
  const offset = row * width;
  for (let i = 0; i < width; i++) sum += matrix[offset + i] * vector[i];
  return sum;
}
function runDirection(direction, frames, model, reverse) {
  const { inputSize, hiddenSize } = model;
  const states = new Array(frames.length);
  let hidden = new Float64Array(hiddenSize);
  for (let step = 0; step < frames.length; step++) {
    const index = reverse ? frames.length - 1 - step : step;
    const frame = frames[index];
    const x = new Float64Array(inputSize);
    for (let i = 0; i < inputSize; i++) {
      x[i] = (frame[i] - model.normalization.mean[i]) / model.normalization.scale[i];
    }
    const inputGates = new Float64Array(hiddenSize * 3);
    const recurrentGates = new Float64Array(hiddenSize * 3);
    for (let gate = 0; gate < hiddenSize * 3; gate++) {
      inputGates[gate] = affineRow(direction.inputKernel, gate, inputSize, x, direction.inputBias);
      recurrentGates[gate] = affineRow(direction.recurrentKernel, gate, hiddenSize, hidden, direction.recurrentBias);
    }
    const next = new Float64Array(hiddenSize);
    for (let h = 0; h < hiddenSize; h++) {
      const z = sigmoid(inputGates[h] + recurrentGates[h]);
      const r = sigmoid(inputGates[hiddenSize + h] + recurrentGates[hiddenSize + h]);
      const candidate = Math.tanh(inputGates[2 * hiddenSize + h] +
        r * recurrentGates[2 * hiddenSize + h]);
      next[h] = z * hidden[h] + (1 - z) * candidate;
    }
    hidden = next;
    states[index] = hidden;
  }
  return states;
}

/**
 * Run a trained bidirectional-GRU sequence model on acoustic feature frames.
 * Each frame must contain exactly model.inputSize finite values.
 * The model weights are caller-supplied; this function does not train them.
 */
export function inferDH46Sequence(model, featureFrames, options = {}) {
  const shape = validateModel(model);
  if (!Array.isArray(featureFrames) || featureFrames.length < 1 || featureFrames.length > MAX_FRAMES) {
    throw new RangeError("DH46_FRAME_SEQUENCE_LENGTH_INVALID");
  }
  for (let i = 0; i < featureFrames.length; i++) {
    finiteArray(featureFrames[i], shape.inputSize, "DH46_FRAME_" + i);
  }
  const threshold = options.abstainThreshold ?? 0.55;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new RangeError("DH46_ABSTAIN_THRESHOLD_INVALID");
  }
  if (options.timestampsMs !== undefined) {
    if (!Array.isArray(options.timestampsMs) || options.timestampsMs.length !== featureFrames.length) {
      throw new RangeError("DH46_TIMESTAMP_COUNT_MISMATCH");
    }
    for (let i = 0; i < options.timestampsMs.length; i++) {
      if (!Number.isFinite(options.timestampsMs[i]) || options.timestampsMs[i] < 0 ||
          (i > 0 && options.timestampsMs[i] <= options.timestampsMs[i - 1])) {
        throw new RangeError("DH46_TIMESTAMPS_NOT_STRICTLY_INCREASING");
      }
    }
  }
  const forward = runDirection(model.forward, featureFrames, model, false);
  const backward = runDirection(model.backward, featureFrames, model, true);
  const frames = featureFrames.map((_, index) => {
    const joined = new Float64Array(shape.hiddenSize * 2);
    joined.set(forward[index], 0);
    joined.set(backward[index], shape.hiddenSize);
    const logits = model.labels.map((_, labelIndex) =>
      affineRow(model.outputKernel, labelIndex, joined.length, joined, model.outputBias)
    );
    if (logits.some(value => !Number.isFinite(value))) throw new RangeError("DH46_LOGIT_NUMERICAL_OVERFLOW");
    const probabilities = softmax(logits);
    let best = 0;
    for (let i = 1; i < probabilities.length; i++) {
      if (probabilities[i] > probabilities[best]) best = i;
    }
    const confidence = probabilities[best];
    const abstained = confidence < threshold;
    const timestampMs = Array.isArray(options.timestampsMs) ? options.timestampsMs[index] : null;
    if (timestampMs !== null && !Number.isFinite(timestampMs)) throw new TypeError("DH46_TIMESTAMP_INVALID");
    return {
      index, timestampMs,
      phone: abstained ? null : model.labels[best],
      candidate: model.labels[best],
      confidence: Number(confidence.toFixed(6)),
      status: abstained ? "unresolved" : "predicted"
    };
  });
  return {
    schema: "aivault.dh46.sequence-inference.v1",
    engine: "AIVAULT_DH46_NATIVE_CPU_BIDIRECTIONAL_GRU",
    modelVersion: String(model.version ?? "unversioned"),
    architecture: "bidirectional-gru-frame-classifier-v1",
    frameCount: frames.length,
    frames,
    modelWeightsSource: model.weightsSource ?? "caller-supplied",
    trainedWeightsVerified: model.trainedWeightsVerified === true,
    inferenceOnly: true,
    uploaded: false,
    warnings: [
      "DH-46 is an inference runtime; no trained production weights are bundled.",
      "Bidirectional inference uses future frames and is not zero-latency streaming.",
      "Output is frame-level phone classification, not transcript decoding or forced alignment.",
      "Mandarin tone, singing, vibrato, melisma, accompaniment robustness, and iPhone Safari require real-corpus testing."
    ]
  };
}
