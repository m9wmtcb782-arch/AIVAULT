import { predictDh78CtcFrames } from "./dh78-ctc-sequence-trainer.mjs";
import { decodeCtcPhones } from "./dh76-ctc-prefix-beam-decoder.mjs";

const finite = Number.isFinite;
const SHA = /^[a-f0-9]{64}$/;
const FORMAT = "AIVAULT_DH79_CTC_CHECKPOINT";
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
    assert(finite(value), "DH79_NON_FINITE_NUMBER");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  assert(value && typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null),
    "DH79_NON_PLAIN_OBJECT");
  const keys = Object.keys(value).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
}

async function sha256Hex(text) {
  const cryptoApi = globalThis.crypto;
  assert(cryptoApi?.subtle && typeof TextEncoder !== "undefined", "DH79_WEBCRYPTO_UNAVAILABLE");
  const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function validateFeatureSpec(spec, inputDim) {
  assert(spec && typeof spec === "object" && spec.type === "DH49_DH42_DH45_CPU_46D" &&
    spec.dimension === inputDim, "DH79_FEATURE_SPEC_MISMATCH");
  assert(spec.type === "DH49_DH42_DH45_CPU_46D" && spec.dimension === 46 &&
    spec.melBins === 40, "DH79_FEATURE_PIPELINE_INVALID");
  assert(spec.sampleRate === 16000 && spec.frameMs === 25 && spec.hopMs === 10 &&
    spec.nfft === 512, "DH79_FEATURE_TIMING_INVALID");
  assert(spec.minF0Hz === 65 && spec.maxF0Hz === 800 &&
    spec.minMelHz === 40 && spec.maxMelHz === 8000, "DH79_FEATURE_RANGE_INVALID");
  assert(spec.vectorVersion === "DH49_FEATURE_VECTOR_V1" &&
    spec.algorithm === "DH42_HANN_STFT_TRIANGULAR_MEL_LOG1P", "DH79_FEATURE_ALGORITHM_INVALID");
  return {
    type: spec.type, dimension: spec.dimension, melBins: spec.melBins,
    sampleRate: spec.sampleRate, frameMs: spec.frameMs, hopMs: spec.hopMs,
    nfft: spec.nfft, minF0Hz: spec.minF0Hz, maxF0Hz: spec.maxF0Hz,
    minMelHz: spec.minMelHz, maxMelHz: spec.maxMelHz,
    vectorVersion: spec.vectorVersion, algorithm: spec.algorithm
  };
}

function validateModel(model) {
  assert(model?.architecture === "AIVAULT_DH78_CTC_MLP_V1", "DH79_ARCHITECTURE_UNSUPPORTED");
  const { inputDim, hiddenSize, phoneInventory, classCount, blankIndex } = model;
  assert(Number.isInteger(inputDim) && inputDim >= 8, "DH79_INPUT_DIM_INVALID");
  validateFeatureSpec(model.featureSpec, inputDim);
  assert(Number.isInteger(hiddenSize) && hiddenSize >= 8 && hiddenSize <= 128, "DH79_HIDDEN_SIZE_INVALID");
  assert(Array.isArray(phoneInventory) && phoneInventory.length >= 1 &&
    phoneInventory.every(x => typeof x === "string" && x.trim()) &&
    new Set(phoneInventory).size === phoneInventory.length, "DH79_PHONE_INVENTORY_INVALID");
  assert(classCount === phoneInventory.length + 1 && blankIndex === phoneInventory.length &&
    model.blankLabel === "__CTC_BLANK__", "DH79_BLANK_LAYOUT_INVALID");
  assert(Number.isInteger(model.trainedEpochs) && model.trainedEpochs > 0, "DH79_MODEL_NOT_TRAINED");
  assert(Number.isInteger(model.trainingSeed), "DH79_TRAINING_SEED_INVALID");
  const n = model.normalization;
  assert(Array.isArray(n?.mean) && Array.isArray(n?.scale) &&
    n.mean.length === inputDim && n.scale.length === inputDim &&
    n.mean.every(finite) && n.scale.every(x => finite(x) && x > 0), "DH79_NORMALIZATION_INVALID");
  assert(Array.isArray(model.w1) && model.w1.length === hiddenSize &&
    model.w1.every(row => Array.isArray(row) && row.length === inputDim && row.every(finite)),
    "DH79_W1_INVALID");
  assert(Array.isArray(model.b1) && model.b1.length === hiddenSize && model.b1.every(finite),
    "DH79_B1_INVALID");
  assert(Array.isArray(model.wOut) && model.wOut.length === classCount &&
    model.wOut.every(row => Array.isArray(row) && row.length === hiddenSize && row.every(finite)),
    "DH79_WOUT_INVALID");
  assert(Array.isArray(model.bOut) && model.bOut.length === classCount && model.bOut.every(finite),
    "DH79_BOUT_INVALID");
  return model;
}

function parsePackage(input) {
  if (typeof input === "string") {
    try { return JSON.parse(input); } catch { throw new TypeError("DH79_JSON_INVALID"); }
  }
  return input;
}

/**
 * Serialize only trained model parameters and compatibility metadata.
 * No source audio, annotations, speaker IDs, or training recordings are embedded.
 */
export async function serializeDh79Checkpoint(trainingResult, options = {}) {
  assert(trainingResult?.status === "EXPERIMENTAL_TRAINING_COMPLETED" &&
    trainingResult.modelTraining === true,
  "DH79_EXPERIMENTAL_TRAINING_RESULT_REQUIRED");
  assert(trainingResult.readiness?.status === "READY_FOR_EXPERIMENTAL_TRAINING_ONLY" &&
    trainingResult.readiness.modelTraining === false,
  "DH79_TRAINING_READINESS_EVIDENCE_REQUIRED");
  assert(trainingResult.selection?.metric === "VALIDATION_MEAN_CTC_LOSS" &&
    Number.isInteger(trainingResult.selection.bestEpoch) &&
    trainingResult.selection.bestEpoch >= 1,
  "DH79_VALIDATION_SELECTION_EVIDENCE_REQUIRED");
  assert(trainingResult.splitManifest?.leakageChecked === true &&
    trainingResult.splitManifest.speakers &&
    trainingResult.splitManifest.samples,
  "DH79_SPEAKER_SPLIT_EVIDENCE_REQUIRED");
  for (const partition of ["train", "validation", "test"]) {
    assert(Array.isArray(trainingResult.splitManifest.speakers[partition]) &&
      trainingResult.splitManifest.speakers[partition].length > 0 &&
      Array.isArray(trainingResult.splitManifest.samples[partition]) &&
      trainingResult.splitManifest.samples[partition].length > 0,
    "DH79_SPLIT_PARTITION_EVIDENCE_REQUIRED:" + partition);
    const metric = trainingResult.metrics?.[partition];
    assert(metric && Number.isFinite(metric.meanCtcLoss) &&
      Number.isFinite(metric.greedyPhoneErrorRate) &&
      metric.recordings === trainingResult.splitManifest.samples[partition].length &&
      metric.perSpeaker && Object.keys(metric.perSpeaker).length > 0,
    "DH79_EVALUATION_METRICS_REQUIRED:" + partition);
  }
  const evidenceSamples = trainingResult.provenance?.sampleAudioHashes;
  assert(Array.isArray(evidenceSamples) && evidenceSamples.length > 0 &&
    evidenceSamples.every(x => x && typeof x.sampleId === "string" &&
      typeof x.speakerId === "string" && SHA.test(x.sourceAudioSha256 || "")),
  "DH79_SAMPLE_AUDIO_PROVENANCE_REQUIRED");
  const model = validateModel(trainingResult?.model);
  assert(model.trainedEpochs >= 1 &&
    trainingResult.selection.bestEpoch <= model.trainedEpochs,
  "DH79_MODEL_TRAINING_EPOCHS_INVALID");
  const featureSpec = validateFeatureSpec(model.featureSpec, model.inputDim);
  if (options.featureSpec) assert(canonical(featureSpec) === canonical(validateFeatureSpec(options.featureSpec, model.inputDim)), "DH79_TRAINING_FEATURE_SPEC_MISMATCH");
  const modelVersion = options.modelVersion ?? "AIVAULT-DH79-1.0.0";
  assert(typeof modelVersion === "string" && modelVersion.trim(), "DH79_MODEL_VERSION_REQUIRED");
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
  const sampleAudioHashes = trainingResult?.provenance?.sampleAudioHashes ?? [];
  const splitManifest = trainingResult?.splitManifest ?? null;
  // Export aggregate evidence only. Raw caller IDs remain in local in-memory
  // evaluation and are deliberately excluded from portable checkpoint files.
  const aggregateReadiness = trainingResult?.readiness ? {
    status: trainingResult.readiness.status,
    policy: trainingResult.readiness.policy,
    speakerDisjoint: trainingResult.readiness.speakerDisjoint,
    allSamplesAssignedExactlyOnce: trainingResult.readiness.allSamplesAssignedExactlyOnce,
    partitions: Object.fromEntries(["train", "validation", "test"].map(name => {
      const p = trainingResult.readiness.partitions?.[name];
      return [name, p ? { speakerCount: p.speakerCount, recordingCount: p.recordingCount } : null];
    })),
    failureCodes: (trainingResult.readiness.failures ?? []).map(x => x.code),
    rightsEvidence: trainingResult.readiness.rightsEvidence,
    warning: trainingResult.readiness.warning
  } : null;
  const aggregateSplit = splitManifest ? {
    seed: splitManifest.seed,
    leakageChecked: splitManifest.leakageChecked,
    speakerDisjoint: true,
    partitions: Object.fromEntries(["train", "validation", "test"].map(name => [name, {
      speakerCount: splitManifest.speakers?.[name]?.length ?? 0,
      recordingCount: splitManifest.samples?.[name]?.length ?? 0
    }]))
  } : null;
  const aggregateMetrics = Object.fromEntries(["train", "validation", "test"].map(name => {
    const m = trainingResult.metrics?.[name];
    if (!m) return [name, null];
    const { perSpeaker: _privatePerSpeaker, ...safe } = m;
    return [name, safe];
  }));
  const provenance = trainingResult.provenance ?? {};
  const verification = options.sourceAudioVerification;
  const trainingEvidence = {
    status: trainingResult?.status ?? "TRAINING_STATUS_NOT_SUPPLIED",
    trainingConfig: trainingResult?.trainingConfig ?? {
      modelSeed: model.trainingSeed, splitSeed: splitManifest?.seed ?? null,
      trainedEpochs: model.trainedEpochs
    },
    readiness: aggregateReadiness,
    splitManifest: aggregateSplit,
    metrics: aggregateMetrics,
    selection: trainingResult?.selection ?? null,
    history: (trainingResult?.history ?? []).map(epoch => {
      const validation = epoch.validation ?? {};
      const { perSpeaker: _privatePerSpeaker, speakerMetrics: _privateSpeakerMetrics, ...aggregateValidation } = validation;
      return {
        epoch: epoch.epoch,
        trainMeanCtcLoss: epoch.trainMeanCtcLoss,
        maxGradientNorm: epoch.maxGradientNorm,
        clippedUpdates: epoch.clippedUpdates,
        validation: aggregateValidation,
        selectedAsBest: epoch.selectedAsBest === true
      };
    }),
    provenance: {
      sourceAudioIndependentlyHashed: provenance.sourceAudioIndependentlyHashed === true,
      sourceAudioHashAlgorithm: provenance.sourceAudioHashAlgorithm ?? null,
      pcmDecodeBinding: provenance.pcmDecodeBinding ?? null,
      pcmDecodeBindingIndependentlyVerified: provenance.pcmDecodeBindingIndependentlyVerified === true
    },
    sourceAudioVerification: verification ? {
      independentlyHashed: verification.independentlyHashed === true,
      verifiedSampleCount: verification.verifiedSampleCount ?? null,
      hashAlgorithm: verification.hashAlgorithm ?? "SHA-256",
      duplicateContentRejected: verification.duplicateContentRejected === true
    } : null,
    datasetIdentitySha256: await sha256Hex(canonical({ sampleAudioHashes, splitManifest }))
  };
  const trainingEvidenceSha256 = await sha256Hex(canonical(trainingEvidence));
  const payload = { schemaVersion: VERSION, manifest, model, trainingEvidence, trainingEvidenceSha256 };
  const payloadSha256 = await sha256Hex(canonical(payload));
  return Object.freeze({ ...payload, payloadSha256, trainingEvidenceIntegrityVerified: true,
    evaluationVerified: false, corpusVerified: false, trainingProvenanceVerified: false });
}

/** Load and verify integrity and optional caller-required compatibility. */
export async function loadDh79Checkpoint(input, expected = {}) {
  const pkg = parsePackage(input);
  assert(pkg?.schemaVersion === VERSION && pkg.manifest?.format === FORMAT,
    "DH79_CHECKPOINT_FORMAT_UNSUPPORTED");
  assert(SHA.test(pkg.payloadSha256 || ""), "DH79_CHECKPOINT_HASH_MISSING");
  const payload = { schemaVersion: pkg.schemaVersion, manifest: pkg.manifest, model: pkg.model };
  if (pkg.trainingEvidence !== undefined) {
    assert(pkg.trainingEvidence && typeof pkg.trainingEvidence === "object" &&
      SHA.test(pkg.trainingEvidenceSha256 || ""), "DH79_TRAINING_EVIDENCE_INVALID");
    const evidenceDigest = await sha256Hex(canonical(pkg.trainingEvidence));
    assert(evidenceDigest === pkg.trainingEvidenceSha256.toLowerCase(),
      "DH79_TRAINING_EVIDENCE_HASH_MISMATCH");
    payload.trainingEvidence = pkg.trainingEvidence;
    payload.trainingEvidenceSha256 = pkg.trainingEvidenceSha256;
  }
  const actual = await sha256Hex(canonical(payload));
  assert(actual === pkg.payloadSha256.toLowerCase(), "DH79_CHECKPOINT_HASH_MISMATCH");
  // Detach caller-owned objects before validation/use, then freeze every nested tensor.
  const model = deepFreeze(JSON.parse(JSON.stringify(pkg.model)));
  validateModel(model);
  const m = deepFreeze(JSON.parse(JSON.stringify(pkg.manifest)));
  assert(m.architecture === model.architecture && m.inputDim === model.inputDim &&
    m.hiddenSize === model.hiddenSize && m.classCount === model.classCount &&
    m.blankIndex === model.blankIndex && m.blankLabel === model.blankLabel &&
    m.trainedEpochs === model.trainedEpochs && m.trainingSeed === model.trainingSeed,
    "DH79_MANIFEST_MODEL_MISMATCH");
  const featureSpec = validateFeatureSpec(m.featureSpec, model.inputDim);
  assert(canonical(m.phoneInventory) === canonical(model.phoneInventory),
    "DH79_MANIFEST_PHONE_INVENTORY_MISMATCH");
  if (expected.featureSpec) {
    assert(canonical(featureSpec) === canonical(validateFeatureSpec(expected.featureSpec, model.inputDim)),
      "DH79_EXPECTED_FEATURE_SPEC_MISMATCH");
  }
  if (expected.phoneInventory) {
    assert(canonical(expected.phoneInventory) === canonical(model.phoneInventory),
      "DH79_EXPECTED_PHONE_INVENTORY_MISMATCH");
  }
  if (expected.modelVersion) assert(m.modelVersion === expected.modelVersion, "DH79_MODEL_VERSION_MISMATCH");
  return deepFreeze({
    model,
    manifest: m,
    modelSha256: actual,
    integrityVerified: true,
    trainingEvidence: pkg.trainingEvidence ?? null,
    trainingEvidenceSha256: pkg.trainingEvidenceSha256 ?? null,
    trainingEvidenceIntegrityVerified: pkg.trainingEvidence !== undefined,
    evaluationVerified: false,
    corpusVerified: false,
    trainingProvenanceVerified: false
  });
}

/** Produce the exact posterior contract consumed by DH-76. */
export function predictDh79CtcPosteriors(features, loadedCheckpoint, sourceAudioSha256) {
  assert(loadedCheckpoint?.integrityVerified === true && SHA.test(loadedCheckpoint.modelSha256 || ""),
    "DH79_VERIFIED_CHECKPOINT_REQUIRED");
  assert(SHA.test(sourceAudioSha256 || ""), "DH79_AUDIO_HASH_REQUIRED");
  const p = predictDh78CtcFrames(features, loadedCheckpoint.model);
  return Object.freeze({
    frameProbabilities: p.frameProbabilities,
    labels: p.labels,
    blankIndex: p.blankIndex,
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    modelSha256: loadedCheckpoint.modelSha256
  });
}

export function decodeDh79Ctc(features, loadedCheckpoint, sourceAudioSha256, options = {}) {
  const posterior = predictDh79CtcPosteriors(features, loadedCheckpoint, sourceAudioSha256);
  assert(options && typeof options === "object" && !("frameProbabilities" in options) && !("labels" in options) && !("blankIndex" in options) && !("sourceAudioSha256" in options) && !("modelSha256" in options), "DH79_DECODER_OPTIONS_OVERRIDE_FORBIDDEN");
  return decodeCtcPhones({ ...options, ...posterior });
}

export const DH79_CHECKPOINT_FORMAT = FORMAT;
export const DH79_CHECKPOINT_SCHEMA_VERSION = VERSION;
