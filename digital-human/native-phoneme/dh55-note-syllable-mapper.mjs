/**
 * DH-55 maps DH-54 pitch-region candidates to DH-46 syllables.
 * Only fully contained, single-syllable note regions are exported for DH-53.
 */
const finite = Number.isFinite;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
export function mapNoteCandidatesToSyllables({
  lyricTimeline,
  noteTimeline,
  minOverlapRatio = 0.8
} = {}) {
  assert(lyricTimeline?.method === "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
    "DH46_TIMELINE_REQUIRED");
  assert(noteTimeline?.method === "DH54_CPU_PITCH_REGION_NOTE_CANDIDATES",
    "DH54_NOTE_TIMELINE_REQUIRED");
  assert(Array.isArray(lyricTimeline.syllables) && lyricTimeline.syllables.length > 0,
    "DH46_SYLLABLES_REQUIRED");
  assert(Array.isArray(noteTimeline.noteCandidates), "DH54_NOTE_CANDIDATES_REQUIRED");
  assert(finite(lyricTimeline.durationMs) && lyricTimeline.durationMs > 0,
    "LYRIC_DURATION_INVALID");
  assert(finite(minOverlapRatio) && minOverlapRatio > 0 && minOverlapRatio <= 1,
    "MIN_OVERLAP_RATIO_INVALID");
  let previousSyllableEnd = -Infinity;
  const syllableIds = new Set();
  for (const syllable of lyricTimeline.syllables) {
    assert(syllable && typeof syllable.id === "string" && syllable.id.trim() &&
      !syllableIds.has(syllable.id) && finite(syllable.startMs) &&
      finite(syllable.endMs) && syllable.startMs >= previousSyllableEnd &&
      syllable.startMs >= 0 && syllable.endMs > syllable.startMs &&
      syllable.endMs <= lyricTimeline.durationMs, "SYLLABLE_INTERVAL_INVALID");
    syllableIds.add(syllable.id);
    previousSyllableEnd = syllable.endMs;
  }
  let previousNoteEnd = -Infinity;
  for (const note of noteTimeline.noteCandidates) {
    assert(note && finite(note.startMs) && finite(note.endMs) &&
      note.startMs >= previousNoteEnd && note.endMs > note.startMs &&
      note.startMs >= 0 && note.endMs <= lyricTimeline.durationMs &&
      Number.isInteger(note.midiNote) && note.midiNote >= 0 && note.midiNote <= 127,
      "NOTE_CANDIDATE_INVALID");
    previousNoteEnd = note.endMs;
  }
  const assignments = noteTimeline.noteCandidates.map((note, index) => {
    const overlaps = lyricTimeline.syllables.map(syllable => {
      const overlapMs = Math.max(0, Math.min(note.endMs, syllable.endMs) -
        Math.max(note.startMs, syllable.startMs));
      return { syllableId: syllable.id, overlapMs, ratio: overlapMs / (note.endMs - note.startMs),
        syllableStartMs: syllable.startMs, syllableEndMs: syllable.endMs };
    }).filter(item => item.overlapMs > 0);
    const containing = overlaps.filter(item =>
      note.startMs >= item.syllableStartMs && note.endMs <= item.syllableEndMs);
    if (containing.length === 1 && containing[0].ratio >= minOverlapRatio) {
      const owner = containing[0];
      return {
        candidateIndex: index,
        status: "ASSIGNED_REVIEW_REQUIRED",
        accepted: false,
        syllableId: owner.syllableId,
        overlapRatio: Number(owner.ratio.toFixed(4)),
        noteEvent: {
          syllableId: owner.syllableId,
          startMs: note.startMs,
          endMs: note.endMs,
          midiNote: note.midiNote
        }
      };
    }
    const reason = overlaps.length > 1 ? "CROSSES_SYLLABLE_BOUNDARY" :
      overlaps.length === 0 ? "OUTSIDE_LYRIC_INTERVAL" :
      "NOT_FULLY_CONTAINED_IN_SYLLABLE";
    return {
      candidateIndex: index,
      status: "MANUAL_REVIEW_REQUIRED",
      accepted: false,
      syllableId: null,
      overlapRatio: Number(Math.max(0, ...overlaps.map(item => item.ratio)).toFixed(4)),
      reason,
      noteEvent: null
    };
  });
  const noteEventsForDh53 = assignments
    .filter(item => item.noteEvent)
    .map(item => item.noteEvent);
  return {
    schemaVersion: "1.0.0",
    method: "DH55_DH54_NOTE_TO_DH46_SYLLABLE_MAPPING",
    noteEventsForDh53,
    assignments,
    summary: {
      candidateCount: assignments.length,
      assignedCount: noteEventsForDh53.length,
      manualReviewCount: assignments.length - noteEventsForDh53.length,
      acceptedCount: 0
    },
    requiresHumanReview: true,
    automaticBoundaryCorrection: false,
    modelTraining: false,
    modelInference: false,
    limitations: [
      "A note candidate is assigned only when its complete interval lies inside exactly one lyric syllable.",
      "Candidates crossing syllable boundaries are not clipped or silently reassigned.",
      "DH-54 pitch and onset estimates may be wrong due to accompaniment, octave errors, vibrato, or transients.",
      "Assigned events remain unaccepted and must be reviewed before being passed to DH-53.",
      "No forced alignment, note transcription, lyric recognition, or model training is performed."
    ]
  };
}
