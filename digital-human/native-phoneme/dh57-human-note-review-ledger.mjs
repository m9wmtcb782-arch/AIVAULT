/**
 * DH-57 applies explicit human decisions to DH-55 note assignments.
 * It never accepts, rejects, or edits a note without a supplied review decision.
 */
const finite = Number.isFinite;
const SHA256 = /^[a-f0-9]{64}$/i;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function validReviewTime(value) {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
export function applyHumanNoteReviewDecisions({
  lyricTimeline,
  noteTimeline,
  noteMapping,
  decisions
} = {}) {
  assert(lyricTimeline?.method === "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
    "DH46_TIMELINE_REQUIRED");
  assert(noteTimeline?.method === "DH54_CPU_PITCH_REGION_NOTE_CANDIDATES",
    "DH54_NOTE_TIMELINE_REQUIRED");
  assert(noteMapping?.method === "DH55_DH54_NOTE_TO_DH46_SYLLABLE_MAPPING",
    "DH55_NOTE_MAPPING_REQUIRED");
  assert(Array.isArray(lyricTimeline.syllables) && lyricTimeline.syllables.length > 0,
    "DH46_SYLLABLES_REQUIRED");
  assert(Array.isArray(noteTimeline.noteCandidates) &&
    Array.isArray(noteMapping.assignments) &&
    Array.isArray(noteMapping.noteEventsForDh53), "REVIEW_INPUT_ARRAY_REQUIRED");
  assert(Array.isArray(decisions), "REVIEW_DECISIONS_ARRAY_REQUIRED");
  assert(finite(lyricTimeline.durationMs) && lyricTimeline.durationMs > 0,
    "DURATION_MS_INVALID");
  if (lyricTimeline.sourceAudioSha256 != null)
    assert(typeof lyricTimeline.sourceAudioSha256 === "string" &&
      SHA256.test(lyricTimeline.sourceAudioSha256), "SOURCE_AUDIO_SHA256_INVALID");
  assert(noteMapping.assignments.length === noteTimeline.noteCandidates.length,
    "DH55_ASSIGNMENT_COUNT_MISMATCH");
  const syllables = new Map();
  for (const item of lyricTimeline.syllables) {
    assert(item && typeof item.id === "string" && item.id.trim() &&
      !syllables.has(item.id) && finite(item.startMs) && finite(item.endMs) &&
      item.startMs >= 0 && item.endMs > item.startMs &&
      item.endMs <= lyricTimeline.durationMs, "SYLLABLE_INTERVAL_INVALID");
    syllables.set(item.id, item);
  }
  const assignmentByIndex = new Map();
  for (const assignment of noteMapping.assignments) {
    assert(assignment && Number.isInteger(assignment.candidateIndex) &&
      assignment.candidateIndex >= 0 &&
      assignment.candidateIndex < noteTimeline.noteCandidates.length &&
      !assignmentByIndex.has(assignment.candidateIndex), "DH55_ASSIGNMENT_INDEX_INVALID");
    assignmentByIndex.set(assignment.candidateIndex, assignment);
  }
  assert(assignmentByIndex.size === noteTimeline.noteCandidates.length,
    "DH55_ASSIGNMENT_COVERAGE_MISMATCH");
  const exportedMapped = [];
  for (const [index, assignment] of assignmentByIndex) {
    const candidate = noteTimeline.noteCandidates[index];
    if (assignment.noteEvent) {
      const event = assignment.noteEvent;
      assert(assignment.accepted === false && syllables.has(event.syllableId) &&
        event.startMs === candidate.startMs && event.endMs === candidate.endMs &&
        event.midiNote === candidate.midiNote, "DH55_EVENT_CANDIDATE_MISMATCH");
      exportedMapped.push(event);
    } else {
      assert(assignment.status === "MANUAL_REVIEW_REQUIRED" &&
        assignment.accepted === false, "DH55_UNASSIGNED_STATUS_INVALID");
    }
  }
  assert(exportedMapped.length === noteMapping.noteEventsForDh53.length,
    "DH55_EXPORT_COUNT_MISMATCH");
  for (let i = 0; i < exportedMapped.length; i++) {
    const a = exportedMapped[i], b = noteMapping.noteEventsForDh53[i];
    assert(a.syllableId === b.syllableId && a.startMs === b.startMs &&
      a.endMs === b.endMs && a.midiNote === b.midiNote, "DH55_EXPORT_MISMATCH");
  }
  const decisionByIndex = new Map();
  const decisionIds = new Set();
  const ledger = [];
  for (const decision of decisions) {
    assert(decision && Number.isInteger(decision.candidateIndex) &&
      assignmentByIndex.has(decision.candidateIndex) &&
      !decisionByIndex.has(decision.candidateIndex), "REVIEW_CANDIDATE_INDEX_INVALID");
    assert(typeof decision.decisionId === "string" && decision.decisionId.trim() &&
      !decisionIds.has(decision.decisionId), "REVIEW_DECISION_ID_INVALID");
    assert(typeof decision.reviewerId === "string" &&
      /^[A-Za-z0-9._-]{1,64}$/.test(decision.reviewerId), "REVIEWER_ID_INVALID");
    assert(validReviewTime(decision.reviewedAt), "REVIEW_TIMESTAMP_INVALID");
    assert(typeof decision.reason === "string" &&
      decision.reason.trim().length >= 5 && decision.reason.trim().length <= 500,
      "REVIEW_REASON_INVALID");
    assert(["accept", "adjust", "reject"].includes(decision.decision),
      "REVIEW_DECISION_INVALID");
    const assignment = assignmentByIndex.get(decision.candidateIndex);
    const candidate = noteTimeline.noteCandidates[decision.candidateIndex];
    const original = assignment.noteEvent;
    let reviewedEvent = null;
    if (decision.decision === "accept" || decision.decision === "adjust") {
      assert(original && syllables.has(original.syllableId),
        "UNASSIGNED_CANDIDATE_CANNOT_BE_ACCEPTED");
      const startMs = decision.decision === "adjust"
        ? decision.adjustedStartMs : original.startMs;
      const endMs = decision.decision === "adjust"
        ? decision.adjustedEndMs : original.endMs;
      const midiNote = decision.decision === "adjust" &&
        decision.adjustedMidiNote !== undefined
        ? decision.adjustedMidiNote : original.midiNote;
      const syllable = syllables.get(original.syllableId);
      assert(finite(startMs) && finite(endMs) && startMs >= syllable.startMs &&
        endMs <= syllable.endMs && endMs > startMs,
        "REVIEWED_NOTE_INTERVAL_INVALID");
      assert(Number.isInteger(midiNote) && midiNote >= 0 && midiNote <= 127,
        "REVIEWED_MIDI_NOTE_INVALID");
      reviewedEvent = {
        syllableId: original.syllableId,
        startMs,
        endMs,
        midiNote,
        status: "HUMAN_REVIEWED",
        accepted: true,
        reviewDecisionId: decision.decisionId
      };
    }
    decisionByIndex.set(decision.candidateIndex, decision);
    decisionIds.add(decision.decisionId);
    ledger.push({
      decisionId: decision.decisionId,
      candidateIndex: decision.candidateIndex,
      reviewerId: decision.reviewerId,
      reviewedAt: decision.reviewedAt,
      reason: decision.reason.trim(),
      decision: decision.decision,
      originalCandidate: {
        startMs: candidate.startMs,
        endMs: candidate.endMs,
        midiNote: candidate.midiNote
      },
      originalMappedEvent: original ? {
        syllableId: original.syllableId,
        startMs: original.startMs,
        endMs: original.endMs,
        midiNote: original.midiNote
      } : null,
      reviewedEvent
    });
  }
  const reviewedEvents = ledger.filter(item => item.reviewedEvent)
    .map(item => item.reviewedEvent)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const previousEndBySyllable = new Map();
  for (const event of reviewedEvents) {
    const previousEnd = previousEndBySyllable.get(event.syllableId);
    assert(previousEnd === undefined || event.startMs >= previousEnd,
      "REVIEWED_NOTE_OVERLAP_OR_ORDER_INVALID");
    previousEndBySyllable.set(event.syllableId, event.endMs);
  }
  const pendingCandidateIndexes = noteTimeline.noteCandidates
    .map((_, index) => index).filter(index => !decisionByIndex.has(index));
  return {
    schemaVersion: "1.0.0",
    method: "DH57_HUMAN_REVIEWED_NOTE_DECISION_LEDGER",
    sourceAudioSha256: lyricTimeline.sourceAudioSha256 ?? null,
    reviewLedger: ledger,
    reviewedNoteEventsForDh53: reviewedEvents,
    pendingCandidateIndexes,
    summary: {
      candidateCount: noteTimeline.noteCandidates.length,
      decisionsRecorded: ledger.length,
      acceptedCount: ledger.filter(item => item.reviewedEvent).length,
      rejectedCount: ledger.filter(item => item.decision === "reject").length,
      pendingCount: pendingCandidateIndexes.length
    },
    humanApprovalRequired: true,
    automaticAcceptance: false,
    automaticBoundaryCorrection: false,
    modelTraining: false,
    modelInference: false,
    limitations: [
      "Only caller-supplied human decisions create accepted note events.",
      "Adjusted boundaries must remain inside the original DH-46 syllable interval.",
      "The module does not independently verify reviewer identity or the truth of the review reason.",
      "Review timestamps and source-audio hashes are provenance declarations, not independently authenticated evidence.",
      "No automatic note recognition, alignment, model training, or deployment is performed."
    ]
  };
}
