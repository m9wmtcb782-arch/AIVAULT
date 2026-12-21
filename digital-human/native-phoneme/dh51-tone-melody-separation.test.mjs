import test from "node:test";
import assert from "node:assert/strict";
import { separateToneFromMelody } from "./dh51-tone-melody-separation.mjs";

const melody = [
  { timeMs: 0, hz: 220 },
  { timeMs: 100, hz: 220 },
  { timeMs: 200, hz: 220 }
];
const acoustic = [
  { centerMs: 0, f0Hz: 220, f0Confidence: 0.95, voiced: true },
  { centerMs: 50, f0Hz: 233.0819, f0Confidence: 0.95, voiced: true },
  { centerMs: 100, f0Hz: 220, f0Confidence: 0.95, voiced: true },
  { centerMs: 150, f0Hz: null, f0Confidence: 0.1, voiced: false },
  { centerMs: 200, f0Hz: 220, f0Confidence: 0.95, voiced: true }
];

test("subtracts a supplied melody reference in cents without changing lexical tone labels", () => {
  const result = separateToneFromMelody({
    acousticFrames: acoustic,
    melodyReference: melody,
    syllables: [{ id: "syllable-1", text: "你", pinyin: "ni", tone: 3, startMs: 0, endMs: 200 }]
  });
  assert.equal(result.decomposition, "OBSERVED_F0 = MELODY_REFERENCE + RESIDUAL_CENTS");
  assert.equal(result.frames[0].residualCents, 0);
  assert.ok(Math.abs(result.frames[1].residualCents - 100) < 0.1);
  assert.equal(result.frames[3].residualCents, null);
  assert.equal(result.syllableContours[0].humanReviewedLexicalTone, 3);
  assert.equal(result.syllableContours[0].lexicalToneSource, "CALLER_SUPPLIED_HUMAN_ANNOTATION");
});

test("does not pretend to separate melody when no reference is supplied", () => {
  const result = separateToneFromMelody({ acousticFrames: acoustic });
  assert.equal(result.decomposition, "OBSERVED_F0_ONLY");
  assert.equal(result.summary.melodyReferenceProvided, false);
  assert.equal(result.frames[0].residualCents, null);
  assert.equal(result.frames[0].separationStatus, "MELODY_REFERENCE_REQUIRED");
});

test("interpolates melody reference in log-frequency space", () => {
  const result = separateToneFromMelody({
    acousticFrames: [{ centerMs: 50, f0Hz: Math.sqrt(220 * 440), f0Confidence: 1, voiced: true }],
    melodyReference: [{ timeMs: 0, hz: 220 }, { timeMs: 100, hz: 440 }]
  });
  assert.ok(Math.abs(result.frames[0].residualCents) < 0.01);
});

test("marks frames outside reference coverage rather than extrapolating", () => {
  const result = separateToneFromMelody({
    acousticFrames: [{ centerMs: 300, f0Hz: 220, f0Confidence: 1, voiced: true }],
    melodyReference: melody
  });
  assert.equal(result.frames[0].residualCents, null);
  assert.equal(result.frames[0].separationStatus, "OUTSIDE_MELODY_REFERENCE");
});

test("rejects invalid frame ordering, reference points, and lexical tone labels", () => {
  assert.throws(() => separateToneFromMelody({
    acousticFrames: [{ centerMs: 20, f0Hz: 220 }, { centerMs: 10, f0Hz: 220 }]
  }), /ACOUSTIC_FRAME_TIME_INVALID/);
  assert.throws(() => separateToneFromMelody({
    acousticFrames: acoustic,
    melodyReference: [{ timeMs: 0, hz: 220 }, { timeMs: 0, hz: 330 }]
  }), /MELODY_REFERENCE_INVALID/);
  assert.throws(() => separateToneFromMelody({
    acousticFrames: acoustic,
    syllables: [{ id: "x", startMs: 0, endMs: 100, tone: 6 }]
  }), /SYLLABLE_TONE_ANNOTATION_INVALID/);
});
