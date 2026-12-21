/**
 * DH-54 estimates reviewable note-region candidates from DH-42 CPU acoustic frames.
 * It is a deterministic pitch-contour segmenter, not a trained transcription model.
 */
const finite = Number.isFinite;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}
function hzToMidi(hz, a4 = 440) {
  return 69 + 12 * Math.log2(hz / a4);
}
function midiName(midi) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const rounded = Math.round(midi);
  return names[((rounded % 12) + 12) % 12] + (Math.floor(rounded / 12) - 1);
}
function medianFilter(values, radius = 1) {
  return values.map((_, index) => median(values.slice(
    Math.max(0, index - radius), Math.min(values.length, index + radius + 1)
  )));
}
function slopePerSecond(points) {
  if (points.length < 2) return null;
  const meanT = mean(points.map(point => point.timeMs));
  const meanY = mean(points.map(point => point.midi));
  let numerator = 0, denominator = 0;
  for (const point of points) {
    const dt = (point.timeMs - meanT) / 1000;
    numerator += dt * (point.midi - meanY);
    denominator += dt * dt;
  }
  return denominator ? numerator / denominator : 0;
}
function robustOnsetThreshold(values, multiplier, floor) {
  if (!values.length) return Infinity;
  const center = median(values);
  const mad = median(values.map(value => Math.abs(value - center))) ?? 0;
  return Math.max(floor, center + multiplier * 1.4826 * mad);
}
function summarizeRegion(region, config) {
  const midiValues = region.map(point => point.midi);
  const centerMidi = median(midiValues);
  const spreadCents = (Math.max(...midiValues) - Math.min(...midiValues)) * 100;
  const durationMs = Math.max(config.hopMs, region[region.length - 1].timeMs -
    region[0].timeMs + config.hopMs);
  const slope = slopePerSecond(region);
  const confidence = mean(region.map(point => point.confidence));
  const noteNumber = Math.round(centerMidi);
  return {
    startMs: Math.max(0, Number((region[0].timeMs - config.hopMs / 2).toFixed(3))),
    endMs: Number((region[region.length - 1].timeMs + config.hopMs / 2).toFixed(3)),
    durationMs: Number(durationMs.toFixed(3)),
    midiNote: noteNumber,
    noteName: midiName(centerMidi),
    estimatedMidiFloat: Number(centerMidi.toFixed(3)),
    medianF0Hz: Number((config.a4Hz * 2 ** ((centerMidi - 69) / 12)).toFixed(2)),
    pitchRangeCents: Number(spreadCents.toFixed(2)),
    pitchSlopeSemitonesPerSecond: slope === null ? null : Number(slope.toFixed(3)),
    meanF0Confidence: Number(confidence.toFixed(4)),
    frameCount: region.length,
    status: "REVIEW_REQUIRED",
    accepted: false,
    eventType: slope !== null && Math.abs(slope) >= config.glideSlopeThreshold
      ? "pitch_region_glide_like" : "stable_note_candidate"
  };
}
function segmentVoicedRun(points, config) {
  if (points.length < config.minFrames) return [];
  const smooth = medianFilter(points.map(point => point.midi));
  const prepared = points.map((point, index) => ({ ...point, midi: smooth[index] }));
  const segments = [];
  let current = [prepared[0]], pending = [];
  for (let i = 1; i < prepared.length; i++) {
    const point = prepared[i];
    const anchor = median(current.map(item => item.midi));
    if (Math.abs(point.midi - anchor) * 100 < config.transitionCents) {
      if (pending.length) current.push(...pending);
      pending = [];
      current.push(point);
      continue;
    }
    pending.push(point);
    if (pending.length >= config.transitionConfirmFrames) {
      const pendingMedian = median(pending.map(item => item.midi));
      const consistent = pending.every(item =>
        Math.abs(item.midi - pendingMedian) * 100 <= config.transitionToleranceCents);
      if (consistent && Math.abs(pendingMedian - anchor) * 100 >= config.transitionCents) {
        if (current.length >= config.minFrames) segments.push(current);
        current = pending;
        pending = [];
      } else if (!consistent) {
        current.push(pending.shift());
      } else {
        current.push(...pending);
        pending = [];
      }
    }
  }
  current.push(...pending);
  if (current.length >= config.minFrames) segments.push(current);
  return segments.filter(segment => {
    const duration = (segment[segment.length - 1].timeMs - segment[0].timeMs) + config.hopMs;
    return duration >= config.minDurationMs;
  }).map(segment => summarizeRegion(segment, config));
}
export function estimateSungNoteTimeline({
  acousticAnalysis,
  thresholds = {}
} = {}) {
  assert(acousticAnalysis && acousticAnalysis.method === "CPU_STFT_MEL_AUTOCORRELATION",
    "DH42_ACOUSTIC_ANALYSIS_REQUIRED");
  assert(Array.isArray(acousticAnalysis.frames), "DH42_FRAMES_REQUIRED");
  assert(acousticAnalysis.frames.length > 0, "DH42_FRAMES_EMPTY");
  const config = {
    a4Hz: thresholds.a4Hz ?? 440,
    minF0Confidence: thresholds.minF0Confidence ?? 0.6,
    transitionCents: thresholds.transitionCents ?? 85,
    transitionConfirmFrames: thresholds.transitionConfirmFrames ?? 3,
    transitionToleranceCents: thresholds.transitionToleranceCents ?? 70,
    minFrames: thresholds.minFrames ?? 3,
    minDurationMs: thresholds.minDurationMs ?? 60,
    onsetMadMultiplier: thresholds.onsetMadMultiplier ?? 3,
    minOnsetFlux: thresholds.minOnsetFlux ?? 0.01,
    glideSlopeThreshold: thresholds.glideSlopeThreshold ?? 0.9,
    hopMs: acousticAnalysis.hopMs
  };
  assert(finite(config.hopMs) && config.hopMs > 0, "DH42_HOP_MS_INVALID");
  for (const [key, value] of Object.entries(config)) {
    assert(finite(value) && value > 0, "THRESHOLD_INVALID:" + key);
  }
  assert(config.minF0Confidence <= 1, "MIN_F0_CONFIDENCE_INVALID");
  assert(Number.isInteger(config.transitionConfirmFrames) && config.transitionConfirmFrames >= 2 &&
    config.transitionConfirmFrames <= 12, "TRANSITION_CONFIRM_FRAMES_INVALID");
  assert(Number.isInteger(config.minFrames) && config.minFrames >= 2,
    "MIN_FRAMES_INVALID");
  let previousTime = -Infinity;
  const prepared = acousticAnalysis.frames.map(frame => {
    assert(frame && finite(frame.centerMs) && frame.centerMs > previousTime &&
      frame.centerMs >= 0, "FRAME_TIME_INVALID");
    previousTime = frame.centerMs;
    assert(frame.f0Hz === null || frame.f0Hz === undefined ||
      (finite(frame.f0Hz) && frame.f0Hz > 0), "F0_INVALID");
    assert(finite(frame.f0Confidence) && frame.f0Confidence >= 0 &&
      frame.f0Confidence <= 1, "F0_CONFIDENCE_INVALID");
    assert(frame.spectralFlux === undefined ||
      (finite(frame.spectralFlux) && frame.spectralFlux >= 0), "SPECTRAL_FLUX_INVALID");
    const voiced = frame.voiced !== false && frame.f0Hz > 0 &&
      frame.f0Confidence >= config.minF0Confidence;
    return {
      timeMs: frame.centerMs,
      midi: voiced ? hzToMidi(frame.f0Hz, config.a4Hz) : null,
      confidence: frame.f0Confidence,
      voiced,
      spectralFlux: frame.spectralFlux ?? 0
    };
  });
  const runs = [];
  let run = [];
  for (const point of prepared) {
    if (point.voiced) run.push(point);
    else if (run.length) { runs.push(run); run = []; }
  }
  if (run.length) runs.push(run);
  const noteCandidates = runs.flatMap(points => segmentVoicedRun(points, config));
  const fluxValues = prepared.map(point => point.spectralFlux);
  const onsetThreshold = robustOnsetThreshold(
    fluxValues, config.onsetMadMultiplier, config.minOnsetFlux
  );
  const onsetCandidates = prepared.filter(point => point.spectralFlux >= onsetThreshold)
    .map(point => ({
      timeMs: point.timeMs,
      spectralFlux: point.spectralFlux,
      status: "REVIEW_REQUIRED",
      accepted: false,
      interpretation: "possible_note_onset_or_percussive_transient"
    }));
  return {
    schemaVersion: "1.0.0",
    method: "DH54_CPU_PITCH_REGION_NOTE_CANDIDATES",
    sourceMethod: acousticAnalysis.method,
    sampleRate: acousticAnalysis.sampleRate,
    durationMs: acousticAnalysis.durationMs,
    tuningA4Hz: config.a4Hz,
    noteCandidates,
    onsetCandidates,
    summary: {
      noteCandidateCount: noteCandidates.length,
      onsetCandidateCount: onsetCandidates.length,
      voicedRunCount: runs.length,
      acceptedCount: 0
    },
    modelTraining: false,
    modelInference: false,
    automaticNoteAcceptance: false,
    limitations: [
      "Pitch regions are deterministic heuristic candidates, not score transcription or a trained note recognizer.",
      "DH-42 autocorrelation can follow accompaniment, produce octave errors, or lose F0 during consonants.",
      "Vibrato may widen pitch ranges; glides may be segmented into regions depending on thresholds.",
      "Spectral-flux peaks may be percussion, consonants, or other transients rather than note onsets.",
      "No polyphonic source separation, beat/downbeat tracking, melody extraction, lyric alignment, or MIDI rendering is performed."
    ]
  };
}
