/**
 * DH-47 — AIVAULT-native CPU bidirectional-GRU trainer.
 *
 * Consumes reviewed, consented DH-39 manifest annotations and precomputed
 * DH-45-compatible acoustic feature frames. No network, CUDA, paid API,
 * audio upload, or persistence. Produces in-memory DH-46-compatible weights.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";
import { DH46_MODEL_SCHEMA, inferDH46Sequence } from "./dh46-bidirectional-gru-runtime.mjs";

export const DH47_TRAINING_SCHEMA = "aivault.dh47.cpu-gru-training.v1";
const FEATURE_SIZE = 46;
const MAX_HIDDEN = 64;
const MAX_EPOCHS = 100;
const MAX_TOTAL_FRAMES = 100_000;
const MAX_SEQUENCE_FRAMES = 10_000;
const MAX_CLASSES = 256;
const MAX_TRAINING_OPS = 1_000_000_000;

function finiteVector(value, size, code) {
  if ((!Array.isArray(value) && !ArrayBuffer.isView(value)) || value.length !== size) {
    throw new TypeError(code + "_SHAPE_INVALID");
  }
  for (let i = 0; i < value.length; i++) if (!Number.isFinite(value[i])) throw new TypeError(code + "_NON_FINITE");
}
function sigmoid(x) {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x); return e / (1 + e);
}
function softmax(logits) {
  const max = Math.max(...logits);
  const exps = logits.map(value => Math.exp(value - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(sum) || sum <= 0) throw new RangeError("DH47_SOFTMAX_NUMERICAL_FAILURE");
  return exps.map(value => value / sum);
}
function zeros(length) { return new Array(length).fill(0); }
function directionWeights(inputSize, hiddenSize) {
  const gates = hiddenSize * 3;
  return {
    inputKernel: zeros(gates * inputSize),
    recurrentKernel: zeros(gates * hiddenSize),
    inputBias: zeros(gates),
    recurrentBias: zeros(gates)
  };
}
function directionGradients(direction) {
  return {
    inputKernel: zeros(direction.inputKernel.length),
    recurrentKernel: zeros(direction.recurrentKernel.length),
    inputBias: zeros(direction.inputBias.length),
    recurrentBias: zeros(direction.recurrentBias.length)
  };
}
function seededRandom(seed) {
  let state = (seed >>> 0) || 0x6d2b79f5;
  return () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}
function initializeDirection(direction, inputSize, hiddenSize, random) {
  for (let row = 0; row < hiddenSize * 3; row++) {
    const inputLimit = Math.sqrt(6 / (inputSize + hiddenSize));
    const recurrentLimit = Math.sqrt(3 / hiddenSize);
    for (let col = 0; col < inputSize; col++) {
      direction.inputKernel[row * inputSize + col] = (random() * 2 - 1) * inputLimit;
    }
    for (let col = 0; col < hiddenSize; col++) {
      direction.recurrentKernel[row * hiddenSize + col] = (random() * 2 - 1) * recurrentLimit;
    }
  }
}
function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
function encodeTarget(phone, tone) { return JSON.stringify([phone, tone]); }
function decodeTarget(value) {
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed) && parsed.length === 2) return { phone: parsed[0], tone: parsed[1] };
  } catch {}
  return { phone: value, tone: null };
}
function buildApprovedSequences(manifest, sequencesBySampleId) {
  const valid = validateCorpusManifest(manifest);
  if (!valid.ok) {
    const error = new Error("DH-39 corpus validation failed; DH-47 training refused");
    error.validation = valid; throw error;
  }
  if (!sequencesBySampleId || typeof sequencesBySampleId !== "object") {
    throw new TypeError("DH47_SEQUENCE_MAP_REQUIRED");
  }
  const accepted = [], rejected = [];
  const sourceHashOwners = new Map();
  let totalFrames = 0;
  for (const sample of manifest.samples) {
    const sequence = sequencesBySampleId[sample.sampleId];
    if (!sequence) { rejected.push({ sampleId: sample.sampleId, reason: "FEATURE_SEQUENCE_MISSING" }); continue; }
    if (sample.annotation.status !== "approved") {
      rejected.push({ sampleId: sample.sampleId, reason: "ANNOTATION_NOT_APPROVED" }); continue;
    }
    if (sample.rights.consentConfirmed !== true ||
        !/(^|[^a-z])training([^a-z]|$)/i.test(String(sample.rights.usageScope))) {
      rejected.push({ sampleId: sample.sampleId, reason: "TRAINING_CONSENT_OR_SCOPE_MISSING" }); continue;
    }
    if (String(sequence.sourceAudioSha256 ?? "").toLowerCase() !== String(sample.audio.sha256).toLowerCase()) {
      throw new Error("DH47_SOURCE_AUDIO_HASH_ATTESTATION_MISMATCH:" + sample.sampleId);
    }
    const normalizedHash = String(sample.audio.sha256).toLowerCase();
    const priorSpeaker = sourceHashOwners.get(normalizedHash);
    if (priorSpeaker !== undefined && priorSpeaker !== sample.recording.speakerId) {
      throw new Error("DH47_DUPLICATE_AUDIO_HASH_ACROSS_SPEAKERS:" + sample.sampleId);
    }
    sourceHashOwners.set(normalizedHash, sample.recording.speakerId);
    if (!Array.isArray(sequence.frames) || sequence.frames.length < 2 ||
        sequence.frames.length > MAX_SEQUENCE_FRAMES) {
      throw new RangeError("DH47_SEQUENCE_FRAME_COUNT_INVALID:" + sample.sampleId);
    }
    let previousTime = -1;
    const frames = sequence.frames.map((frame, index) => {
      if (!frame || !Number.isFinite(frame.timestampMs) || frame.timestampMs < 0 ||
          frame.timestampMs >= sample.audio.durationMs || frame.timestampMs <= previousTime) {
        throw new RangeError("DH47_FRAME_TIMESTAMP_INVALID:" + sample.sampleId + ":" + index);
      }
      previousTime = frame.timestampMs;
      finiteVector(frame.features, FEATURE_SIZE, "DH47_FEATURE_FRAME_" + index);
      const unit = sample.annotation.units.find(item =>
        frame.timestampMs >= item.startMs && frame.timestampMs < item.endMs
      );
      if (!unit) throw new Error("DH47_FRAME_OUTSIDE_APPROVED_ANNOTATION:" + sample.sampleId + ":" + index);
      if (frame.phone !== unit.phone || frame.tone !== unit.tone) {
        throw new Error("DH47_FRAME_LABEL_DOES_NOT_MATCH_APPROVED_ANNOTATION:" + sample.sampleId + ":" + index);
      }
      return { features: Array.from(frame.features), target: encodeTarget(unit.phone, unit.tone) };
    });
    totalFrames += frames.length;
    if (totalFrames > MAX_TOTAL_FRAMES) throw new RangeError("DH47_TOTAL_FRAME_LIMIT_EXCEEDED");
    accepted.push({
      sampleId: sample.sampleId,
      speakerId: sample.recording.speakerId,
      sourceAudioSha256: sample.audio.sha256,
      frames
    });
  }
  if (accepted.length < 3) throw new Error("DH47_REQUIRES_THREE_OR_MORE_APPROVED_RECORDINGS");
  return { accepted, rejected, totalFrames };
}
function splitBySpeaker(sequences, seed) {
  const speakers = [...new Set(sequences.map(item => item.speakerId))]
    .sort((a, b) => hashText(seed + ":" + a) - hashText(seed + ":" + b) || a.localeCompare(b));
  if (speakers.length < 3) throw new Error("DH47_REQUIRES_THREE_OR_MORE_DISTINCT_SPEAKERS");
  const trainCount = Math.max(1, Math.floor(speakers.length * 0.6));
  const validationCount = Math.max(1, Math.floor(speakers.length * 0.2));
  const trainSpeakers = new Set(speakers.slice(0, trainCount));
  const validationSpeakers = new Set(speakers.slice(trainCount, trainCount + validationCount));
  const testSpeakers = new Set(speakers.slice(trainCount + validationCount));
  if (!testSpeakers.size) {
    const moved = [...validationSpeakers].pop();
    validationSpeakers.delete(moved); testSpeakers.add(moved);
  }
  const select = set => sequences.filter(item => set.has(item.speakerId));
  return {
    train: select(trainSpeakers), validation: select(validationSpeakers), test: select(testSpeakers),
    speakerIds: {
      train: [...trainSpeakers].sort(), validation: [...validationSpeakers].sort(), test: [...testSpeakers].sort()
    }
  };
}
function normalizeSequences(sequences, mean, scale) {
  return sequences.map(sequence => ({
    ...sequence,
    frames: sequence.frames.map(frame => ({
      ...frame, x: frame.features.map((value, i) => (value - mean[i]) / scale[i])
    }))
  }));
}
function fitNormalization(sequences) {
  const mean = zeros(FEATURE_SIZE), variance = zeros(FEATURE_SIZE);
  let count = 0;
  for (const sequence of sequences) for (const frame of sequence.frames) {
    count++;
    for (let i = 0; i < FEATURE_SIZE; i++) mean[i] += frame.features[i];
  }
  for (let i = 0; i < FEATURE_SIZE; i++) mean[i] /= count;
  for (const sequence of sequences) for (const frame of sequence.frames) {
    for (let i = 0; i < FEATURE_SIZE; i++) variance[i] += (frame.features[i] - mean[i]) ** 2;
  }
  const scale = variance.map(value => Math.sqrt(value / count) || 1);
  return { mean, scale };
}
function forwardDirection(direction, frames, hiddenSize, reverse) {
  const states = new Array(frames.length), caches = new Array(frames.length);
  let hidden = zeros(hiddenSize);
  for (let step = 0; step < frames.length; step++) {
    const index = reverse ? frames.length - 1 - step : step;
    const x = frames[index].x, hPrev = hidden;
    const inputGates = zeros(hiddenSize * 3), recurrentGates = zeros(hiddenSize * 3);
    for (let row = 0; row < hiddenSize * 3; row++) {
      let input = direction.inputBias[row], recurrent = direction.recurrentBias[row];
      for (let i = 0; i < FEATURE_SIZE; i++) input += direction.inputKernel[row * FEATURE_SIZE + i] * x[i];
      for (let i = 0; i < hiddenSize; i++) recurrent += direction.recurrentKernel[row * hiddenSize + i] * hPrev[i];
      inputGates[row] = input; recurrentGates[row] = recurrent;
    }
    const z = zeros(hiddenSize), r = zeros(hiddenSize), n = zeros(hiddenSize);
    const anH = zeros(hiddenSize), next = zeros(hiddenSize);
    for (let h = 0; h < hiddenSize; h++) {
      z[h] = sigmoid(inputGates[h] + recurrentGates[h]);
      r[h] = sigmoid(inputGates[hiddenSize + h] + recurrentGates[hiddenSize + h]);
      anH[h] = recurrentGates[2 * hiddenSize + h];
      n[h] = Math.tanh(inputGates[2 * hiddenSize + h] + r[h] * anH[h]);
      next[h] = z[h] * hPrev[h] + (1 - z[h]) * n[h];
    }
    hidden = next;
    states[index] = next;
    caches[index] = { x, hPrev, z, r, n, anH };
  }
  return { states, caches };
}
function createGradients(model) {
  return {
    forward: directionGradients(model.forward),
    backward: directionGradients(model.backward),
    outputKernel: zeros(model.outputKernel.length),
    outputBias: zeros(model.outputBias.length)
  };
}
function addDirectionGradients(direction, cache, dHidden, grad, hiddenSize) {
  const { x, hPrev, z, r, n, anH } = cache;
  const daZ = zeros(hiddenSize), daR = zeros(hiddenSize), daNX = zeros(hiddenSize), daNH = zeros(hiddenSize);
  const dPrev = zeros(hiddenSize);
  for (let h = 0; h < hiddenSize; h++) {
    const dh = dHidden[h];
    const dn = dh * (1 - z[h]);
    const dz = dh * (hPrev[h] - n[h]);
    const daN = dn * (1 - n[h] * n[h]);
    daNX[h] = daN;
    daNH[h] = daN * r[h];
    const dr = daN * anH[h];
    daR[h] = dr * r[h] * (1 - r[h]);
    daZ[h] = dz * z[h] * (1 - z[h]);
    dPrev[h] = dh * z[h];
  }
  const gateGrad = [daZ, daR, daNX];
  for (let gate = 0; gate < 3; gate++) {
    const values = gate === 2 ? daNH : gateGrad[gate];
    for (let h = 0; h < hiddenSize; h++) {
      const row = gate * hiddenSize + h, delta = values[h];
      grad.inputBias[row] += gateGrad[gate][h];
      grad.recurrentBias[row] += delta;
      for (let i = 0; i < FEATURE_SIZE; i++) {
        grad.inputKernel[row * FEATURE_SIZE + i] += gateGrad[gate][h] * x[i];
      }
      for (let i = 0; i < hiddenSize; i++) {
        grad.recurrentKernel[row * hiddenSize + i] += delta * hPrev[i];
        dPrev[i] += direction.recurrentKernel[row * hiddenSize + i] * delta;
      }
    }
  }
  return dPrev;
}
function sequenceLossAndGrad(model, sequence, classIndex, gradients, hiddenSize) {
  const forward = forwardDirection(model.forward, sequence.frames, hiddenSize, false);
  const backward = forwardDirection(model.backward, sequence.frames, hiddenSize, true);
  const dForward = sequence.frames.map(() => zeros(hiddenSize));
  const dBackward = sequence.frames.map(() => zeros(hiddenSize));
  let loss = 0;
  for (let t = 0; t < sequence.frames.length; t++) {
    const gold = classIndex.get(sequence.frames[t].target);
    const joined = [...forward.states[t], ...backward.states[t]];
    const logits = model.labels.map((_, c) => {
      let value = model.outputBias[c], offset = c * hiddenSize * 2;
      for (let i = 0; i < joined.length; i++) value += model.outputKernel[offset + i] * joined[i];
      return value;
    });
    const probabilities = softmax(logits);
    loss -= Math.log(Math.max(probabilities[gold], 1e-12));
    const dLogits = probabilities.slice(); dLogits[gold] -= 1;
    const dJoined = zeros(hiddenSize * 2);
    for (let c = 0; c < model.labels.length; c++) {
      gradients.outputBias[c] += dLogits[c];
      const offset = c * hiddenSize * 2;
      for (let i = 0; i < joined.length; i++) {
        gradients.outputKernel[offset + i] += dLogits[c] * joined[i];
        dJoined[i] += model.outputKernel[offset + i] * dLogits[c];
      }
    }
    dForward[t] = dJoined.slice(0, hiddenSize);
    dBackward[t] = dJoined.slice(hiddenSize);
  }
  let carry = zeros(hiddenSize);
  for (let t = sequence.frames.length - 1; t >= 0; t--) {
    const dh = dForward[t].map((value, i) => value + carry[i]);
    carry = addDirectionGradients(model.forward, forward.caches[t], dh, gradients.forward, hiddenSize);
  }
  carry = zeros(hiddenSize);
  for (let t = 0; t < sequence.frames.length; t++) {
    const dh = dBackward[t].map((value, i) => value + carry[i]);
    carry = addDirectionGradients(model.backward, backward.caches[t], dh, gradients.backward, hiddenSize);
  }
  const inverseFrames = 1 / sequence.frames.length;
  for (const array of [
    gradients.forward.inputKernel, gradients.forward.recurrentKernel,
    gradients.forward.inputBias, gradients.forward.recurrentBias,
    gradients.backward.inputKernel, gradients.backward.recurrentKernel,
    gradients.backward.inputBias, gradients.backward.recurrentBias,
    gradients.outputKernel, gradients.outputBias
  ]) {
    for (let i = 0; i < array.length; i++) array[i] *= inverseFrames;
  }
  return loss * inverseFrames;
}
function applyGradients(model, gradients, learningRate, l2, clipNorm) {
  const arrays = [
    gradients.forward.inputKernel, gradients.forward.recurrentKernel,
    gradients.forward.inputBias, gradients.forward.recurrentBias,
    gradients.backward.inputKernel, gradients.backward.recurrentKernel,
    gradients.backward.inputBias, gradients.backward.recurrentBias,
    gradients.outputKernel, gradients.outputBias
  ];
  let normSquared = 0;
  for (const array of arrays) for (const value of array) normSquared += value * value;
  const norm = Math.sqrt(normSquared);
  const clip = norm > clipNorm ? clipNorm / norm : 1;
  const pairs = [
    [model.forward.inputKernel, gradients.forward.inputKernel, true],
    [model.forward.recurrentKernel, gradients.forward.recurrentKernel, true],
    [model.forward.inputBias, gradients.forward.inputBias, false],
    [model.forward.recurrentBias, gradients.forward.recurrentBias, false],
    [model.backward.inputKernel, gradients.backward.inputKernel, true],
    [model.backward.recurrentKernel, gradients.backward.recurrentKernel, true],
    [model.backward.inputBias, gradients.backward.inputBias, false],
    [model.backward.recurrentBias, gradients.backward.recurrentBias, false],
    [model.outputKernel, gradients.outputKernel, true],
    [model.outputBias, gradients.outputBias, false]
  ];
  for (const [weights, grad, regularize] of pairs) {
    for (let i = 0; i < weights.length; i++) {
      weights[i] -= learningRate * (grad[i] * clip + (regularize ? l2 * weights[i] : 0));
      if (!Number.isFinite(weights[i])) throw new RangeError("DH47_WEIGHT_NUMERICAL_OVERFLOW");
    }
  }
  return norm;
}
function evaluate(model, sequences, hiddenSize) {
  let correct = 0, total = 0, loss = 0, unseen = 0;
  const labels = model.labels;
  const confusion = Object.fromEntries(labels.map(label => [label, Object.fromEntries(labels.map(other => [other, 0]))]));
  for (const sequence of sequences) {
    const f = forwardDirection(model.forward, sequence.frames, hiddenSize, false).states;
    const b = forwardDirection(model.backward, sequence.frames, hiddenSize, true).states;
    for (let t = 0; t < sequence.frames.length; t++) {
      const joined = [...f[t], ...b[t]];
      const logits = labels.map((_, c) => {
        let value = model.outputBias[c], offset = c * hiddenSize * 2;
        for (let i = 0; i < joined.length; i++) value += model.outputKernel[offset + i] * joined[i];
        return value;
      });
      const probs = softmax(logits);
      const gold = sequence.frames[t].target, goldIndex = labels.indexOf(gold);
      let best = 0; for (let c = 1; c < probs.length; c++) if (probs[c] > probs[best]) best = c;
      total++;
      if (goldIndex < 0) unseen++;
      else {
        loss -= Math.log(Math.max(probs[goldIndex], 1e-12));
        if (labels[best] === gold) correct++;
        confusion[gold][labels[best]]++;
      }
    }
  }
  const perClass = labels.map(label => {
    const tp = confusion[label][label];
    const fp = labels.reduce((sum, actual) => sum + (actual === label ? 0 : confusion[actual][label]), 0);
    const fn = labels.reduce((sum, predicted) => sum + (predicted === label ? 0 : confusion[label][predicted]), 0);
    const precision = tp + fp ? tp / (tp + fp) : 0, recall = tp + fn ? tp / (tp + fn) : 0;
    const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
    return { label: decodeTarget(label), precision: Number(precision.toFixed(4)), recall: Number(recall.toFixed(4)), f1: Number(f1.toFixed(4)) };
  });
  return {
    frames: total, knownLabelFrames: total - unseen, unseenLabelFrames: unseen,
    frameAccuracy: total ? Number((correct / total).toFixed(4)) : 0,
    knownLabelAccuracy: total - unseen ? Number((correct / (total - unseen)).toFixed(4)) : null,
    meanCrossEntropy: total - unseen ? Number((loss / (total - unseen)).toFixed(6)) : null,
    macroF1: perClass.length ? Number((perClass.reduce((sum, item) => sum + item.f1, 0) / perClass.length).toFixed(4)) : 0,
    perClass, confusion
  };
}

/**
 * Train from DH-39-approved annotation labels and caller-provided DH-45 feature frames.
 * sequencesBySampleId[id] = { sourceAudioSha256, frames:[{timestampMs,features,phone,tone}] }.
 * Requires >=3 speakers; no speaker can occur in more than one split.
 */
