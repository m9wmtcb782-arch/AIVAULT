import test from "node:test";
import assert from "node:assert/strict";
import { applyHumanNoteReviewDecisions } from "./dh57-human-note-review-ledger.mjs";

function fixture() {
  const lyricTimeline = {
    method: "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
    durationMs: 1000,
    sourceAudioSha256: "a".repeat(64),
    syllables: [
      { id: "s1", startMs: 0, endMs: 500 },
      { id: "s2", startMs: 500, endMs: 1000 }
    ]
  };
  const noteTimeline = {
    method: "DH54_CPU_PITCH_REGION_NOTE_CANDIDATES",
    noteCandidates: [
      { startMs: 50, endMs: 200, midiNote: 60 },
      { startMs: 250, endMs: 450, midiNote: 62 },
      { startMs: 600, endMs: 900, midiNote: 64 }
    ]
  };
  const noteEventsForDh53 = [
    { syllableId: "s1", startMs: 50, endMs: 200, midiNote: 60 },
    { syllableId: "s1", startMs: 250, endMs: 450, midiNote: 62 },
    { syllableId: "s2", startMs: 600, endMs: 900, midiNote: 64 }
  ];
  const noteMapping = {
    method: "DH55_DH54_NOTE_TO_DH46_SYLLABLE_MAPPING",
    noteEventsForDh53,
    assignments: noteEventsForDh53.map((noteEvent, candidateIndex) => ({
      candidateIndex, status: "ASSIGNED_REVIEW_REQUIRED", accepted: false,
      syllableId: noteEvent.syllableId, noteEvent
    }))
  };
  return { lyricTimeline, noteTimeline, noteMapping };
}
const review = (candidateIndex, decision, extra = {}) => ({
  candidateIndex,
  decisionId: "review-" + candidateIndex,
  reviewerId: "reviewer_01",
  reviewedAt: "2026-12-21T03:00:00.000Z",
  reason: "Reviewed against the source recording.",
  decision,
  ...extra
});

test("accepts only an explicit human approval and preserves source candidate", () => {
  const input = fixture();
  const result = applyHumanNoteReviewDecisions({
    ...input, decisions: [review(0, "accept")]
  });
  assert.equal(result.reviewedNoteEventsForDh53.length, 1);
  assert.equal(result.reviewedNoteEventsForDh53[0].accepted, true);
  assert.equal(result.reviewedNoteEventsForDh53[0].status, "HUMAN_REVIEWED");
  assert.equal(result.reviewLedger[0].originalCandidate.midiNote, 60);
  assert.deepEqual(result.pendingCandidateIndexes, [1, 2]);
  assert.equal(result.sourceAudioSha256, "a".repeat(64));
});

test("records explicit human timing and pitch adjustment without mutating source", () => {
  const input = fixture();
  const result = applyHumanNoteReviewDecisions({
    ...input,
    decisions: [review(0, "adjust", {
      adjustedStartMs: 60, adjustedEndMs: 190, adjustedMidiNote: 61
    })]
  });
  assert.deepEqual(result.reviewedNoteEventsForDh53[0], {
    syllableId: "s1", startMs: 60, endMs: 190, midiNote: 61,
    status: "HUMAN_REVIEWED", accepted: true, reviewDecisionId: "review-0"
  });
  assert.equal(input.noteTimeline.noteCandidates[0].startMs, 50);
  assert.equal(result.reviewLedger[0].originalMappedEvent.startMs, 50);
});

test("records rejection and leaves undecided candidates pending", () => {
  const input = fixture();
  const result = applyHumanNoteReviewDecisions({
    ...input, decisions: [review(1, "reject")]
  });
  assert.equal(result.summary.rejectedCount, 1);
  assert.equal(result.summary.acceptedCount, 0);
  assert.deepEqual(result.pendingCandidateIndexes, [0, 2]);
  assert.equal(result.reviewedNoteEventsForDh53.length, 0);
});

test("does not allow acceptance of a DH55 unassigned candidate", () => {
  const input = fixture();
  input.noteMapping.assignments[0].noteEvent = null;
  input.noteMapping.assignments[0].status = "MANUAL_REVIEW_REQUIRED";
  input.noteMapping.noteEventsForDh53.shift();
  assert.throws(() => applyHumanNoteReviewDecisions({
    ...input, decisions: [review(0, "accept")]
  }), /UNASSIGNED_CANDIDATE_CANNOT_BE_ACCEPTED/);
});

test("rejects adjusted notes outside the syllable and overlapping reviewed notes", () => {
  const outside = fixture();
  assert.throws(() => applyHumanNoteReviewDecisions({
    ...outside, decisions: [review(0, "adjust", {
      adjustedStartMs: -1, adjustedEndMs: 190
    })]
  }), /REVIEWED_NOTE_INTERVAL_INVALID/);
  const overlap = fixture();
  assert.throws(() => applyHumanNoteReviewDecisions({
    ...overlap, decisions: [
      review(0, "accept"),
      review(1, "adjust", { adjustedStartMs: 180, adjustedEndMs: 300 })
    ]
  }), /REVIEWED_NOTE_OVERLAP_OR_ORDER_INVALID/);
});

test("validates reviewer provenance, timestamps, reasons and unique decisions", () => {
  const invalidReviewer = fixture();
  assert.throws(() => applyHumanNoteReviewDecisions({
    ...invalidReviewer, decisions: [review(0, "accept", { reviewerId: "email@example.com" })]
  }), /REVIEWER_ID_INVALID/);
  const invalidTime = fixture();
  assert.throws(() => applyHumanNoteReviewDecisions({
    ...invalidTime, decisions: [review(0, "accept", { reviewedAt: "yesterday" })]
  }), /REVIEW_TIMESTAMP_INVALID/);
  const duplicate = fixture();
  assert.throws(() => applyHumanNoteReviewDecisions({
    ...duplicate, decisions: [review(0, "accept"), review(0, "reject")]
  }), /REVIEW_CANDIDATE_INDEX_INVALID/);
  const duplicateId = fixture();
  assert.throws(() => applyHumanNoteReviewDecisions({
    ...duplicateId, decisions: [
      review(0, "accept"),
      review(1, "reject", { decisionId: "review-0" })
    ]
  }), /REVIEW_DECISION_ID_INVALID/);
});

test("rejects altered DH55 mapping and malformed decision payloads", () => {
  const tampered = fixture();
  tampered.noteMapping.assignments[0].noteEvent.endMs = 199;
  assert.throws(() => applyHumanNoteReviewDecisions({
    ...tampered, decisions: [review(0, "accept")]
  }), /DH55_EVENT_CANDIDATE_MISMATCH/);
  const badReason = fixture();
  assert.throws(() => applyHumanNoteReviewDecisions({
    ...badReason, decisions: [review(0, "accept", { reason: "ok" })]
  }), /REVIEW_REASON_INVALID/);
});
