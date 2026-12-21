import { predictDh67CtcFrames } from "./dh67-ctc-sequence-trainer.mjs";
import { decodeCtcPhones } from "./dh65-ctc-prefix-beam-decoder.mjs";

const finite = Number.isFinite;
const SHA = /^[a-f0-9]{64}$/;
const FORMAT = "AIVAULT_DH72_CTC_CHECKPOINT";
const VERSION = "1.0.0";

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function assert(ok, code, Type = TypeError) {
  if (!ok) throw new Type(code);
}

function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    assert(finite(value), "DH72_NON_FINITE_NUMBER");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  assert(value && typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null),
    "DH72_NON_PLAIN_OBJECT");
  const keys = Object.keys(value).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
}

async function sha256Hex(text) {
  const cryptoApi = globalThis.crypto;
  assert(cryptoApi?.subtle && typeof TextEncoder !== "undefined", "DH72_WEBCRYPTO_UNAVAILABLE");
  const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function validateFeatureSpec(spec, inputDim) {
  assert(spec && typeof spec === "object" && spec.type === "DH49_DH42_DH45_CPU_46D" &&
    spec.dimension === inputDim, "DH72_FEATURE_SPEC_MISMATCH");
  assert(spec.type === "DH49_DH42_DH45_CPU_46D" && spec.dimension === 46 &&
    spec.melBins === 40, "DH72_FEATURE_PIPELINE_INVALID");
  assert(spec.sampleRate === 16000 && spec.frameMs === 25 && spec.hopMs === 10 &&
    spec.nfft === 512, "DH72_FEATURE_TIMING_INVALID");
  assert(spec.minF0Hz === 65 && spec.maxF0Hz === 800 &&
    spec.minMelHz === 40 && spec.maxMelHz === 8000, "DH72_FEATURE_RANGE_INVALID");
  assert(spec.vectorVersion === "DH49_FEATURE_VECTOR_V1" &&
    spec.algorithm === "DH42_HANN_STFT_TRIANGULAR_MEL_LOG1P", "DH72_FEATURE_ALGORITHM_INVALID");
  return {
    type: spec.type, dimension: spec.dimension, melBins: spec.melBins,
    sampleRate: spec.sampleRate, frameMs: spec.frameMs, hopMs: spec.hopMs,
    nfft: spec.nfft, minF0Hz: spec.minF0Hz, maxF0Hz: spec.maxF0Hz,
    minMelHz: spec.minMelHz, maxMelHz: spec.maxMelHz,
    vectorVersion: spec.vectorVersion, algorithm: spec.algorithm
  };
}

function validateModel(model) {
  assert(model?.architecture === "AIVAULT_DH67_CTC_MLP_V1", "DH72_ARCHITECTURE_UNSUPPORTED");
  const { inputDim, hiddenSize, phoneInventory, classCount, blankIndex } = model;
  assert(Number.isInteger(inputDim) && inputDim >= 8, "DH72_INPUT_DIM_INVALID");
  validateFeatureSpec(model.featureSpec, inputDim);
  assert(Number.isInteger(hiddenSize) && hiddenSize >= 8 && hiddenSize <= 128, "DH72_HIDDEN_SIZE_INVALID");
  assert(Array.isArray(phoneInventory) && phoneInventory.length >= 1 &&
    phoneInventory.every(x => typeof x === "string" && x.trim()) &&
    new Set(phoneInventory).size === phoneInventory.length, "DH72_PHONE_INVENTORY_INVALID");
  assert(classCount === phoneInventory.length + 1 && blankIndex === phoneInventory.length &&
    model.blankLabel === "__CTC_BLANK__", "DH72_BLANK_LAYOUT_INVALID");
  assert(Number.isInteger(model.trainedEpochs) && model.trainedEpochs > 0, "DH72_MODEL_NOT_TRAINED");
  assert(Number.isInteger(model.trainingSeed), "DH72_TRAINING_SEED_INVALID");
  const n = model.normalization;
  assert(Array.isArray(n?.mean) && Array.isArray(n?.scale) &&
    n.mean.length === inputDim && n.scale.length === inputDim &&
    n.mean.every(finite) && n.scale.every(x => finite(x) && x > 0), "DH72_NORMALIZATION_INVALID");
  assert(Array.isArray(model.w1) && model.w1.length === hiddenSize &&
    model.w1.every(row => Array.isArray(row) && row.length === inputDim && row.every(finite)),
    "DH72_W1_INVALID");
  assert(Array.isArray(model.b1) && model.b1.length === hiddenSize && model.b1.every(finite),
    "DH72_B1_INVALID");
  assert(Array.isArray(model.wOut) && model.wOut.length === classCount &&
    model.wOut.every(row => Array.isArray(row) && row.length === hiddenSize && row.every(finite)),
    "DH72_WOUT_INVALID");
  assert(Array.isArray(model.bOut) && model.bOut.length === classCount && model.bOut.every(finite),
    "DH72_BOUT_INVALID");
  return model;
}

function parsePackage(input) {
  if (typeof input === "string") {
    try { return JSON.parse(input); } catch { throw new TypeError("DH72_JSON_INVALID"); }
  }
  return input;
}

/**
 * Serialize only trained model parameters and compatibility metadata.
 * No source audio, annotations, speaker IDs, or training recordings are embedded.
 */
export async function serializeDh72Checkpoint(trainingResult, options = {}) {
  const model = validateModel(trainingResult?.model);
  const featureSpec = validateFeatureSpec(model.featureSpec, model.inputDim);
  if (options.featureSpec) assert(canonical(featureSpec) === canonical(validateFeatureSpec(options.featureSpec, model.inputDim)), "DH72_TRAINING_FEATURE_SPEC_MISMATCH");
  const modelVersion = options.modelVersion ?? "AIVAULT-DH72-1.0.0";
  assert(typeof modelVersion === "string" && modelVersion.trim(), "DH72_MODEL_VERSION_REQUIRED");
  const manifest = {
    format: FORMAT,
    schemaVersion: VERSION,
    modelVersion,
    architecture: model.architecture,
    featureSpec,
    phoneInventory: model.phoneInventory.slice(),
    blankIndex: model.blankIndex,
    blankLabel: model.blankLabel,
    inputDim: model.inputDim,
    classCount: model.classCount,
    hiddenSize: model.hiddenSize,
    trainedEpochs: model.trainedEpochs,
    trainingSeed: model.trainingSeed
  };
  const payload = { schemaVersion: VERSION, manifest, model };
  const payloadSha256 = await sha256Hex(canonical(payload));
  return Object.freeze({ ...payload, payloadSha256 });
}

/** Load and verify integrity and optional caller-required compatibility. */
export async function loadDh72Checkpoint(input, expected = {}) {
  const pkg = parsePackage(input);
  assert(pkg?.schemaVersion === VERSION && pkg.manifest?.format === FORMAT,
    "DH72_CHECKPOINT_FORMAT_UNSUPPORTED");
  assert(SHA.test(pkg.payloadSha256 || ""), "DH72_CHECKPOINT_HASH_MISSING");
  const payload = { schemaVersion: pkg.schemaVersion, manifest: pkg.manifest, model: pkg.model };
  const actual = await sha256Hex(canonical(payload));
  assert(actual === pkg.payloadSha256.toLowerCase(), "DH72_CHECKPOINT_HASH_MISMATCH");
  // Detach caller-owned objects before validation/use, then freeze every nested tensor.
  const model = deepFreeze(JSON.parse(JSON.stringify(pkg.model)));
  validateModel(model);
  const m = deepFreeze(JSON.parse(JSON.stringify(pkg.manifest)));
  assert(m.architecture === model.architecture && m.inputDim === model.inputDim &&
    m.hiddenSize === model.hiddenSize && m.classCount === model.classCount &&
    m.blankIndex === model.blankIndex && m.blankLabel === model.blankLabel &&
    m.trainedEpochs === model.trainedEpochs && m.trainingSeed === model.trainingSeed,
    "DH72_MANIFEST_MODEL_MISMATCH");
  const featureSpec = validateFeatureSpec(m.featureSpec, model.inputDim);
  assert(canonical(m.phoneInventory) === canonical(model.phoneInventory),
    "DH72_MANIFEST_PHONE_INVENTORY_MISMATCH");
  if (expected.featureSpec) {
    assert(canonical(featureSpec) === canonical(validateFeatureSpec(expected.featureSpec, model.inputDim)),
      "DH72_EXPECTED_FEATURE_SPEC_MISMATCH");
  }
  if (expected.phoneInventory) {
    assert(canonical(expected.phoneInventory) === canonical(model.phoneInventory),
      "DH72_EXPECTED_PHONE_INVENTORY_MISMATCH");
  }
  if (expected.modelVersion) assert(m.modelVersion === expected.modelVersion, "DH72_MODEL_VERSION_MISMATCH");
  return deepFreeze({
    model,
    manifest: m,
    modelSha256: actual,
    integrityVerified: true,
    trainingProvenanceVerified: false
  });
}

/** Produce the exact posterior contract consumed by DH-65. */
export function predictDh72CtcPosteriors(features, loadedCheckpoint, sourceAudioSha256) {
  assert(loadedCheckpoint?.integrityVerified === true && SHA.test(loadedCheckpoint.modelSha256 || ""),
    "DH72_VERIFIED_CHECKPOINT_REQUIRED");
  assert(SHA.test(sourceAudioSha256 || ""), "DH72_AUDIO_HASH_REQUIRED");
  const p = predictDh67CtcFrames(features, loadedCheckpoint.model);
  return Object.freeze({
    frameProbabilities: p.frameProbabilities,
    labels: p.labels,
    blankIndex: p.blankIndex,
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    modelSha256: loadedCheckpoint.modelSha256
  });
}

export function decodeDh72Ctc(features, loadedCheckpoint, sourceAudioSha256, options = {}) {
  const posterior = predictDh72CtcPosteriors(features, loadedCheckpoint, sourceAudioSha256);
  assert(options && typeof options === "object" && !("frameProbabilities" in options) && !("labels" in options) && !("blankIndex" in options) && !("sourceAudioSha256" in options) && !("modelSha256" in options), "DH72_DECODER_OPTIONS_OVERRIDE_FORBIDDEN");
  return decodeCtcPhones({ ...options, ...posterior });
}

export const DH72_CHECKPOINT_FORMAT = FORMAT;
export const DH72_CHECKPOINT_SCHEMA_VERSION = VERSION;
