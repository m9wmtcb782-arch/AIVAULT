/**
 * DH-75 CPU inference adapter for AIVAULT-owned DH-48 phoneme checkpoints.
 *
 * Consumes DH-42 log-Mel frames, reproduces DH-49 temporal context, verifies
 * the DH-48 checkpoint digest, and emits frame-wise phone/tone posteriors.
 * No third-party weights, network access, or paid services.
 */
const finite = Number.isFinite;
const SHA256 = /^[a-f0-9]{64}$/i;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function assert(condition, code, Type = TypeError) {
  if (!condition) throw new Type(code);
}

function softmax(logits) {
  const max = Math.max(...logits);
  const exps = logits.map(value => Math.exp(value - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map(value => value / sum);
}

async function sha256Hex(bytes) {
  assert(globalThis.crypto?.subtle, "WEB_CRYPTO_SHA256_UNAVAILABLE");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

export async function verifyDh64Checkpoint(checkpoint) {
  assert(checkpoint && checkpoint.schemaVersion === "1.0.0" &&
    checkpoint.integrity === "SHA256_OF_CANONICAL_PAYLOAD" &&
    SHA256.test(checkpoint.checkpointSha256 || ""), "CHECKPOINT_ENVELOPE_INVALID");
  const { checkpointSha256, integrity, ...payload } = checkpoint;
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const actualSha256 = await sha256Hex(bytes);
  return {
    valid: actualSha256 === checkpointSha256.toLowerCase(),
    expectedSha256: checkpointSha256.toLowerCase(),
    actualSha256
  };
}

function validateCheckpointModel(checkpoint) {
  const model = checkpoint?.model;
  assert(model?.architecture === "AIVAULT_DH48_FRAME_MLP_V1", "DH48_MODEL_REQUIRED");
  assert(Number.isInteger(model.inputDim) && model.inputDim >= 8 && model.inputDim <= 2048,
    "MODEL_INPUT_DIM_INVALID");
  assert(Number.isInteger(model.hiddenSize) && model.hiddenSize >= 4 && model.hiddenSize <= 256,
    "MODEL_HIDDEN_SIZE_INVALID");
  assert(Number.isInteger(model.phoneCount) && model.phoneCount >= 2 && model.phoneCount <= 256,
    "MODEL_PHONE_COUNT_INVALID");
  assert(Array.isArray(model.phoneInventory) && model.phoneInventory.length === model.phoneCount &&
    model.phoneInventory.every(phone => typeof phone === "string" && phone.trim()) &&
    new Set(model.phoneInventory).size === model.phoneInventory.length, "MODEL_PHONE_INVENTORY_INVALID");
  const { inputDim, hiddenSize, phoneCount } = model;
  const matrix = (value, rows, cols) => Array.isArray(value) && value.length === rows &&
    value.every(row => Array.isArray(row) && row.length === cols && row.every(finite));
  const vector = (value, length) => Array.isArray(value) && value.length === length && value.every(finite);
  assert(matrix(model.w1, hiddenSize, inputDim) && vector(model.b1, hiddenSize),
    "MODEL_HIDDEN_LAYER_SHAPE_INVALID");
  assert(matrix(model.wPhone, phoneCount, hiddenSize) && vector(model.bPhone, phoneCount),
    "MODEL_PHONE_HEAD_SHAPE_INVALID");
  assert(matrix(model.wTone, 5, hiddenSize) && vector(model.bTone, 5),
    "MODEL_TONE_HEAD_SHAPE_INVALID");
  assert(model.normalization && vector(model.normalization.mean, inputDim) &&
    vector(model.normalization.scale, inputDim) &&
    model.normalization.scale.every(value => value > 0), "MODEL_NORMALIZATION_INVALID");
  return model;
}

function buildContextFrames(spectrum, featureContract) {
  assert(spectrum?.method === "CPU_STFT_MEL_AUTOCORRELATION" &&
    Array.isArray(spectrum.frames) && spectrum.frames.length > 0,
  "DH42_SPECTRUM_RESULT_REQUIRED");
  assert(spectrum.frames.length <= 6000, "FRAME_COUNT_LIMIT_EXCEEDED");
  assert(featureContract && typeof featureContract === "object", "FEATURE_CONTRACT_REQUIRED");
  const { baseMelBins, contextRadius, edgeMode, frameMs, hopMs, sampleRate } = featureContract;
  assert(Number.isInteger(baseMelBins) && baseMelBins >= 8 && baseMelBins <= 128,
    "BASE_MEL_BINS_INVALID");
  assert(Number.isInteger(contextRadius) && contextRadius >= 1 && contextRadius <= 10,
    "CONTEXT_RADIUS_INVALID");
  assert(["replicate", "zero"].includes(edgeMode), "CONTEXT_EDGE_MODE_INVALID");
  assert(spectrum.melBins === baseMelBins && spectrum.frameMs === frameMs &&
    spectrum.hopMs === hopMs && spectrum.sampleRate === sampleRate,
  "DH42_FEATURE_CONTRACT_MISMATCH");
  assert(spectrum.frames.length >= 1, "SPECTRUM_FRAMES_REQUIRED");
  const expectedDimension = baseMelBins * (contextRadius * 2 + 1);
  const frames = spectrum.frames.map((frame, index) => {
    assert(Array.isArray(frame.mel) && frame.mel.length === baseMelBins &&
      frame.mel.every(finite), "DH42_MEL_FRAME_INVALID:" + index);
    assert(finite(frame.centerMs) && (index === 0 ||
      frame.centerMs > spectrum.frames[index - 1].centerMs),
    "DH42_FRAME_TIMES_INVALID");
    const features = [];
    for (let offset = -contextRadius; offset <= contextRadius; offset++) {
      let sourceIndex = index + offset;
      if (sourceIndex < 0 || sourceIndex >= spectrum.frames.length) {
        if (edgeMode === "replicate") {
          sourceIndex = Math.max(0, Math.min(spectrum.frames.length - 1, sourceIndex));
          features.push(...spectrum.frames[sourceIndex].mel);
        } else {
          features.push(...new Array(baseMelBins).fill(0));
        }
      } else {
        features.push(...spectrum.frames[sourceIndex].mel);
      }
    }
    assert(features.length === expectedDimension, "CONTEXT_FEATURE_DIMENSION_INVALID");
    return { timeMs: frame.centerMs, features };
  });
  return { frames, expectedDimension };
}

function predictFrame(features, model) {
  const normalized = features.map((value, index) =>
    clamp((value - model.normalization.mean[index]) /
      model.normalization.scale[index], -8, 8));
  const hidden = model.w1.map((weights, index) =>
    Math.max(0, weights.reduce((sum, weight, j) =>
      sum + weight * normalized[j], model.b1[index])));
  const phoneProbabilities = softmax(model.wPhone.map((weights, index) =>
    weights.reduce((sum, weight, j) => sum + weight * hidden[j], model.bPhone[index])));
  const toneProbabilities = softmax(model.wTone.map((weights, index) =>
    weights.reduce((sum, weight, j) => sum + weight * hidden[j], model.bTone[index])));
  let phoneId = 0, toneId = 0;
  for (let i = 1; i < phoneProbabilities.length; i++) {
    if (phoneProbabilities[i] > phoneProbabilities[phoneId]) phoneId = i;
  }
  for (let i = 1; i < toneProbabilities.length; i++) {
    if (toneProbabilities[i] > toneProbabilities[toneId]) toneId = i;
  }
  return {
    phoneId,
    phone: model.phoneInventory[phoneId],
    phoneConfidence: phoneProbabilities[phoneId],
    phoneProbabilities,
    tone: toneId + 1,
    toneConfidence: toneProbabilities[toneId],
    toneProbabilities
  };
}

/**
 * @param {object} input
 * @param {object} input.spectrum - DH-42 analyzeSpectrum result from decoded mono PCM
 * @param {object} input.checkpoint - verified-format DH-48 checkpoint envelope
 * @param {object} input.featureContract - exact DH-42/DH-49 training feature contract
 * @param {string} input.sourceAudioSha256 - SHA-256 of the original audio file
 */
export async function runDh64AcousticPosterior({
  spectrum,
  checkpoint,
  featureContract,
  sourceAudioSha256
} = {}) {
  assert(SHA256.test(sourceAudioSha256 || ""), "SOURCE_AUDIO_SHA256_REQUIRED");
  const integrity = await verifyDh64Checkpoint(checkpoint);
  assert(integrity.valid, "CHECKPOINT_SHA256_MISMATCH");
  const model = validateCheckpointModel(checkpoint);
  const context = buildContextFrames(spectrum, featureContract);
  assert(context.expectedDimension === model.inputDim, "MODEL_FEATURE_DIMENSION_MISMATCH");
  const estimatedMacs = context.frames.length * model.hiddenSize *
    (model.inputDim + model.phoneCount + 5);
  assert(estimatedMacs <= 80_000_000, "INFERENCE_COMPUTE_BUDGET_EXCEEDED");

  const predictions = context.frames.map(frame => predictFrame(frame.features, model));
  const frameProbabilities = predictions.map(result => result.phoneProbabilities);
  const toneProbabilities = predictions.map(result => result.toneProbabilities);
  const realCorpusVerified = checkpoint.provenance?.realCorpusVerified === true;

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH75_DH48_CPU_MLP_FRAME_POSTERIORS",
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    durationMs: spectrum.durationMs,
    hopMs: spectrum.hopMs,
    phoneInventory: model.phoneInventory.slice(),
    frameTimesMs: context.frames.map(frame => frame.timeMs),
    frameProbabilities,
    toneProbabilities,
    predictions: predictions.map(({ phoneId, phone, phoneConfidence, tone, toneConfidence }) =>
      ({ phoneId, phone, phoneConfidence, tone, toneConfidence })),
    checkpointSha256: integrity.actualSha256,
    modelArchitecture: model.architecture,
    modelInputDim: model.inputDim,
    temporalContext: {
      baseMelBins: featureContract.baseMelBins,
      radius: featureContract.contextRadius,
      frameCount: featureContract.contextRadius * 2 + 1,
      edgeMode: featureContract.edgeMode
    },
    summary: {
      frameCount: predictions.length,
      phoneCount: model.phoneCount,
      meanTopPhoneConfidence: predictions.reduce((sum, item) =>
        sum + item.phoneConfidence, 0) / predictions.length
    },
    inferenceStatus: realCorpusVerified ? "MODEL_CORPUS_VERIFIED_BY_CALLER" : "REAL_CORPUS_NOT_VERIFIED",
    requiresHumanReview: true,
    modelInference: true,
    uploaded: false,
    limitations: [
      "This runs the existing DH-48 frame MLP; it does not train weights or recognize lyric text.",
      "The DH-48 baseline was not designed or evaluated for singing; frame probabilities may be unreliable on vocals with accompaniment.",
      "The caller must supply the exact feature contract used during training; DH-48 checkpoints do not currently embed the full DH-42/DH-49 feature specification.",
      "The checkpoint digest detects accidental payload changes but does not prove corpus rights, provenance, or model accuracy.",
      "Every frame posterior and downstream DH-74 alignment requires human review until a real, held-out singing corpus has been evaluated."
    ]
  });
}
