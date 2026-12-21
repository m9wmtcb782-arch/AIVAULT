/**
 * DH-48 AIVAULT-owned CPU phoneme model trainer.
 * A small frame-wise MLP with independent phone and tone heads.
 * No external weights, runtime, network calls, or paid services.
 */
const finite = Number.isFinite;
const MAX_EXAMPLES = 100000;
const MAX_TRAINING_OPS = 100000000;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
function assert(condition, code, Type = TypeError) { if (!condition) throw new Type(code); }
function hash32(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
}
function shuffle(items, random) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
function softmax(logits) {
  const max = Math.max(...logits), exps = logits.map(x => Math.exp(x - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map(x => x / sum);
}
function argmax(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}
function validateCorpus(compiledSamples) {
  assert(Array.isArray(compiledSamples) && compiledSamples.length >= 3, "AT_LEAST_THREE_COMPILED_SAMPLES_REQUIRED");
  const sampleIds = new Set(), speakers = new Set(), audioOwners = new Map();
  let featureDim = null, phoneInventory = null;
  const rows = [];
  for (const sample of compiledSamples) {
    assert(sample && sample.schemaVersion === "1.0.0", "COMPILED_SAMPLE_SCHEMA_INVALID");
    assert(sample.modelTraining === false && sample.audioUploaded === false, "UNEXPECTED_COMPILER_FLAGS");
    assert(sample.rightsGate === "PASSED_DECLARATIONS_ONLY" && sample.annotationGate === "APPROVED_HUMAN_ANNOTATION", "TRAINING_GATES_NOT_PASSED");
    assert(typeof sample.sampleId === "string" && sample.sampleId.trim(), "SAMPLE_ID_REQUIRED");
    assert(!sampleIds.has(sample.sampleId), "DUPLICATE_SAMPLE_ID"); sampleIds.add(sample.sampleId);
    assert(typeof sample.speakerId === "string" && sample.speakerId.trim(), "SPEAKER_ID_REQUIRED");
    speakers.add(sample.speakerId);
    assert(/^[a-f0-9]{64}$/i.test(sample.sourceAudioSha256 || ""), "SOURCE_AUDIO_HASH_REQUIRED");
    const audioOwner = audioOwners.get(sample.sourceAudioSha256);
    assert(audioOwner === undefined || audioOwner === sample.speakerId, "SOURCE_AUDIO_CROSSES_SPEAKERS");
    audioOwners.set(sample.sourceAudioSha256, sample.speakerId);
    assert(sample.featureSpec?.type === "LOG_MEL" && Number.isInteger(sample.featureSpec.dimension) && sample.featureSpec.dimension >= 8, "FEATURE_SPEC_INVALID");
    if (featureDim === null) featureDim = sample.featureSpec.dimension;
    assert(sample.featureSpec.dimension === featureDim, "FEATURE_DIMENSION_MISMATCH");
    assert(Array.isArray(sample.phoneInventory) && sample.phoneInventory.length >= 2 &&
      sample.phoneInventory.every(x => typeof x === "string" && x.trim()) &&
      new Set(sample.phoneInventory).size === sample.phoneInventory.length, "PHONE_INVENTORY_REQUIRED");
    const inventoryKey = JSON.stringify(sample.phoneInventory);
    if (phoneInventory === null) phoneInventory = inventoryKey;
    assert(inventoryKey === phoneInventory, "PHONE_INVENTORY_MISMATCH");
    assert(Array.isArray(sample.frames) && sample.frames.length > 0, "TRAINING_FRAMES_REQUIRED");
    for (const frame of sample.frames) {
      assert(Array.isArray(frame.features) && frame.features.length === featureDim && frame.features.every(finite), "FEATURE_VECTOR_INVALID");
      assert(Number.isInteger(frame.target?.phoneId) && frame.target.phoneId >= 0 && frame.target.phoneId < sample.phoneInventory.length, "PHONE_TARGET_INVALID");
      assert(Number.isInteger(frame.target?.tone) && frame.target.tone >= 1 && frame.target.tone <= 5, "TONE_TARGET_INVALID");
      rows.push({ sampleId: sample.sampleId, speakerId: sample.speakerId, x: frame.features, phone: frame.target.phoneId, tone: frame.target.tone - 1 });
      assert(rows.length <= MAX_EXAMPLES, "TRAINING_EXAMPLE_LIMIT_EXCEEDED", RangeError);
    }
  }
  assert(speakers.size >= 3, "AT_LEAST_THREE_DISTINCT_SPEAKERS_REQUIRED");
  return { rows, speakers: [...speakers], sampleIds: [...sampleIds], featureDim, phoneInventory: JSON.parse(phoneInventory) };
}
export function splitBySpeaker(compiledSamples, { seed = 4801, trainRatio = 0.7, validationRatio = 0.15 } = {}) {
  assert(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, "SPLIT_SEED_INVALID", RangeError);
  const data = validateCorpus(compiledSamples);
  assert(finite(trainRatio) && finite(validationRatio) && trainRatio > 0 && validationRatio > 0 && trainRatio + validationRatio < 1, "SPLIT_RATIOS_INVALID", RangeError);
  const speakers = data.speakers.slice().sort((a, b) => hash32(seed + ":" + a) - hash32(seed + ":" + b) || a.localeCompare(b));
  const trainEnd = Math.min(speakers.length - 2, Math.max(1, Math.floor(speakers.length * trainRatio)));
  const validationCount = Math.min(speakers.length - trainEnd - 1, Math.max(1, Math.floor(speakers.length * validationRatio)));
  const validationEnd = trainEnd + validationCount;
  assert(validationEnd < speakers.length, "SPEAKER_SPLIT_CANNOT_FORM_THREE_PARTITIONS", RangeError);
  const trainSpeakers = speakers.slice(0, trainEnd), validationSpeakers = speakers.slice(trainEnd, validationEnd), testSpeakers = speakers.slice(validationEnd);
  const assign = set => data.rows.filter(row => set.includes(row.speakerId));
  const result = { train: assign(trainSpeakers), validation: assign(validationSpeakers), test: assign(testSpeakers),
    speakers: { train: trainSpeakers, validation: validationSpeakers, test: testSpeakers },
    sampleIds: { train: [], validation: [], test: [] }, seed, leakageChecked: true };
  for (const [name, set] of Object.entries(result.speakers)) {
    result.sampleIds[name] = [...new Set(result[name].map(row => row.sampleId))];
  }
  const all = [new Set(trainSpeakers), new Set(validationSpeakers), new Set(testSpeakers)];
  assert(![...all[0]].some(x => all[1].has(x) || all[2].has(x)) && ![...all[1]].some(x => all[2].has(x)), "SPEAKER_LEAKAGE_DETECTED");
  return result;
}
function normalizeFromTrain(train, dimension) {
  const mean = new Array(dimension).fill(0), variance = new Array(dimension).fill(0);
  for (const row of train) for (let j = 0; j < dimension; j++) mean[j] += row.x[j];
  for (let j = 0; j < dimension; j++) mean[j] /= train.length;
  for (const row of train) for (let j = 0; j < dimension; j++) variance[j] += (row.x[j] - mean[j]) ** 2;
  const scale = variance.map(v => Math.sqrt(v / train.length) || 1);
  return { mean, scale };
}
function normalize(x, stats) { return x.map((v, i) => clamp((v - stats.mean[i]) / stats.scale[i], -8, 8)); }
function initMatrix(rows, cols, random, fanIn) {
  const limit = Math.sqrt(6 / (fanIn + rows));
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => (random() * 2 - 1) * limit));
}
function forward(x, model) {
  const hidden = model.w1.map((weights, i) => Math.max(0, weights.reduce((sum, w, j) => sum + w * x[j], model.b1[i])));
  const phone = softmax(model.wPhone.map((weights, i) => weights.reduce((sum, w, j) => sum + w * hidden[j], model.bPhone[i])));
  const tone = softmax(model.wTone.map((weights, i) => weights.reduce((sum, w, j) => sum + w * hidden[j], model.bTone[i])));
  return { hidden, phone, tone };
}
function trainOne(row, model, learningRate, l2) {
  const { hidden, phone, tone } = forward(row.x, model);
  const phoneLoss = -Math.log(Math.max(phone[row.phone], 1e-12)), toneLoss = -Math.log(Math.max(tone[row.tone], 1e-12));
  const dPhone = phone.slice(); dPhone[row.phone] -= 1;
  const dTone = tone.slice(); dTone[row.tone] -= 1;
  const dHidden = new Array(model.hiddenSize).fill(0);
  // Backpropagate through the pre-update output weights, then apply updates.
  for (let i = 0; i < dPhone.length; i++) for (let j = 0; j < model.hiddenSize; j++) {
    dHidden[j] += dPhone[i] * model.wPhone[i][j];
  }
  for (let i = 0; i < dTone.length; i++) for (let j = 0; j < model.hiddenSize; j++) {
    dHidden[j] += dTone[i] * model.wTone[i][j];
  }
  for (let i = 0; i < dPhone.length; i++) for (let j = 0; j < model.hiddenSize; j++) {
    model.wPhone[i][j] -= learningRate * (dPhone[i] * hidden[j] + l2 * model.wPhone[i][j]);
  }
  for (let i = 0; i < dTone.length; i++) for (let j = 0; j < model.hiddenSize; j++) {
    model.wTone[i][j] -= learningRate * (dTone[i] * hidden[j] + l2 * model.wTone[i][j]);
  }
  for (let i = 0; i < model.phoneCount; i++) model.bPhone[i] -= learningRate * dPhone[i];
  for (let i = 0; i < 5; i++) model.bTone[i] -= learningRate * dTone[i];
  for (let j = 0; j < model.hiddenSize; j++) {
    if (hidden[j] <= 0) continue;
    for (let k = 0; k < model.inputDim; k++) model.w1[j][k] -= learningRate * (dHidden[j] * row.x[k] + l2 * model.w1[j][k]);
    model.b1[j] -= learningRate * dHidden[j];
  }
  return phoneLoss + toneLoss;
}
function evaluate(rows, model) {
  let loss = 0, phoneCorrect = 0, toneCorrect = 0;
  const confusion = Array.from({ length: model.phoneCount }, () => new Array(model.phoneCount).fill(0));
  const toneConfusion = Array.from({ length: 5 }, () => new Array(5).fill(0));
  for (const row of rows) {
    const out = forward(row.x, model), p = argmax(out.phone), t = argmax(out.tone);
    loss += -Math.log(Math.max(out.phone[row.phone], 1e-12)) - Math.log(Math.max(out.tone[row.tone], 1e-12));
    if (p === row.phone) phoneCorrect++;
    if (t === row.tone) toneCorrect++;
    confusion[row.phone][p]++; toneConfusion[row.tone][t]++;
  }
  const macroF1 = confusion.reduce((sum, matrixRow, c) => {
    const tp = matrixRow[c], fp = confusion.reduce((s, r, i) => s + (i === c ? 0 : r[c]), 0);
    const fn = matrixRow.reduce((s, v, j) => s + (j === c ? 0 : v), 0);
    const precision = tp / (tp + fp || 1), recall = tp / (tp + fn || 1);
    return sum + (precision + recall ? 2 * precision * recall / (precision + recall) : 0);
  }, 0) / model.phoneCount;
  return { examples: rows.length, meanJointCrossEntropy: loss / rows.length, phoneAccuracy: phoneCorrect / rows.length,
    phoneMacroF1: macroF1, toneAccuracy: toneCorrect / rows.length, phoneConfusionMatrix: confusion, toneConfusionMatrix: toneConfusion };
}
export function trainCpuPhonemeModel(compiledSamples, options = {}) {
  const split = splitBySpeaker(compiledSamples, options.split);
  assert(split.train.length > 0 && split.validation.length > 0 && split.test.length > 0, "ALL_DATA_SPLITS_MUST_BE_NONEMPTY");
  const data = validateCorpus(compiledSamples), stats = normalizeFromTrain(split.train, data.featureDim);
  for (const set of ["train", "validation", "test"]) split[set] = split[set].map(row => ({ ...row, x: normalize(row.x, stats) }));
  const hiddenSize = options.hiddenSize ?? 32, epochs = options.epochs ?? 20, learningRate = options.learningRate ?? 0.02, l2 = options.l2 ?? 0.0001;
  assert(Number.isInteger(hiddenSize) && hiddenSize >= 4 && hiddenSize <= 256, "HIDDEN_SIZE_INVALID", RangeError);
  assert(Number.isInteger(epochs) && epochs >= 1 && epochs <= 500, "EPOCHS_INVALID", RangeError);
  assert(finite(learningRate) && learningRate > 0 && learningRate <= 1, "LEARNING_RATE_INVALID", RangeError);
  assert(finite(l2) && l2 >= 0 && l2 <= 1, "L2_INVALID", RangeError);
  const seed = options.seed ?? 4801;
  assert(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, "TRAINING_SEED_INVALID", RangeError);
  const estimatedOps = split.train.length * epochs *
    (data.featureDim * hiddenSize + hiddenSize * (data.phoneInventory.length + 5));
  assert(Number.isSafeInteger(estimatedOps) && estimatedOps <= MAX_TRAINING_OPS,
    "TRAINING_COMPUTE_BUDGET_EXCEEDED", RangeError);
  const random = rng(seed);
  const model = { architecture: "AIVAULT_DH48_FRAME_MLP_V1", inputDim: data.featureDim, hiddenSize, phoneCount: data.phoneInventory.length,
    w1: initMatrix(hiddenSize, data.featureDim, random, data.featureDim), b1: new Array(hiddenSize).fill(0),
    wPhone: initMatrix(data.phoneInventory.length, hiddenSize, random, hiddenSize), bPhone: new Array(data.phoneInventory.length).fill(0),
    wTone: initMatrix(5, hiddenSize, random, hiddenSize), bTone: new Array(5).fill(0), phoneInventory: data.phoneInventory.slice(),
    normalization: stats, trainedEpochs: 0, trainingSeed: seed, estimatedTrainingOps: estimatedOps };
  const history = [];
  for (let epoch = 0; epoch < epochs; epoch++) {
    const order = shuffle(split.train, random); let trainLoss = 0;
    for (const row of order) trainLoss += trainOne(row, model, learningRate, l2);
    model.trainedEpochs = epoch + 1;
    history.push({ epoch: epoch + 1, trainMeanJointCrossEntropy: trainLoss / order.length,
      validation: evaluate(split.validation, model) });
  }
  const metrics = { train: evaluate(split.train, model), validation: evaluate(split.validation, model), test: evaluate(split.test, model) };
  return { model, metrics, history, splitManifest: { seed: split.seed, speakers: split.speakers, sampleIds: split.sampleIds,
      speakerCounts: Object.fromEntries(Object.entries(split.speakers).map(([k, v]) => [k, v.length])),
      sampleCounts: Object.fromEntries(Object.entries(split.sampleIds).map(([k, v]) => [k, v.length])), leakageChecked: true },
    provenance: { sourceSamples: data.sampleIds, sourceAudioHashes: [...new Set(compiledSamples.map(s => s.sourceAudioSha256))],
      rightsGate: "PASSED_DECLARATIONS_ONLY", realCorpusVerified: false },
    modelTraining: true, modelInference: true, deployment: false,
    limitations: ["This is a small frame-wise MLP baseline, not a production speech recognizer.", "Synthetic data metrics do not establish real-world accuracy.",
      "Speaker-disjoint splitting reduces speaker leakage but does not prove corpus independence.", "Rights and consent declarations require separate legal and provenance review.",
      "No singing-specific recognition, sequence decoding, forced alignment, or temporal context is implemented."] };
}
export function predictPhonemeFrame(features, model) {
  assert(model?.architecture === "AIVAULT_DH48_FRAME_MLP_V1", "DH48_MODEL_REQUIRED");
  assert(Number.isInteger(model.inputDim) && model.inputDim >= 8 &&
    Number.isInteger(model.hiddenSize) && model.hiddenSize >= 4 &&
    Number.isInteger(model.phoneCount) && model.phoneCount >= 2 &&
    Array.isArray(model.phoneInventory) && model.phoneInventory.length === model.phoneCount &&
    Array.isArray(model.normalization?.mean) && model.normalization.mean.length === model.inputDim &&
    Array.isArray(model.normalization?.scale) && model.normalization.scale.length === model.inputDim,
    "DH48_MODEL_SHAPE_INVALID");
  assert(Array.isArray(features) && features.length === model.inputDim && features.every(finite), "FEATURE_VECTOR_INVALID");
  const out = forward(normalize(features, model.normalization), model), phoneId = argmax(out.phone), toneId = argmax(out.tone);
  return { phoneId, phone: model.phoneInventory[phoneId], phoneConfidence: out.phone[phoneId], tone: toneId + 1, toneConfidence: out.tone[toneId] };
}
export async function createDh48Checkpoint(trainingResult) {
  assert(trainingResult?.model?.architecture === "AIVAULT_DH48_FRAME_MLP_V1", "TRAINED_DH48_MODEL_REQUIRED");
  assert(globalThis.crypto?.subtle, "WEB_CRYPTO_SHA256_UNAVAILABLE");
  const payload = { schemaVersion: "1.0.0", model: trainingResult.model, metrics: trainingResult.metrics,
    splitManifest: trainingResult.splitManifest, provenance: trainingResult.provenance,
    limitations: trainingResult.limitations, createdBy: "AIVAULT_DH48_CPU_TRAINER" };
  const canonical = JSON.stringify(payload), bytes = new TextEncoder().encode(canonical);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const sha256 = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
  return { ...payload, checkpointSha256: sha256, integrity: "SHA256_OF_CANONICAL_PAYLOAD" };
}
