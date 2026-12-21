/**
 * DH-48 — Frame-to-phone sequence decoder.
 * Collapses adjacent DH-46 frame predictions into timestamped phone/pause segments.
 * Boundaries derive from measured frame centers and DH-42 hop interval.
 * Low-confidence and short segments are retained for review, never silently dropped.
 */
const finite = Number.isFinite;
const SHA256 = /^[a-f0-9]{64}$/i;

function validateInputs(inference, acoustic, options) {
  if (!inference || inference.schema !== "aivault.dh46.acoustic-inference.v1" ||
      !Array.isArray(inference.frames)) throw new TypeError("DH48_DH46_INFERENCE_REQUIRED");
  if (!acoustic || !Array.isArray(acoustic.frames) ||
      !Number.isFinite(acoustic.durationMs) || acoustic.durationMs <= 0 ||
      !Number.isFinite(acoustic.hopMs) || acoustic.hopMs <= 0) {
    throw new TypeError("DH48_DH42_TIMELINE_REQUIRED");
  }
  if (inference.frames.length !== acoustic.frames.length) throw new RangeError("DH48_FRAME_COUNT_MISMATCH");
  if (!finite(options.minConfidence) || options.minConfidence < 0 || options.minConfidence > 1) {
    throw new RangeError("DH48_MIN_CONFIDENCE_INVALID");
  }
  if (!finite(options.minSegmentMs) || options.minSegmentMs < 0) {
    throw new RangeError("DH48_MIN_SEGMENT_MS_INVALID");
  }
  if (!Array.isArray(options.pauseLabels) || options.pauseLabels.some(x => typeof x !== "string" || !x)) {
    throw new TypeError("DH48_PAUSE_LABELS_INVALID");
  }
  if (options.sourceAudioSha256 != null && !SHA256.test(options.sourceAudioSha256)) {
    throw new TypeError("DH48_SOURCE_AUDIO_SHA256_INVALID");
  }
  if (options.modelSha256 != null && !SHA256.test(options.modelSha256)) {
    throw new TypeError("DH48_MODEL_SHA256_INVALID");
  }
  let previous = -Infinity;
  for (let i = 0; i < acoustic.frames.length; i++) {
    const center = acoustic.frames[i]?.centerMs;
    const prediction = inference.frames[i];
    if (!finite(center) || center < 0 || center > acoustic.durationMs || center <= previous) {
      throw new RangeError("DH48_FRAME_TIMELINE_INVALID");
    }
    previous = center;
    if (!prediction || prediction.frameIndex !== i || prediction.centerMs !== center ||
        typeof prediction.label !== "string" || !prediction.label ||
        !finite(prediction.confidence) || prediction.confidence < 0 || prediction.confidence > 1) {
      throw new TypeError("DH48_PREDICTION_INVALID_" + i);
    }
  }
}

function boundary(center, offset, durationMs) {
  return Math.max(0, Math.min(durationMs, center + offset));
}

export function decodeDH48Sequence(inference, acoustic, options = {}) {
  const config = {
    minConfidence: options.minConfidence ?? 0.35,
    minSegmentMs: options.minSegmentMs ?? 20,
    pauseLabels: options.pauseLabels ?? ["sil", "sp", "pause", "<sil>", "<pause>"],
    sourceAudioSha256: options.sourceAudioSha256 ?? acoustic?.sourceAudioSha256 ?? null,
    modelSha256: options.modelSha256 ?? null
  };
  validateInputs(inference, acoustic, config);
  const frames = inference.frames;
  if (!frames.length) return {
    schema: "aivault.dh48.phone-sequence.v1", engine: "AIVAULT_DH48_CPU_SEQUENCE_DECODER",
    segments: [], frameCount: 0, status: "NO_FRAMES",
    sourceAudioSha256: config.sourceAudioSha256, modelSha256: config.modelSha256,
    confidenceNote: "DH46 softmax scores are uncalibrated raw scores."
  };

  const halfHop = acoustic.hopMs / 2;
  const runs = [];
  let current = null;
  const flush = () => { if (current) runs.push(current); current = null; };
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const start = boundary(frame.centerMs, -halfHop, acoustic.durationMs);
    const end = boundary(frame.centerMs, halfHop, acoustic.durationMs);
    const gap = i > 0 ? frame.centerMs - frames[i - 1].centerMs : acoustic.hopMs;
    const discontinuity = i > 0 && gap > acoustic.hopMs * 1.5;
    const review = frame.confidence < config.minConfidence;
    const label = review ? "REQUIRES_REVIEW" : frame.label;
    if (discontinuity) flush();
    if (!current || current.label !== label || current.originalLabel !== frame.label ||
        current.lastFrameIndex !== i - 1) {
      flush();
      current = { label, originalLabel: frame.label, startMs: start, endMs: end,
        frameCount: 1, firstFrameIndex: i, lastFrameIndex: i,
        confidenceSum: frame.confidence, minConfidence: frame.confidence, reviewRequired: review };
    } else {
      current.endMs = end;
      current.frameCount++;
      current.lastFrameIndex = i;
      current.confidenceSum += frame.confidence;
      current.minConfidence = Math.min(current.minConfidence, frame.confidence);
      current.reviewRequired ||= review;
    }
  }
  flush();

  const segments = runs.map((run, index) => {
    const durationMs = Math.max(0, run.endMs - run.startMs);
    const pause = !run.reviewRequired && config.pauseLabels.includes(run.originalLabel);
    const short = durationMs < config.minSegmentMs;
    return {
      segmentIndex: index,
      type: pause ? "pause" : "phone",
      label: run.reviewRequired ? "REQUIRES_REVIEW" : run.originalLabel,
      ...(run.reviewRequired ? { candidateLabel: run.originalLabel } : {}),
      startMs: Number(run.startMs.toFixed(3)),
      endMs: Number(run.endMs.toFixed(3)),
      durationMs: Number(durationMs.toFixed(3)),
      frameCount: run.frameCount,
      firstFrameIndex: run.firstFrameIndex,
      lastFrameIndex: run.lastFrameIndex,
      confidenceMean: Number((run.confidenceSum / run.frameCount).toFixed(6)),
      confidenceMin: Number(run.minConfidence.toFixed(6)),
      status: run.reviewRequired || short ? "REQUIRES_REVIEW" : "DECODED"
    };
  });
  return {
    schema: "aivault.dh48.phone-sequence.v1",
    engine: "AIVAULT_DH48_CPU_SEQUENCE_DECODER",
    segments, frameCount: frames.length, segmentCount: segments.length,
    pauseCount: segments.filter(x => x.type === "pause").length,
    reviewCount: segments.filter(x => x.status === "REQUIRES_REVIEW").length,
    status: segments.some(x => x.status === "REQUIRES_REVIEW") ? "REQUIRES_REVIEW" : "DECODED",
    sourceAudioSha256: config.sourceAudioSha256, modelSha256: config.modelSha256,
    boundaryMethod: "MEASURED_FRAME_CENTERS_PLUS_HALF_HOP_CLAMPED_TO_AUDIO_DURATION",
    confidenceNote: "DH46 softmax scores are uncalibrated raw scores; thresholds are review controls, not calibrated probabilities."
  };
}
