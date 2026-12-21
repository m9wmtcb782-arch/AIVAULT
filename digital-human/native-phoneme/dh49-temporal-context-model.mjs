/**
 * DH-49 temporal-context phoneme model.
 * Builds centered log-Mel context windows and trains the owned DH-48 CPU MLP.
 * This is context-window modeling, not an RNN/Transformer or sequence decoder.
 */
import { trainCpuPhonemeModel, predictPhonemeFrame } from "./dh48-cpu-phoneme-trainer.mjs";

function assert(condition, code, Type = TypeError) {
  if (!condition) throw new Type(code);
}
function validateWindowSize(value) {
  assert(Number.isInteger(value) && value >= 3 && value <=  nine() && value % 2 === 1,
    "CONTEXT_WINDOW_MUST_BE_ODD_3_TO_9", RangeError);
  return value;
}
function nine() { return 9; }

export function buildTemporalContextSamples(compiledSamples, { contextFrames = 5 } = {}) {
  const window = validateWindowSize(contextFrames);
  assert(Array.isArray(compiledSamples) && compiledSamples.length >= 3, "COMPILED_SAMPLES_REQUIRED");
  const radius = Math.floor(window / 2);
  return compiledSamples.map(sample => {
    assert(sample && Array.isArray(sample.frames) && sample.frames.length > 0, "TRAINING_FRAMES_REQUIRED");
    const dimension = sample.featureSpec?.dimension;
    assert(Number.isInteger(dimension) && dimension >= 8, "FEATURE_SPEC_INVALID");
    let previousTime = -Infinity;
    for (const frame of sample.frames) {
      assert(Array.isArray(frame.features) && frame.features.length === dimension &&
        frame.features.every(Number.isFinite), "FEATURE_VECTOR_INVALID");
      if (frame.timeMs !== undefined) {
        assert(Number.isFinite(frame.timeMs) && frame.timeMs > previousTime,
          "FRAME_TIMESTAMPS_NOT_STRICTLY_INCREASING", RangeError);
        previousTime = frame.timeMs;
      }
    }
    const frames = sample.frames.map((frame, index) => {
      const features = [];
      for (let offset = -radius; offset <= radius; offset++) {
        const sourceIndex = Math.max(0, Math.min(sample.frames.length - 1, index + offset));
        features.push(...sample.frames[sourceIndex].features);
      }
      return { ...frame, features };
    });
    const featureSpec = { ...sample.featureSpec, dimension: dimension * window };
    // The flattened context dimension is not the original Mel-bin count.
    delete featureSpec.melBins;
    return { ...sample, featureSpec, frames };
  });
}

export function trainTemporalContextModel(compiledSamples, options = {}) {
  const contextFrames = validateWindowSize(options.contextFrames ?? 5);
  const preparedSamples = buildTemporalContextSamples(compiledSamples, { contextFrames });
  const training = trainCpuPhonemeModel(preparedSamples, options);
  return {
    architecture: "AIVAULT_DH49_CONTEXT_WINDOW_MLP_V1",
    contextFrames,
    contextRadius: Math.floor(contextFrames / 2),
    baseFeatureDimension: compiledSamples[0].featureSpec.dimension,
    baseModel: training.model,
    metrics: training.metrics,
    history: training.history,
    splitManifest: training.splitManifest,
    provenance: training.provenance,
    modelTraining: true,
    modelInference: true,
    deployment: false,
    limitations: [
      "Uses a centered fixed-width context window around each frame.",
      "This is not a recurrent network, Transformer, CTC decoder, or Viterbi sequence model.",
      "Frame boundaries are padded by repeating the nearest edge frame.",
      "Synthetic data metrics do not establish real speech or singing accuracy.",
      "The DH-47 rights and consent fields remain declarations requiring independent review."
    ]
  };
}

export function predictTemporalSequence(featureFrames, model) {
  assert(model?.architecture === "AIVAULT_DH49_CONTEXT_WINDOW_MLP_V1", "DH49_MODEL_REQUIRED");
  assert(Array.isArray(featureFrames) && featureFrames.length > 0, "FEATURE_SEQUENCE_REQUIRED");
  const dimension = model.baseFeatureDimension;
  for (const frame of featureFrames) {
    assert(Array.isArray(frame) && frame.length === dimension && frame.every(Number.isFinite),
      "FEATURE_VECTOR_INVALID");
  }
  const radius = model.contextRadius;
  return featureFrames.map((_, index) => {
    const context = [];
    for (let offset = -radius; offset <= radius; offset++) {
      const sourceIndex = Math.max(0, Math.min(featureFrames.length - 1, index + offset));
      context.push(...featureFrames[sourceIndex]);
    }
    return predictPhonemeFrame(context, model.baseModel);
  });
}
