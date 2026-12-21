/**
 * DH-54 CPU F0-to-note candidate compiler.
 * Converts DH-42 autocorrelation F0 frames into review-required monophonic note candidates.
 * It does not perform polyphonic transcription or claim that the F0 belongs to the singer.
 */
const finite = Number.isFinite;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
function assert(condition, code, Type = TypeError) { if (!condition) throw new Type(code); }
function midiFromHz(hz) { return 69 + 12 * Math.log2(hz / 440); }
function noteName(midi) { return NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1); }

export function compileF0NoteCandidates(spectrum, {
  minConfidence = 0.65,
  minMidi = 36,
  maxMidi = 96,
  minFrames = 2,
  maxGapMs = 15,
  maxCentsDeviation = 50,
  sourceAudioSha256 = null
} = {}) {
  assert(spectrum?.method === "CPU_STFT_MEL_AUTOCORRELATION" &&
    spectrum.schemaVersion === "1.0.0", "DH42_SPECTRUM_REQUIRED");
  assert(Array.isArray(spectrum.frames) && spectrum.frames.length > 0, "SPECTRUM_FRAMES_REQUIRED");
  assert(finite(spectrum.sampleRate) && spectrum.sampleRate >= 8000, "SAMPLE_RATE_INVALID");
  assert(finite(spectrum.frameMs) && spectrum.frameMs > 0 &&
    finite(spectrum.hopMs) && spectrum.hopMs > 0, "FRAME_TIMING_INVALID");
  assert(finite(spectrum.durationMs) && spectrum.durationMs > 0, "DURATION_MS_INVALID");
  assert(finite(minConfidence) && minConfidence >= 0 && minConfidence <= 1, "MIN_CONFIDENCE_INVALID");
  assert(Number.isInteger(minMidi) && Number.isInteger(maxMidi) &&
    minMidi >= 0 && maxMidi <= 127 && maxMidi >= minMidi, "MIDI_RANGE_INVALID");
  assert(Number.isInteger(minFrames) && minFrames >= 1 && minFrames <= 100, "MIN_FRAMES_INVALID");
  assert(finite(maxGapMs) && maxGapMs >= 0 && maxGapMs <= 250, "MAX_GAP_INVALID");
  assert(finite(maxCentsDeviation) && maxCentsDeviation >= 0 && maxCentsDeviation <= 100,
    "CENTS_TOLERANCE_INVALID");
  if (sourceAudioSha256 !== null) assert(/^[a-f0-9]{64}$/i.test(sourceAudioSha256), "SOURCE_AUDIO_SHA256_INVALID");

  const points = [];
  let previousCenter = -Infinity;
  for (let index = 0; index < spectrum.frames.length; index++) {
    const frame = spectrum.frames[index];
    assert(frame && finite(frame.centerMs) && frame.centerMs >= 0 &&
      frame.centerMs > previousCenter, "FRAME_TIME_INVALID:" + index);
    previousCenter = frame.centerMs;
    assert(typeof frame.voiced === "boolean" && finite(frame.f0Confidence) &&
      frame.f0Confidence >= 0 && frame.f0Confidence <= 1, "F0_CONFIDENCE_INVALID:" + index);
    if (!frame.voiced || !finite(frame.f0Hz) || frame.f0Hz <= 0 ||
        frame.f0Confidence < minConfidence) {
      points.push({ centerMs: frame.centerMs, midi: null, confidence: frame.f0Confidence, reason: "UNVOICED_OR_LOW_CONFIDENCE" });
      continue;
    }
    const continuousMidi = midiFromHz(frame.f0Hz);
    const midi = Math.round(continuousMidi);
    const cents = (continuousMidi - midi) * 100;
    if (midi < minMidi || midi > maxMidi || Math.abs(cents) > maxCentsDeviation) {
      points.push({ centerMs: frame.centerMs, midi: null, confidence: frame.f0Confidence, reason: "OUT_OF_RANGE_OR_UNSTABLE" });
      continue;
    }
    points.push({ centerMs: frame.centerMs, midi, cents: Number(cents.toFixed(2)),
      confidence: frame.f0Confidence, f0Hz: frame.f0Hz });
  }

  const halfFrame = spectrum.frameMs / 2;
  const segments = [];
  let active = null;
  let lastSegmentEndMs = 0;
  const flush = () => {
    if (!active) return;
    if (active.frames.length >= minFrames) {
      const confidences = active.frames.map(x => x.confidence);
      const meanConfidence = confidences.reduce((a, b) => a + b, 0) / confidences.length;
      const startMs = Math.max(lastSegmentEndMs, 0, active.frames[0].centerMs - halfFrame);
      const endMs = Math.min(spectrum.durationMs,
        active.frames[active.frames.length - 1].centerMs + halfFrame);
      if (endMs > startMs) {
        segments.push({
        candidateId: "dh54-note-" + (segments.length + 1),
        midi: active.midi,
        note: noteName(active.midi),
        startMs: Number(startMs.toFixed(3)),
        endMs: Number(endMs.toFixed(3)),
        durationMs: Number((endMs - startMs).toFixed(3)),
        meanF0Hz: Number((active.frames.reduce((a, b) => a + b.f0Hz, 0) / active.frames.length).toFixed(2)),
        meanConfidence: Number(meanConfidence.toFixed(4)),
        frameCount: active.frames.length,
        meanCentsDeviation: Number((active.frames.reduce((a, b) => a + b.cents, 0) / active.frames.length).toFixed(2)),
        status: "candidate_needs_human_review",
        accepted: false,
        octaveErrorReviewRequired: true
        });
        lastSegmentEndMs = endMs;
      }
    }
    active = null;
  };
  for (const point of points) {
    if (point.midi === null) { flush(); continue; }
    if (active && (point.midi !== active.midi ||
      point.centerMs - active.frames[active.frames.length - 1].centerMs > spectrum.hopMs + maxGapMs)) flush();
    if (!active) active = { midi: point.midi, frames: [] };
    active.frames.push(point);
  }
  flush();

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH54_DH42_AUTOCORRELATION_F0_NOTE_CANDIDATES",
    sourceAudioSha256,
    sampleRate: spectrum.sampleRate,
    frameMs: spectrum.frameMs,
    hopMs: spectrum.hopMs,
    noteCandidates: segments,
    summary: {
      analyzedFrames: points.length,
      voicedCandidateFrames: points.filter(x => x.midi !== null).length,
      noteCandidateCount: segments.length,
      needsHumanReview: segments.length > 0
    },
    modelInference: false,
    automaticNoteTranscription: false,
    uploaded: false,
    limitations: [
      "DH-42 autocorrelation F0 may track accompaniment or produce octave errors.",
      "Monophonic candidates only; chords and polyphonic source separation are not supported.",
      "Pitch quantization to the nearest MIDI semitone is a candidate label, not proof of the performed note.",
      "Note onsets and offsets are estimated from analysis frame centers, not musical articulation.",
      "Every candidate requires human review before it can be passed to DH-53."
    ]
  });
}
