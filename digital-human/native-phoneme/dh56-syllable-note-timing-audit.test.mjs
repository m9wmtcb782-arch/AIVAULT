import test from "node:test";
import assert from "node:assert/strict";
import { auditSyllableNoteTiming } from "./dh56-syllable-note-timing-audit.mjs";

function fixture() {
  const lyricTimeline = {
    method: "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
    durationMs: 1000,
    syllables: [
      { id: "s1", text: "你", pinyin: "ni3", reviewed: true, startMs: 0, endMs: 500,
        phones: [
          { symbol: "n", startMs: 20, endMs: 130 },
          { symbol: "i", startMs: 130, endMs: 480 }
        ] },
      { id: "s2", text: "好", pinyin: "hao3", reviewed: false, startMs: 500, endMs: 1000,
        phones: [
          { symbol: "h", startMs: 520, endMs: 610 },
          { symbol: "au", startMs: 610, endMs: 980 }
        ] }
    ]
  };
  const noteTimeline = {
    method: "DH54_CPU_PITCH_REGION_NOTE_CANDIDATES",
    noteCandidates: [
      { startMs: 30, endMs: 230, midiNote: 60 },
      { startMs: 250, endMs: 470, midiNote: 62 },
      { startMs: 540, endMs: 950, midiNote: 64 }
    ],
    onsetCandidates: [
      { timeMs: 25, spectralFlux: 0.8 },
      { timeMs: 535, spectralFlux: 0.7 }
    ]
  };
  const noteEventsForDh53 = [
    { syllableId: "s1", startMs: 30, endMs: 230, midiNote: 60 },
    { syllableId: "s1", startMs: 250, endMs: 470, midiNote: 62 },
    { syllableId: "s2", startMs: 540, endMs: 950, midiNote: 64 }
  ];
  const noteMapping = {
    method: "DH55_DH54_NOTE_TO_DH46_SYLLABLE_MAPPING",
    noteEventsForDh53,
    assignments: noteEventsForDh53.map((noteEvent, candidateIndex) => ({
      candidateIndex, status: "ASSIGNED_REVIEW_REQUIRED", accepted: false,
      syllableId: noteEvent.syllableId, noteEvent
    })),
    summary: { manualReviewCount: 0 }
  };
  return { lyricTimeline, noteTimeline, noteMapping };
}

test("audits note coverage, phone overlap and nearest onset without editing timestamps", () => {
  const input = fixture();
  const result = auditSyllableNoteTiming(input);
  assert.equal(result.syllableAudits.length, 2);
  assert.equal(result.syllableAudits[0].noteCount, 2);
  assert.equal(result.syllableAudits[0].nearestOnsetHint.timeMs, 25);
  assert.equal(result.syllableAudits[0].notePhoneOverlaps[0].phones[0], "n");
  assert.equal(result.summary.acceptedCount, 0);
  assert.equal(result.automaticBoundaryCorrection, false);
});

test("flags a late note start, early note end and missing onset evidence", () => {
  const input = fixture();
  input.noteTimeline.noteCandidates[0] = { startMs: 180, endMs: 230, midiNote: 60 };
  input.noteTimeline.noteCandidates[1] = { startMs: 250, endMs: 300, midiNote: 62 };
  input.noteMapping.assignments[0].noteEvent = {
    syllableId: "s1", startMs: 180, endMs: 230, midiNote: 60
  };
  input.noteMapping.noteEventsForDh53[0] = input.noteMapping.assignments[0].noteEvent;
  input.noteMapping.assignments[1].noteEvent = {
    syllableId: "s1", startMs: 250, endMs: 300, midiNote: 62
  };
  input.noteMapping.noteEventsForDh53[1] = input.noteMapping.assignments[1].noteEvent;
  input.noteTimeline.onsetCandidates = [];
  const result = auditSyllableNoteTiming(input, { thresholds: {
    lateStartToleranceMs: 100, earlyEndToleranceMs: 100
  }});
  assert.ok(result.syllableAudits[0].flags.includes("NOTE_START_LATER_THAN_SYLLABLE"));
  assert.ok(result.syllableAudits[0].flags.includes("NOTE_END_EARLIER_THAN_SYLLABLE"));
  assert.ok(result.syllableAudits[0].flags.includes("NO_NEARBY_SPECTRAL_ONSET_HINT"));
});

test("flags internal gaps and multi-note syllables", () => {
  const input = fixture();
  input.noteTimeline.noteCandidates[1].startMs = 400;
  input.noteTimeline.noteCandidates[1].endMs = 470;
  input.noteMapping.assignments[1].noteEvent.startMs = 400;
  input.noteMapping.assignments[1].noteEvent.endMs = 470;
  input.noteMapping.noteEventsForDh53[1].startMs = 400;
  input.noteMapping.noteEventsForDh53[1].endMs = 470;
  const result = auditSyllableNoteTiming(input, { thresholds: { maxInternalGapMs: 90 } });
  assert.ok(result.syllableAudits[0].flags.includes("MULTI_NOTE_SYLLABLE_REVIEW"));
  assert.ok(result.syllableAudits[0].flags.includes("LARGE_INTERNAL_NOTE_GAP"));
});

test("flags missing note coverage and phones without note overlap", () => {
  const input = fixture();
  input.noteTimeline.noteCandidates = [];
  input.noteMapping.assignments = [];
  input.noteMapping.noteEventsForDh53 = [];
  const result = auditSyllableNoteTiming(input);
  assert.ok(result.syllableAudits[0].flags.includes("NO_ASSIGNED_NOTE_CANDIDATE"));
  assert.ok(result.syllableAudits[0].flags.includes("PHONE_WITHOUT_NOTE_OVERLAP"));
});

test("flags a note that has no temporal overlap with any phone", () => {
  const input = fixture();
  input.lyricTimeline.syllables[0].phones = [
    { symbol: "n", startMs: 100, endMs: 150 },
    { symbol: "i", startMs: 350, endMs: 400 }
  ];
  const result = auditSyllableNoteTiming(input);
  assert.ok(result.syllableAudits[0].flags.includes("NOTE_WITHOUT_PHONE_OVERLAP"));
});

test("rejects mapping tampering and malformed timeline data", () => {
  const badMapping = fixture();
  badMapping.noteMapping.assignments[0].noteEvent.startMs = 31;
  assert.throws(() => auditSyllableNoteTiming(badMapping), /DH55_EVENT_CANDIDATE_MISMATCH/);
  const badPhone = fixture();
  badPhone.lyricTimeline.syllables[0].phones[0].endMs = 600;
  assert.throws(() => auditSyllableNoteTiming(badPhone), /PHONE_INTERVAL_INVALID/);
  const badOnset = fixture();
  badOnset.noteTimeline.onsetCandidates[1].timeMs = 10;
  assert.throws(() => auditSyllableNoteTiming(badOnset), /DH54_ONSET_INVALID/);
});

test("validates required stages and configurable thresholds", () => {
  const input = fixture();
  input.noteMapping.method = "MOCK";
  assert.throws(() => auditSyllableNoteTiming(input), /DH55_NOTE_MAPPING_REQUIRED/);
  const valid = fixture();
  assert.throws(() => auditSyllableNoteTiming({ ...valid, thresholds: { onsetToleranceMs: -1 } }),
    /THRESHOLD_INVALID:onsetToleranceMs/);
});
