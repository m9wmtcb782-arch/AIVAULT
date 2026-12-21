/**
 * DH-75: enforce DH-74 corpus readiness before DH-65 CTC training.
 * CPU-only; no audio upload, external API, or model weights are bundled.
 */
import { trainDh65CtcModel } from "./dh65-ctc-singing-recognizer.mjs";
import { evaluateDh74CorpusReadiness } from "./dh74-corpus-readiness-gate.mjs";

function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}

function hash32(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Reproduces the deterministic DH-65 speaker split so DH-74 audits the exact
 * partition that the trainer will create, not a separately supplied guess.
 */
export function createDh75ExpectedSplitManifest(samples, splitOptions = {}) {
  assert(splitOptions !== null && typeof splitOptions === "object" &&
    !Array.isArray(splitOptions), "SPLIT_OPTIONS_INVALID");
  const {
    seed = 6501, trainRatio = 0.7, validationRatio = 0.15
  } = splitOptions;
  assert(Array.isArray(samples) && samples.length >= 3, "SAMPLES_REQUIRED");
  const speakers = [...new Set(samples.map(sample => sample?.speakerId))];
  assert(speakers.every(id => typeof id === "string" && id.trim()),
    "SPEAKER_ID_REQUIRED");
  speakers.sort((a, b) =>
    hash32(seed + ":" + a) - hash32(seed + ":" + b) ||
    a.localeCompare(b)
  );
  assert(Number.isFinite(trainRatio) && Number.isFinite(validationRatio) &&
    trainRatio > 0 && validationRatio > 0 &&
    trainRatio + validationRatio < 1, "SPLIT_RATIOS_INVALID");
  const trainCount = Math.min(speakers.length - 2,
    Math.max(1, Math.floor(speakers.length * trainRatio)));
  const validationCount = Math.min(speakers.length - trainCount - 1,
    Math.max(1, Math.floor(speakers.length * validationRatio)));
  const speakerPartitions = {
    train: speakers.slice(0, trainCount),
    validation: speakers.slice(trainCount, trainCount + validationCount),
    test: speakers.slice(trainCount + validationCount)
  };
  const sampleIds = Object.fromEntries(
    Object.entries(speakerPartitions).map(([partition, ids]) => [
      partition,
      samples.filter(sample => ids.includes(sample.speakerId))
        .map(sample => sample.sampleId)
    ])
  );
  return {
    seed,
    speakers: speakerPartitions,
    sampleIds,
    leakageChecked: true
  };
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A failed readiness gate returns BLOCKED and never invokes the trainer.
 * The exact same split options are passed to DH-65 after the gate passes.
 */
export function trainDh75ReadyCtcModel({
  samples,
  options = {},
  readinessPolicy = {}
} = {}) {
  assert(options !== null && typeof options === "object" && !Array.isArray(options),
    "OPTIONS_INVALID");
  assert(readinessPolicy !== null && typeof readinessPolicy === "object" &&
    !Array.isArray(readinessPolicy), "READINESS_POLICY_INVALID");
  const splitOptions = {
    seed: options.split?.seed ?? 6501,
    trainRatio: options.split?.trainRatio ?? 0.7,
    validationRatio: options.split?.validationRatio ?? 0.15
  };
  const expectedSplitManifest = createDh75ExpectedSplitManifest(
    samples, splitOptions
  );
  const readiness = evaluateDh74CorpusReadiness({
    samples,
    splitManifest: expectedSplitManifest,
    minSpeakersPerPartition: readinessPolicy.minSpeakersPerPartition ?? 2,
    minSamplesPerSpeaker: readinessPolicy.minSamplesPerSpeaker ?? 2
  });
  if (readiness.status !== "READY_FOR_EXPERIMENTAL_TRAINING_ONLY") {
    return Object.freeze({
      status: "BLOCKED",
      readiness,
      modelTraining: false,
      modelInference: false,
      deployment: false
    });
  }

  const result = trainDh65CtcModel(samples, {
    ...options,
    split: splitOptions
  });
  assert(sameJson(result.splitManifest.speakers, expectedSplitManifest.speakers) &&
    sameJson(result.splitManifest.sampleIds, expectedSplitManifest.sampleIds),
  "TRAINER_SPLIT_DOES_NOT_MATCH_READINESS_AUDIT");

  return Object.freeze({
    status: "EXPERIMENTAL_TRAINING_COMPLETED",
    readiness,
    model: result.model,
    metrics: result.metrics,
    history: result.history,
    splitManifest: result.splitManifest,
    provenance: {
      ...result.provenance,
      readinessMethod: readiness.method,
      readinessStatus: readiness.status,
      rightsEvidence: readiness.rightsEvidence,
      realCorpusVerified: false
    },
    modelTraining: true,
    modelInference: true,
    deployment: false,
    limitations: [
      ...result.limitations,
      "DH-74 is a minimum corpus-diversity gate, not proof of legal rights or statistical sufficiency.",
      "The test partition is reported only after training; it must not be used for model selection or tuning.",
      "Training remains experimental until independently verified real-corpus evaluation is completed."
    ]
  });
}
