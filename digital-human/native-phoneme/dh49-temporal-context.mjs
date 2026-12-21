/**
 * DH-49 temporal-context compiler.
 * Builds per-frame log-Mel context windows without crossing recording boundaries.
 * The output remains compatible with the DH-48 CPU trainer.
 */
const finite = Number.isFinite;
function assert(condition, code, Type = TypeError) {
  if (!condition) throw new Type(code);
}

export function buildTemporalContextSamples(compiledSamples, {
  radius = 3,
  edgeMode = "replicate"
} = {}) {
  assert(Array.isArray(compiledSamples) && compiledSamples.length >= 3,
    "AT_LEAST_THREE_COMPILED_SAMPLES_REQUIRED");
  assert(Number.isInteger(radius) && radius >= 1 && radius <= 10,
    "CONTEXT_RADIUS_INVALID", RangeError);
  assert(["replicate", "zero"].includes(edgeMode), "EDGE_MODE_INVALID");

  const sampleIds = new Set();
  return compiledSamples.map(sample => {
    assert(sample && sample.schemaVersion === "1.0.0", "COMPILED_SAMPLE_SCHEMA_INVALID");
    assert(sample.modelTraining === false && sample.audioUploaded === false,
      "UNEXPECTED_COMPILER_FLAGS");
    assert(sample.rightsGate === "PASSED_DECLARATIONS_ONLY" &&
      sample.annotationGate === "APPROVED_HUMAN_ANNOTATION", "TRAINING_GATES_NOT_PASSED");
    assert(typeof sample.sampleId === "string" && sample.sampleId.trim(), "SAMPLE_ID_REQUIRED");
    assert(!sampleIds.has(sample.sampleId), "DUPLICATE_SAMPLE_ID");
    sampleIds.add(sample.sampleId);
    assert(Array.isArray(sample.frames) && sample.frames.length > 0, "TRAINING_FRAMES_REQUIRED");
    const dimension = sample.featureSpec?.dimension;
    assert(Number.isInteger(dimension) && dimension >= 8 &&
      sample.featureSpec?.type === "LOG_MEL", "FEATURE_SPEC_INVALID");
    let previousTime = -Infinity;
    for (const frame of sample.frames) {
      assert(Number.isFinite(frame.timeMs) && frame.timeMs > previousTime,
        "FRAME_TIMESTAMPS_NOT_STRICTLY_INCREASING");
      previousTime = frame.timeMs;
      assert(Array.isArray(frame.features) && frame.features.length === dimension &&
        frame.features.every(finite), "FEATURE_VECTOR_INVALID");
      assert(Number.isInteger(frame.target?.phoneId) && frame.target.phoneId >= 0 &&
        frame.target.phoneId < sample.phoneInventory?.length, "PHONE_TARGET_INVALID");
      assert(Number.isInteger(frame.target?.tone) && frame.target.tone >= 1 &&
        frame.target.tone <= 5, "TONE_TARGET_INVALID");
    }

    const frames = sample.frames.map((frame, index) => {
      const context = [];
      for (let offset = -radius; offset <= radius; offset++) {
        let sourceIndex = index + offset;
        if (sourceIndex < 0 || sourceIndex >= sample.frames.length) {
          if (edgeMode === "replicate") {
            sourceIndex = Math.max(0, Math.min(sample.frames.length - 1, sourceIndex));
            context.push(...sample.frames[sourceIndex].features);
          } else {
            context.push(...new Array(dimension).fill(0));
          }
        } else {
          context.push(...sample.frames[sourceIndex].features);
        }
      }
      return {
        timeMs: frame.timeMs,
        features: context,
        target: { ...frame.target },
        contextStartOffset: -radius,
        contextEndOffset: radius
      };
    });

    return {
      ...sample,
      featureSpec: {
        ...sample.featureSpec,
        type: "LOG_MEL",
        dimension: dimension * (radius * 2 + 1),
        melBins: dimension * (radius * 2 + 1),
        baseMelBins: dimension,
        contextRadius: radius,
        contextFrameCount: radius * 2 + 1,
        edgeMode
      },
      frames,
      temporalContext: {
        method: "DH49_FIXED_LOG_MEL_CONTEXT_WINDOW",
        radius,
        frameCount: radius * 2 + 1,
        edgeMode,
        crossesRecordingBoundary: false
      },
      modelTraining: false,
      modelInference: false,
      audioUploaded: false
    };
  });
}
