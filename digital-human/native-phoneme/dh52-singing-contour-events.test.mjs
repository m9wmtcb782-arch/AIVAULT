import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSingingContour } from "./dh52-singing-contour-events.mjs";

function frames(values, step = 50) {
  return values.map((value, index) => ({
    timeMs: index * step,
    observedF0Hz: 220 * Math.pow(2, value / 1200),
    f0Confidence: 0.95,
    residualCents: value
  }));
}
const syllables = [{ id: "s1", startMs: 0, endMs: 500 }];

test("detects a narrow long contour as a sustain-like review candidate", () => {
  const result = analyzeSingingContour({
    frames: frames([0, 3, -2, 2, 0, 1, -1, 0, 2, 0]),
    syllables
  });
  assert.ok(result.syllables[0].candidates.some(item => item.type === "sustain_like"));
  assert.equal(result.syllables[0].accepted, false);
  assert.equal(result.summary.acceptedCount, 0);
});

test("detects strong residual slope as a glide-like candidate", () => {
  const result = analyzeSingingContour({
    frames: frames([0, 20, 40, 60, 80, 100, 120, 140, 160, 180]),
    syllables
  });
  assert.ok(result.syllables[0].candidates.some(item => item.type === "glide_like"));
});

test("detects repeated residual direction changes as vibrato-like candidate", () => {
  const result = analyzeSingingContour({
    frames: frames([0, 50, 0, -50, 0, 50, 0, -50, 0, 50]),
    syllables
  });
  assert.ok(result.syllables[0].candidates.some(item => item.type === "vibrato_like"));
});

test("melisma candidate requires multiple caller-supplied note events", () => {
  const result = analyzeSingingContour({
    frames: frames([0, 1, -1, 0, 1, -1, 0, 1, -1, 0]),
    syllables,
    noteEvents: [
      { syllableId: "s1", startMs: 0, endMs: 200, midiNote: 60 },
      { syllableId: "s1", startMs: 200, endMs: 500, midiNote: 62 }
    ]
  });
  assert.ok(result.syllables[0].candidates.some(item => item.type === "multi_note_syllable_candidate"));
});

test("low voiced coverage produces no contour classification", () => {
  const input = frames([0, 10, 20, 30, 40, 50]);
  input.forEach((frame, index) => {
    if (index > 0) frame.observedF0Hz = null;
  });
  const result = analyzeSingingContour({
    frames: input,
    syllables: [{ id: "s1", startMs: 0, endMs: 300 }]
  });
  assert.equal(result.syllables[0].candidates.length, 0);
});

test("rejects invalid time order, syllable intervals, and note events", () => {
  assert.throws(() => analyzeSingingContour({
    frames: [{ timeMs: 20, observedF0Hz: 220 }, { timeMs: 10, observedF0Hz: 220 }],
    syllables
  }), /FRAME_TIME_INVALID/);
  assert.throws(() => analyzeSingingContour({
    frames: frames([0, 1, 2]),
    syllables: [{ id: "bad", startMs: 200, endMs: 100 }]
  }), /SYLLABLE_INTERVAL_INVALID/);
  assert.throws(() => analyzeSingingContour({
    frames: frames([0, 1, 2]),
    syllables,
    noteEvents: [{ syllableId: "s1", startMs: 0, endMs: 100, midiNote: 200 }]
  }), /NOTE_EVENT_INVALID/);
  const badConfidence = frames([0, 1, 2]);
  badConfidence[0].f0Confidence = 1.5;
  assert.throws(() => analyzeSingingContour({
    frames: badConfidence,
    syllables
  }), /F0_CONFIDENCE_INVALID/);
  assert.throws(() => analyzeSingingContour({
    frames: frames([0, 1, 2]),
    syllables,
    noteEvents: [{ syllableId: "s1", startMs: 400, endMs: 600, midiNote: 60 }]
  }), /NOTE_EVENT_INVALID/);
});
