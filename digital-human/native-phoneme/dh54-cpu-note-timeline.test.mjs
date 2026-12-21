import test from "node:test";
import assert from "node:assert/strict";
import { estimateSungNoteTimeline } from "./dh54-cpu-note-timeline.mjs";

function acoustic(midiValues, { hopMs = 10, flux = [] } = {}) {
  return {
    method: "CPU_STFT_MEL_AUTOCORRELATION",
    sampleRate: 16000,
    hopMs,
    durationMs: midiValues.length * hopMs,
    frames: midiValues.map((midi, index) => ({
      centerMs: index * hopMs + 12.5,
      f0Hz: midi == null ? null : 440 * 2 ** ((midi - 69) / 12),
      f0Confidence: midi == null ? 0.1 : 0.95,
      voiced: midi != null,
      spectralFlux: flux[index] ?? 0
    }))
  };
}

test("converts a stable voiced region into a review-required MIDI candidate", () => {
  const result = estimateSungNoteTimeline({ acousticAnalysis: acoustic(Array(10).fill(69)) });
  assert.equal(result.noteCandidates.length, 1);
  assert.equal(result.noteCandidates[0].midiNote, 69);
  assert.equal(result.noteCandidates[0].noteName, "A4");
  assert.equal(result.noteCandidates[0].accepted, false);
  assert.equal(result.summary.acceptedCount, 0);
});

test("splits sustained pitch regions after a confirmed semitone transition", () => {
  const result = estimateSungNoteTimeline({
    acousticAnalysis: acoustic([...Array(7).fill(69), ...Array(8).fill(71)])
  });
  assert.equal(result.noteCandidates.length, 2);
  assert.equal(result.noteCandidates[0].midiNote, 69);
  assert.equal(result.noteCandidates[1].midiNote, 71);
  assert.ok(result.noteCandidates[0].endMs <= result.noteCandidates[1].startMs);
});

test("does not bridge unvoiced gaps", () => {
  const result = estimateSungNoteTimeline({
    acousticAnalysis: acoustic([...Array(5).fill(69), null, ...Array(5).fill(69)])
  });
  assert.equal(result.summary.voicedRunCount, 2);
  assert.equal(result.noteCandidates.length, 2);
});

test("filters low-confidence F0 frames instead of accepting them as notes", () => {
  const input = acoustic(Array(8).fill(69));
  input.frames.forEach(frame => { frame.f0Confidence = 0.2; });
  const result = estimateSungNoteTimeline({ acousticAnalysis: input });
  assert.equal(result.noteCandidates.length, 0);
});

test("detects spectral-flux peaks as onset candidates, not confirmed notes", () => {
  const result = estimateSungNoteTimeline({
    acousticAnalysis: acoustic(Array(8).fill(69), {
      flux: [0.01, 0.01, 0.02, 0.01, 0.8, 0.01, 0.01, 0.01]
    })
  });
  assert.equal(result.onsetCandidates.length, 1);
  assert.equal(result.onsetCandidates[0].accepted, false);
  assert.equal(result.onsetCandidates[0].interpretation,
    "possible_note_onset_or_percussive_transient");
});

test("supports caller tuning and transition thresholds", () => {
  const result = estimateSungNoteTimeline({
    acousticAnalysis: acoustic([...Array(6).fill(69), ...Array(6).fill(70)]),
    thresholds: { transitionCents: 60, transitionConfirmFrames: 2, a4Hz: 442 }
  });
  assert.equal(result.tuningA4Hz, 442);
  assert.equal(result.noteCandidates.length, 2);
});

test("rejects invalid method, frame order, F0 and confidence", () => {
  assert.throws(() => estimateSungNoteTimeline({ acousticAnalysis: { method: "MOCK", frames: [] } }),
    /DH42_ACOUSTIC_ANALYSIS_REQUIRED/);
  const unordered = acoustic([69, 69, 69]);
  unordered.frames[1].centerMs = unordered.frames[0].centerMs;
  assert.throws(() => estimateSungNoteTimeline({ acousticAnalysis: unordered }), /FRAME_TIME_INVALID/);
  const invalidF0 = acoustic([69, 69, 69]);
  invalidF0.frames[0].f0Hz = -10;
  assert.throws(() => estimateSungNoteTimeline({ acousticAnalysis: invalidF0 }), /F0_INVALID/);
  const invalidConfidence = acoustic([69, 69, 69]);
  invalidConfidence.frames[0].f0Confidence = 1.2;
  assert.throws(() => estimateSungNoteTimeline({ acousticAnalysis: invalidConfidence }),
    /F0_CONFIDENCE_INVALID/);
});