export function trainDH47FromManifest(manifest, sequencesBySampleId, options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) throw new TypeError("DH47_OPTIONS_INVALID");
  const prepared = buildApprovedSequences(manifest, sequencesBySampleId);
  const seed = options.seed ?? 4701;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError("DH47_SEED_INVALID");
  const split = splitBySpeaker(prepared.accepted, seed);
  if (!split.train.length || !split.validation.length || !split.test.length) {
    throw new Error("DH47_TRAIN_VALIDATION_TEST_SPLITS_REQUIRED");
  }
  const labels = [...new Set(split.train.flatMap(sequence => sequence.frames.map(frame => frame.target)))].sort();
  if (labels.length < 2) throw new Error("DH47_REQUIRES_TWO_OR_MORE_TRAINING_PHONE_TONE_CLASSES");
  if (labels.length > MAX_CLASSES) throw new RangeError("DH47_CLASS_LIMIT_EXCEEDED");
  const hiddenSize = options.hiddenSize ?? 16;
  const epochs = options.epochs ?? 20;
  const learningRate = options.learningRate ?? 0.01;
  const l2 = options.l2 ?? 0.0001;
  const clipNorm = options.clipNorm ?? 5;
  if (!Number.isInteger(hiddenSize) || hiddenSize < 2 || hiddenSize > MAX_HIDDEN) throw new RangeError("DH47_HIDDEN_SIZE_INVALID");
  if (!Number.isInteger(epochs) || epochs < 1 || epochs > MAX_EPOCHS) throw new RangeError("DH47_EPOCHS_INVALID");
  if (!Number.isFinite(learningRate) || learningRate <= 0 || learningRate > 0.1) throw new RangeError("DH47_LEARNING_RATE_INVALID");
  if (!Number.isFinite(l2) || l2 < 0 || l2 > 1) throw new RangeError("DH47_L2_INVALID");
  if (!Number.isFinite(clipNorm) || clipNorm <= 0 || clipNorm > 100) throw new RangeError("DH47_CLIP_NORM_INVALID");
  const trainFrameCount = split.train.reduce((sum, sequence) => sum + sequence.frames.length, 0);
  const estimatedTrainingOps = trainFrameCount * epochs * hiddenSize * (FEATURE_SIZE + hiddenSize) * 6;
  if (!Number.isSafeInteger(estimatedTrainingOps) || estimatedTrainingOps > MAX_TRAINING_OPS) {
    throw new RangeError("DH47_TRAINING_COMPUTE_BUDGET_EXCEEDED");
  }
  const normalization = fitNormalization(split.train);
  const train = normalizeSequences(split.train, normalization.mean, normalization.scale);
  const validation = normalizeSequences(split.validation, normalization.mean, normalization.scale);
  const test = normalizeSequences(split.test, normalization.mean, normalization.scale);
  const random = seededRandom(seed);
  const forward = directionWeights(FEATURE_SIZE, hiddenSize);
  const backward = directionWeights(FEATURE_SIZE, hiddenSize);
  initializeDirection(forward, FEATURE_SIZE, hiddenSize, random);
  initializeDirection(backward, FEATURE_SIZE, hiddenSize, random);
  const model = {
    schema: DH46_MODEL_SCHEMA, version: "0.1.0-dh47", inputSize: FEATURE_SIZE, hiddenSize,
    labels, normalization, forward, backward,
    outputKernel: zeros(labels.length * hiddenSize * 2),
    outputBias: zeros(labels.length),
    weightsSource: "AIVAULT_DH47_CPU_TRAINER",
    trainedWeightsVerified: false
  };
  const classIndex = new Map(labels.map((label, index) => [label, index]));
  const history = [];
  let bestValidationLoss = Infinity, bestSnapshot = null;
  for (let epoch = 0; epoch < epochs; epoch++) {
    let epochLoss = 0, gradientNorm = 0;
    for (const sequence of train) {
      const gradients = createGradients(model);
      epochLoss += sequenceLossAndGrad(model, sequence, classIndex, gradients, hiddenSize);
      gradientNorm += applyGradients(model, gradients, learningRate, l2, clipNorm);
    }
    const validationMetrics = evaluate(model, validation, hiddenSize);
    const trainLoss = epochLoss / train.length;
    history.push({
      epoch: epoch + 1,
      trainSequenceLoss: Number(trainLoss.toFixed(6)),
      validation: validationMetrics,
      meanGradientNorm: Number((gradientNorm / train.length).toFixed(4))
    });
    if (validationMetrics.meanCrossEntropy !== null && validationMetrics.meanCrossEntropy < bestValidationLoss) {
      bestValidationLoss = validationMetrics.meanCrossEntropy;
      bestSnapshot = structuredClone({
        forward, backward, outputKernel: model.outputKernel, outputBias: model.outputBias
      });
    }
  }
  if (bestSnapshot) {
    model.forward = bestSnapshot.forward; model.backward = bestSnapshot.backward;
    model.outputKernel = bestSnapshot.outputKernel; model.outputBias = bestSnapshot.outputBias;
  }
  const validationMetrics = evaluate(model, validation, hiddenSize);
  const testMetrics = evaluate(model, test, hiddenSize);
  model.training = {
    schema: DH47_TRAINING_SCHEMA, seed, hiddenSize, epochsRequested: epochs,
    epochsCompleted: history.length, learningRate, l2, clipNorm,
    sourceSampleIds: split.train.map(item => item.sampleId).sort(),
    sourceAudioSha256: split.train.map(item => item.sourceAudioSha256).sort(),
    estimatedTrainingOps,
    speakerIds: split.speakerIds,
    normalizationFitOn: "TRAINING_SPEAKERS_ONLY",
    weightsPersisted: false,
    trainingStatus: "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW"
  };
  return {
    model, history, validationMetrics, testMetrics,
    rejectedSamples: prepared.rejected,
    split: {
      trainSampleIds: split.train.map(item => item.sampleId).sort(),
      validationSampleIds: split.validation.map(item => item.sampleId).sort(),
      testSampleIds: split.test.map(item => item.sampleId).sort(),
      speakerIds: split.speakerIds
    },
    status: "CPU_TRAINED_IN_MEMORY_REQUIRES_REAL_CORPUS_EVALUATION",
    warnings: [
      "DH-47 is a small native JavaScript CPU bidirectional-GRU trainer, not a production speech or singing model.",
      "Phone and tone are jointly classified as a JSON-encoded label; inspect per-class metrics and unseen-label counts.",
      "Speaker-disjoint splits reduce leakage but three speakers are only a structural minimum, not enough evidence of generalization.",
      "Feature frames are caller-provided and must be extracted from the exact audio represented by the SHA256 attestation.",
      "Weights remain in memory; no persistence, checkpoint signing, or model registry is implemented.",
      "Singing, accompaniment, vibrato, melisma, and iPhone Safari remain REQUIRES TEST."
    ]
  };
}

/** Adapt DH-46 frame predictions into explicit phone/tone fields. */
export function inferDH47Sequence(model, featureFrames, options = {}) {
  const result = inferDH46Sequence(model, featureFrames, options);
  return {
    ...result,
    engine: "AIVAULT_DH47_CPU_BIDIRECTIONAL_GRU",
    frames: result.frames.map(frame => {
      const parsed = decodeTarget(frame.candidate);
      return {
        ...frame,
        phone: frame.phone === null ? null : parsed.phone,
        tone: frame.phone === null ? null : parsed.tone,
        candidate: parsed
      };
    })
  };
}
