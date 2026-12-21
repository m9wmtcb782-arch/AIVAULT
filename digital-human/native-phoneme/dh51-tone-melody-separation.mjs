/**
 * DH-51 separates an externally supplied melody-pitch reference from observed vocal F0.
 * The residual is a pitch contour relative to the melody baseline; it is not itself
 * a Mandarin lexical-tone classifier. Human-reviewed syllable tone labels remain authoritative.
 */
const finite = Number.isFinite;
function assert(condition, code, Type = TypeError) {
  if (!condition) throw new TypeError(code);
}
function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function interpolateLogHz(reference, timeMs) {
  if (timeMs < reference[0].timeMs || timeMs > reference[reference.length - 1].timeMs) return null;
  let lo = 0, hi = reference.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (reference[mid].timeMs === timeMs) return reference[mid].hz;
    if (reference[mid].timeMs < timeMs) lo = mid + 1;
    else hi = mid - 1;
  }
  const left = reference[Math.max(0, hi)], right = reference[Math.min(reference.length - 1, lo)];
  if (!left || !right || right.timeMs === left.timeMs) return left?.hz ?? null;
  const ratio = (timeMs - left.timeMs) / (right.timeMs - left.timeMs);
  return Math.exp(Math.log(left.hz) + ratio * (Math.log(right.hz) - Math.log(left.hz)));
}
function summarizeContour(frames) {
  const usable = frames.filter(frame => frame.residualCents !== null);
  if (!usable.length) return { voicedFrames: 0, medianResidualCents: null, minResidualCents: null,
    maxResidualCents: null, residualSlopeCentsPerSecond: null };
  const values = usable.map(frame => frame.residualCents);
  const meanTime = usable.reduce((sum, frame) => sum + frame.timeMs, 0) / usable.length;
  const meanValue = values.reduce((sum, value) => sum + value, 0) / values.length;
  let numerator = 0, denominator = 0;
  for (const frame of usable) {
    const dt = (frame.timeMs - meanTime) / 1000;
    numerator += dt * (frame.residualCents - meanValue);
    denominator += dt * dt;
  }
  return {
    voicedFrames: usable.length,
    medianResidualCents: Number(median(values).toFixed(2)),
    minResidualCents: Number(Math.min(...values).toFixed(2)),
    maxResidualCents: Number(Math.max(...values).toFixed(2)),
    residualSlopeCentsPerSecond: denominator ? Number((numerator / denominator).toFixed(2)) : 0
  };
}
export function separateToneFromMelody({
  acousticFrames,
  melodyReference,
  syllables = [],
  minF0Confidence = 0.55
} = {}) {
  assert(Array.isArray(acousticFrames) && acousticFrames.length > 0, "ACOUSTIC_FRAMES_REQUIRED");
  assert(finite(minF0Confidence) && minF0Confidence >= 0 && minF0Confidence <= 1,
    "MIN_F0_CONFIDENCE_INVALID", RangeError);
  let previousTime = -Infinity;
  for (const frame of acousticFrames) {
    assert(frame && finite(frame.centerMs) && frame.centerMs > previousTime, "ACOUSTIC_FRAME_TIME_INVALID", RangeError);
    assert(frame.f0Hz === null || (finite(frame.f0Hz) && frame.f0Hz > 0), "F0_VALUE_INVALID");
    assert(frame.f0Confidence == null || (finite(frame.f0Confidence) && frame.f0Confidence >= 0 && frame.f0Confidence <= 1),
      "F0_CONFIDENCE_INVALID");
    previousTime = frame.centerMs;
  }
  const hasReference = Array.isArray(melodyReference) && melodyReference.length > 0;
  if (hasReference) {
    previousTime = -Infinity;
    for (const point of melodyReference) {
      assert(point && finite(point.timeMs) && point.timeMs > previousTime &&
        finite(point.hz) && point.hz > 0, "MELODY_REFERENCE_INVALID", RangeError);
      previousTime = point.timeMs;
    }
  }
  assert(Array.isArray(syllables), "SYLLABLES_ARRAY_INVALID");
  previousTime = -Infinity;
  for (const syllable of syllables) {
    assert(syllable && typeof syllable.id === "string" && syllable.id.trim() &&
      finite(syllable.startMs) && finite(syllable.endMs) &&
      syllable.startMs >= previousTime && syllable.endMs > syllable.startMs &&
      Number.isInteger(syllable.tone) && syllable.tone >= 1 && syllable.tone <= 5,
      "SYLLABLE_TONE_ANNOTATION_INVALID", RangeError);
    previousTime = syllable.endMs;
  }
  const frames = acousticFrames.map(frame => {
    const confidence = frame.f0Confidence ?? 0;
    const voiced = frame.f0Hz !== null && frame.f0Hz !== undefined &&
      frame.voiced !== false && confidence >= minF0Confidence;
    const referenceHz = hasReference ? interpolateLogHz(melodyReference, frame.centerMs) : null;
    const residualCents = voiced && referenceHz
      ? 1200 * Math.log2(frame.f0Hz / referenceHz) : null;
    return {
      timeMs: frame.centerMs,
      observedF0Hz: voiced ? frame.f0Hz : null,
      f0Confidence: confidence,
      melodyReferenceHz: referenceHz,
      residualCents: residualCents === null ? null : Number(residualCents.toFixed(2)),
      voiced,
      separationStatus: !voiced ? "UNVOICED_OR_LOW_CONFIDENCE" :
        !hasReference ? "MELODY_REFERENCE_REQUIRED" :
        referenceHz === null ? "OUTSIDE_MELODY_REFERENCE" : "RESIDUAL_AVAILABLE"
    };
  });
  const syllableContours = syllables.map(syllable => {
    const selected = frames.filter(frame => frame.timeMs >= syllable.startMs && frame.timeMs < syllable.endMs);
    return {
      syllableId: syllable.id,
      text: syllable.text ?? null,
      pinyin: syllable.pinyin ?? null,
      humanReviewedLexicalTone: syllable.tone,
      lexicalToneSource: "CALLER_SUPPLIED_HUMAN_ANNOTATION",
      ...summarizeContour(selected),
      melodyReferenceCoverage: selected.length
        ? selected.filter(frame => frame.melodyReferenceHz !== null).length / selected.length : 0
    };
  });
  return {
    schemaVersion: "1.0.0",
    method: "DH51_MELODY_REFERENCE_RELATIVE_F0_ANALYSIS",
    decomposition: hasReference ? "OBSERVED_F0 = MELODY_REFERENCE + RESIDUAL_CENTS" : "OBSERVED_F0_ONLY",
    frames,
    syllableContours,
    summary: {
      frameCount: frames.length,
      voicedFrames: frames.filter(frame => frame.voiced).length,
      residualAvailableFrames: frames.filter(frame => frame.residualCents !== null).length,
      melodyReferenceProvided: hasReference
    },
    modelTraining: false,
    modelInference: false,
    deployment: false,
    limitations: [
      "Melody reference must be supplied by a caller from a trusted score, MIDI, accompaniment tracker, or human annotation.",
      "Relative pitch residual is not a Mandarin lexical-tone prediction; tone labels are preserved from human annotation.",
      "Autocorrelation F0 may follow accompaniment or contain octave errors.",
      "No source separation, score following, automatic melody transcription, lexical-tone classifier, ASR, or singing recognition is implemented.",
      "A melody reference that already contains the singer's lexical-tone movement can remove part of the signal of interest."
    ]
  };
}
