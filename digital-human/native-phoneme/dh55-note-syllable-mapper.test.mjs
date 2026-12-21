import test from "node:test";
import assert from "node:assert/strict";
import { mapNoteCandidatesToSyllables } from "./dh55-note-syllable-mapper.mjs";

function fixture() {
  return {
    lyricTimeline: {
      method: "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
      durationMs: 1000,
      syllables: [
        { id: "s1", startMs: 0, endMs: 500 },
        { id: "s2", startMs: 500, endMs: 1000 }
      ]
    },
    noteTimeline: {
      method: "DH54_CPU_PITCH_REGION_NOTE_CANDIDATES",
      noteCandidates: [
        { startMs: 50, endMs: 200, midiNote: 60 },
        { startMs: 250, endMs: 450, midiNote: 62 },
        { startMs: 600, endMs: 900, midiNote: 64 }
      ]
    }
  };
}

test("assigns fully contained note candidates to their lyric syllable", () => {
  const result = mapNoteCandidatesToSyllables(fixture());
  assert.equal(result.summary.assignedCount, 3);
  assert.deepEqual(result.noteEventsForDh53.map(item => item.syllableId), ["s1", "s1", "s2"]);
  assert.equal(result.noteEventsForDh53[0].midiNote, 60);
  assert.equal(result.noteEventsForDh53[0].startMs, 50);
  assert.equal(result.summary.acceptedCount, 0);
});

test("does not clip or auto-assign a note that crosses a syllable boundary", () => {
  const input = fixture();
  input.noteTimeline.noteCandidates = [{ startMs: 450, endMs: 550, midiNote: 61 }];
  const result = mapNoteCandidatesToSyllables(input);
  assert.equal(result.summary.assignedCount, 0);
  assert.equal(result.assignments[0].reason, "CROSSES_SYLLABLE_BOUNDARY");
  assert.equal(result.assignments[0].noteEvent, null);
});

test("marks note candidates outside lyric intervals for manual review", () => {
  const input = fixture();
  input.noteTimeline.noteCandidates = [{ startMs: 10, endMs: 20, midiNote: 60 }];
  input.lyricTimeline.syllables = [{ id: "s1", startMs: 100, endMs: 500 }];
  input.lyricTimeline.durationMs = 600;
  const result = mapNoteCandidatesToSyllables(input);
  assert.equal(result.assignments[0].reason, "OUTSIDE_LYRIC_INTERVAL");
});

test("rejects duplicate or overlapping syllable intervals", () => {
  const input = fixture();
  input.lyricTimeline.syllables = [
    { id: "s1", startMs: 0, endMs: 600 },
    { id: "s2", startMs: 500, endMs: 1000 }
  ];
  assert.throws(() => mapNoteCandidatesToSyllables(input), /SYLLABLE_INTERVAL_INVALID/);
  const duplicate = fixture();
  duplicate.lyricTimeline.syllables[1].id = "s1";
  assert.throws(() => mapNoteCandidatesToSyllables(duplicate), /SYLLABLE_INTERVAL_INVALID/);
});

test("rejects unordered, out-of-range and malformed note candidates", () => {
  const input = fixture();
  input.noteTimeline.noteCandidates = [
    { startMs: 100, endMs: 300, midiNote: 60 },
    { startMs: 250, endMs: 400, midiNote: 62 }
  ];
  assert.throws(() => mapNoteCandidatesToSyllables(input), /NOTE_CANDIDATE_INVALID/);
  const badMidi = fixture();
  badMidi.noteTimeline.noteCandidates[0].midiNote = 200;
  assert.throws(() => mapNoteCandidatesToSyllables(badMidi), /NOTE_CANDIDATE_INVALID/);
});

test("validates method and overlap threshold", () => {
  const input = fixture();
  input.noteTimeline.method = "MOCK";
  assert.throws(() => mapNoteCandidatesToSyllables(input), /DH54_NOTE_TIMELINE_REQUIRED/);
  const other = fixture();
  assert.throws(() => mapNoteCandidatesToSyllables({ ...other, minOverlapRatio: 1.5 }),
    /MIN_OVERLAP_RATIO_INVALID/);
});
