import test from "node:test";
import assert from "node:assert/strict";
import { compileF0NoteCandidates } from "./dh54-f0-note-candidates.mjs";

function spectrum() {
  return {
    schemaVersion: "1.0.0", method: "CPU_STFT_MEL_AUTOCORRELATION",
    sampleRate: 16000, frameMs: 25, hopMs: 10, durationMs: 100,
    frames: Array.from({ length: 8 }, (_, i) => ({
      centerMs: 12.5 + i * 10,
      f0Hz: i < 4 ? 440 : 493.88,
      f0Confidence: 0.92,
      voiced: true
    }))
  };
}
test("converts stable F0 frames into semitone note candidates", () => {
  const result = compileF0NoteCandidates(spectrum());
  assert.equal(result.noteCandidates.length, 2);
  assert.equal(result.noteCandidates[0].midi, 69);
  assert.equal(result.noteCandidates[0].note, "A4");
  assert.equal(result.noteCandidates[1].midi, 71);
  assert.equal(result.noteCandidates[0].accepted, false);
});
test("splits segments at unvoiced and low-confidence gaps", () => {
  const data = spectrum();
  data.frames[3].voiced = false;
  const result = compileF0NoteCandidates(data);
  assert.equal(result.noteCandidates.length, 2);
  assert.ok(result.noteCandidates[0].endMs <= result.noteCandidates[1].startMs);
});
test("rejects short fragments below the minimum frame threshold", () => {
  const data = spectrum();
  data.frames = data.frames.slice(0, 1);
  const result = compileF0NoteCandidates(data, { minFrames: 2 });
  assert.equal(result.noteCandidates.length, 0);
});
test("rejects invalid F0 confidence, timing, and source hash", () => {
  const badConfidence = spectrum(); badConfidence.frames[0].f0Confidence = 2;
  assert.throws(() => compileF0NoteCandidates(badConfidence), /F0_CONFIDENCE_INVALID/);
  const badTime = spectrum(); badTime.frames[1].centerMs = badTime.frames[0].centerMs;
  assert.throws(() => compileF0NoteCandidates(badTime), /FRAME_TIME_INVALID/);
  assert.throws(() => compileF0NoteCandidates(spectrum(), { sourceAudioSha256: "bad" }), /SOURCE_AUDIO_SHA256_INVALID/);
  const badDuration = spectrum(); badDuration.durationMs = NaN;
  assert.throws(() => compileF0NoteCandidates(badDuration), /DURATION_MS_INVALID/);
});
test("keeps octave ambiguity and human review explicit", () => {
  const result = compileF0NoteCandidates(spectrum());
  assert.equal(result.noteCandidates.every(x => x.octaveErrorReviewRequired), true);
  assert.equal(result.noteCandidates.every(x => x.status === "candidate_needs_human_review"), true);
});
