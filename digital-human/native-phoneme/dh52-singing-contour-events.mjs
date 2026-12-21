/**
 * DH-52 extracts reviewable singing-contour descriptors from DH-51 frames.
 * It emits heuristic event candidates, never accepted labels or model predictions.
 */
const finite = Number.isFinite;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function linearSlope(points, key) {
  if (points.length < 2) return null;
  const meanT = points.reduce((s, p) => s + p.timeMs, 0) / points.length;
  const meanY = points.reduce((s, p) => s + p[key], 0) / points.length;
  let numerator = 0, denominator = 0;
  for (const p of points) {
    const dt = (p.timeMs - meanT) / 1000;
    numerator += dt * (p[key] - meanY);
    denominator += dt * dt;
  }
  return denominator ? numerator / denominator : 0;
}
function countTurningPoints(values) {
  let previousSign = 0, count = 0;
  for (let i = 1; i < values.length; i++) {
    const delta = values[i] - values[i - 1];
    const sign = Math.abs(delta) < 1e-6 ? 0 : Math.sign(delta);
    if (sign && previousSign && sign !== previousSign) count++;
    if (sign) previousSign = sign;
  }
  return count;
}
function round(value, digits = 2) {
  return value === null ? null : Number(value.toFixed(digits));
}
export function analyzeSingingContour({
  frames,
  syllables,
  noteEvents = [],
  thresholds = {}
} = {}) {
  assert(Array.isArray(frames) && frames.length > 0, "DH51_FRAMES_REQUIRED");
  assert(Array.isArray(syllables), "SYLLABLES_REQUIRED");
  assert(Array.isArray(noteEvents), "NOTE_EVENTS_ARRAY_REQUIRED");
  const config = {
    minVoicedCoverage: thresholds.minVoicedCoverage ?? 0.6,
    sustainMinDurationMs: thresholds.sustainMinDurationMs ?? 180,
    sustainMaxRangeCents: thresholds.sustainMaxRangeCents ?? 45,
    glideMinSlopeCentsPerSecond: thresholds.glideMinSlopeCentsPerSecond ?? 180,
    vibratoMinTurningPoints: thresholds.vibratoMinTurningPoints ?? 3,
    vibratoMinRangeCents: thresholds.vibratoMinRangeCents ?? 35,
    ...thresholds
  };
  for (const [key, value] of Object.entries(config)) {
    assert(finite(value) && value >= 0, "THRESHOLD_INVALID:" + key);
  }
  assert(config.minVoicedCoverage <= 1, "VOICED_COVERAGE_THRESHOLD_INVALID");
  let previousTime = -Infinity;
  for (const frame of frames) {
    assert(frame && finite(frame.timeMs) && frame.timeMs > previousTime, "FRAME_TIME_INVALID");
    assert(frame.observedF0Hz === null || frame.observedF0Hz === undefined ||
      (finite(frame.observedF0Hz) && frame.observedF0Hz > 0), "OBSERVED_F0_INVALID");
    assert(frame.residualCents === null || frame.residualCents === undefined ||
      finite(frame.residualCents), "RESIDUAL_CENTS_INVALID");
    assert(frame.f0Confidence === undefined ||
      (finite(frame.f0Confidence) && frame.f0Confidence >= 0 && frame.f0Confidence <= 1),
      "F0_CONFIDENCE_INVALID");
    previousTime = frame.timeMs;
  }
  previousTime = -Infinity;
  for (const syllable of syllables) {
    assert(syllable && typeof syllable.id === "string" && syllable.id.trim() &&
      finite(syllable.startMs) && finite(syllable.endMs) &&
      syllable.startMs >= previousTime && syllable.endMs > syllable.startMs,
      "SYLLABLE_INTERVAL_INVALID");
    previousTime = syllable.endMs;
  }
  let previousNoteEnd = new Map();
  const syllableById = new Map(syllables.map(item => [item.id, item]));
  for (const note of noteEvents) {
    const owner = note && syllableById.get(note.syllableId);
    assert(note && owner && finite(note.startMs) && finite(note.endMs) &&
      note.startMs >= owner.startMs && note.endMs <= owner.endMs &&
      note.endMs > note.startMs &&
      finite(note.midiNote) && note.midiNote >= 0 && note.midiNote <= 127,
      "NOTE_EVENT_INVALID");
    assert(note.startMs >= (previousNoteEnd.get(note.syllableId) ?? -Infinity),
      "NOTE_EVENT_ORDER_INVALID");
    previousNoteEnd.set(note.syllableId, note.endMs);
  }
  const results = syllables.map(syllable => {
    const all = frames.filter(frame => frame.timeMs >= syllable.startMs && frame.timeMs < syllable.endMs);
    const voiced = all.filter(frame => frame.observedF0Hz > 0 &&
      (frame.f0Confidence === undefined || frame.f0Confidence >= 0.55));
    const residual = voiced.filter(frame => finite(frame.residualCents));
    const durationMs = syllable.endMs - syllable.startMs;
    const coverage = all.length ? voiced.length / all.length : 0;
    const residualValues = residual.map(frame => frame.residualCents);
    const range = residualValues.length
      ? Math.max(...residualValues) - Math.min(...residualValues) : null;
    const slope = linearSlope(residual, "residualCents");
    const turns = countTurningPoints(residualValues);
    const localNotes = noteEvents.filter(note => note.syllableId === syllable.id);
    const uniqueNotes = [...new Set(localNotes.map(note => note.midiNote))];
    const candidates = [];
    const adequate = all.length >= 3 && coverage >= config.minVoicedCoverage;
    if (adequate && durationMs >= config.sustainMinDurationMs &&
      range !== null && range <= config.sustainMaxRangeCents) {
      candidates.push({ type: "sustain_like", status: "REVIEW_REQUIRED",
        reason: "Long syllable interval with a narrow melody-relative pitch residual." });
    }
    if (adequate && slope !== null &&
      Math.abs(slope) >= config.glideMinSlopeCentsPerSecond) {
      candidates.push({ type: "glide_like", status: "REVIEW_REQUIRED",
        reason: "Strong linear trend in melody-relative pitch residual." });
    }
    if (adequate && turns >= config.vibratoMinTurningPoints &&
      range !== null && range >= config.vibratoMinRangeCents) {
      candidates.push({ type: "vibrato_like", status: "REVIEW_REQUIRED",
        reason: "Repeated residual contour direction changes; accompaniment and F0 errors can mimic this." });
    }
    if (uniqueNotes.length >= 2) {
      candidates.push({ type: "multi_note_syllable_candidate", status: "REVIEW_REQUIRED",
        reason: "Caller supplied multiple distinct note events within one syllable." });
    }
    return {
      syllableId: syllable.id,
      startMs: syllable.startMs,
      endMs: syllable.endMs,
      durationMs,
      frameCount: all.length,
      voicedCoverage: round(coverage, 3),
      residualPitch: {
        medianCents: round(median(residualValues)),
        rangeCents: round(range),
        slopeCentsPerSecond: round(slope),
        turningPoints: turns
      },
      callerNoteEvents: localNotes.length,
      distinctCallerNotes: uniqueNotes.length,
      candidates,
      accepted: false
    };
  });
  return {
    schemaVersion: "1.0.0",
    method: "DH52_REVIEWABLE_SINGING_CONTOUR_HEURISTICS",
    syllables: results,
    summary: {
      syllableCount: results.length,
      candidateCount: results.reduce((sum, item) => sum + item.candidates.length, 0),
      acceptedCount: 0
    },
    modelTraining: false,
    modelInference: false,
    deployment: false,
    limitations: [
      "Candidates are hand-thresholded descriptors, not trained classifications.",
      "Vibrato-like contours may be caused by accompaniment leakage, F0 octave errors, or pitch-tracking artifacts.",
      "Melisma candidates require caller-supplied note events; this module does not transcribe notes.",
      "A single melody-relative residual contour cannot independently identify lexical tone.",
      "All candidates require human review before use in training or lip-sync timing."
    ]
  };
}
