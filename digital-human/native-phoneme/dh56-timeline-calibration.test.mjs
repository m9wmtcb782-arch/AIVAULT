import test from "node:test";
import assert from "node:assert/strict";
import { diagnoseSingingTimelineCalibration } from "./dh56-timeline-calibration.mjs";

function fixture() {
  return {
    lyricTimeline: {
      method: "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
      durationMs: 1000,
      syllables: [
        { id: "s1", startMs: 100, endMs: 450 },
        { id: "s2", startMs: 500, endMs: 900 }
      ]
    },
    noteMapping: {
      method: "DH55_DH54_NOTE_TO_DH46_SYLLABLE_MAPPING",
      assignments: [],
      noteEventsForDh53: [
        { syllableId: "s1", startMs: 120, endMs: 300, midiNote: 60 },
        { syllableId: "s1", startMs: 310, endMs: 400, midiNote: 62 },
        { syllableId: "s2", startMs: 620, endMs: 850, midiNote: 64 }
      ]
    },
    noteTimeline: {
      method: "DH54_CPU_PITCH_REGION_NOTE_CANDIDATES",
      onsetCandidates: [
        { timeMs: 105, accepted: false },
        { timeMs: 505, accepted: false }
      ]
    }
  };
}

test("reports first-note timing offsets without changing supplied boundaries", () => {
  const input = fixture();
  const result = diagnoseSingingTimelineCalibration(input);
  assert.equal(result.diagnostics[0].firstNoteOffsetMs, 20);
  assert.equal(result.diagnostics[1].firstNoteOffsetMs, 120);
  assert.equal(result.diagnostics[0].lyricStartMs, 100);
  assert.equal(result.diagnostics[0].accepted, false);
  assert.equal(result.automaticCorrection, false);
  assert.equal(result.acceptedCorrections, 0);
});

test("flags offsets beyond the configured diagnostic threshold", () => {
  const input = fixture();
  const result = diagnoseSingingTimelineCalibration(input);
  assert.equal(result.diagnostics[1].status, "TIMING_REVIEW_REQUIRED");
  assert.equal(result.summary.timingReviewCount, 1);
});

test("finds nearest spectral onset only inside the configured tolerance", () => {
  const input = fixture();
  const result = diagnoseSingingTimelineCalibration({ ...input, onsetToleranceMs: 20 });
  assert.equal(result.diagnostics[0].nearbyAcousticOnset.timeMs, 105);
  assert.equal(result.diagnostics[1].nearbyAcousticOnset.timeMs, 505);
  const outside = diagnoseSingingTimelineCalibration({ ...input, onsetToleranceMs: 2 });
  assert.equal(outside.diagnostics[0].nearbyAcousticOnset, null);
});

test("reports syllables without mapped notes rather than inventing events", () => {
  const input = fixture();
  input.noteMapping.noteEventsForDh53 = input.noteMapping.noteEventsForDh53.slice(0, 2);
  const result = diagnoseSingingTimelineCalibration(input);
  assert.equal(result.diagnostics[1].status, "NO_NOTE_CANDIDATE");
  assert.equal(result.diagnostics[1].firstNoteStartMs, undefined);
  assert.equal(result.summary.noNoteCandidateCount, 1);
});

test("rejects invalid syllable intervals and mapped events", () => {
  const badSyllable = fixture();
  badSyllable.lyricTimeline.syllables[1].startMs = 400;
  assert.throws(() => diagnoseSingingTimelineCalibration(badSyllable),
    /SYLLABLE_INTERVAL_INVALID/);
  const badEvent = fixture();
  badEvent.noteMapping.noteEventsForDh53[0].midiNote = 200;
  assert.throws(() => diagnoseSingingTimelineCalibration(badEvent),
    /MAPPED_NOTE_EVENT_INVALID/);
});

test("validates upstream method IDs and thresholds", () => {
  const input = fixture();
  input.noteTimeline.method = "MOCK";
  assert.throws(() => diagnoseSingingTimelineCalibration(input),
    /DH54_NOTE_TIMELINE_REQUIRED/);
  const other = fixture();
  assert.throws(() => diagnoseSingingTimelineCalibration({ ...other, warningOffsetMs: 0 }),
    /WARNING_OFFSET_INVALID/);
});
