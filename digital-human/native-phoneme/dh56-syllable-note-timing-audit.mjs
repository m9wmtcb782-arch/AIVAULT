/**
 * DH-56 audits timing relationships between DH-46 syllables/phones and
 * DH-54 note/onset candidates routed through DH-55. It never edits timestamps.
 */
const finite = Number.isFinite;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function unionDuration(intervals) {
  if (!intervals.length) return 0;
  const sorted = intervals.slice().sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  let start = sorted[0].startMs, end = sorted[0].endMs, total = 0;
  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i];
    if (item.startMs <= end) end = Math.max(end, item.endMs);
    else { total += end - start; start = item.startMs; end = item.endMs; }
  }
  return total + end - start;
}
function nearestOnset(onsets, timeMs, toleranceMs) {
  let best = null;
  for (const onset of onsets) {
    const distanceMs = Math.abs(onset.timeMs - timeMs);
    if (distanceMs <= toleranceMs && (!best || distanceMs < best.distanceMs)) {
      best = { timeMs: onset.timeMs, distanceMs: Number(distanceMs.toFixed(3)),
        spectralFlux: onset.spectralFlux };
    }
  }
  return best;
}
function round(value) { return Number(value.toFixed(3)); }
export function auditSyllableNoteTiming({
  lyricTimeline,
  noteTimeline,
  noteMapping,
  thresholds = {}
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
    Array.isArray(noteTimeline.onsetCandidates), "DH54_CANDIDATE_ARRAYS_REQUIRED");
  assert(Array.isArray(noteMapping.assignments) &&
    Array.isArray(noteMapping.noteEventsForDh53), "DH55_ASSIGNMENTS_REQUIRED");
  const durationMs = lyricTimeline.durationMs;
  assert(finite(durationMs) && durationMs > 0 && durationMs <= 600000,
    "DURATION_MS_INVALID");
  const config = {
    onsetToleranceMs: thresholds.onsetToleranceMs ?? 120,
    lateStartToleranceMs: thresholds.lateStartToleranceMs ?? 100,
    earlyEndToleranceMs: thresholds.earlyEndToleranceMs ?? 100,
    maxInternalGapMs: thresholds.maxInternalGapMs ?? 90
  };
  for (const [key, value] of Object.entries(config)) {
    assert(finite(value) && value >= 0 && value <= 5000, "THRESHOLD_INVALID:" + key);
  }
  assert(noteMapping.assignments.length === noteTimeline.noteCandidates.length,
    "DH55_ASSIGNMENT_COUNT_MISMATCH");
  const syllableById = new Map();
  let previousSyllableEnd = -Infinity;
  for (const syllable of lyricTimeline.syllables) {
    assert(syllable && typeof syllable.id === "string" && syllable.id.trim() &&
      !syllableById.has(syllable.id) && finite(syllable.startMs) &&
      finite(syllable.endMs) && syllable.startMs >= previousSyllableEnd &&
      syllable.startMs >= 0 && syllable.endMs > syllable.startMs &&
      syllable.endMs <= durationMs && Array.isArray(syllable.phones),
      "SYLLABLE_INTERVAL_INVALID");
    let previousPhoneEnd = -Infinity;
    for (const phone of syllable.phones) {
      assert(phone && typeof phone.symbol === "string" && phone.symbol.trim() &&
        finite(phone.startMs) && finite(phone.endMs) &&
        phone.startMs >= syllable.startMs && phone.endMs <= syllable.endMs &&
        phone.startMs >= previousPhoneEnd && phone.endMs > phone.startMs,
        "PHONE_INTERVAL_INVALID");
      previousPhoneEnd = phone.endMs;
    }
    syllableById.set(syllable.id, syllable);
    previousSyllableEnd = syllable.endMs;
  }
  const noteBySyllable = new Map([...syllableById.keys()].map(id => [id, []]));
  const assignedEvents = [];
  const seenCandidateIndexes = new Set();
  for (const assignment of noteMapping.assignments) {
    assert(assignment && Number.isInteger(assignment.candidateIndex) &&
      assignment.candidateIndex >= 0 &&
      assignment.candidateIndex < noteTimeline.noteCandidates.length &&
      !seenCandidateIndexes.has(assignment.candidateIndex),
      "DH55_ASSIGNMENT_INDEX_INVALID");
    seenCandidateIndexes.add(assignment.candidateIndex);
    const candidate = noteTimeline.noteCandidates[assignment.candidateIndex];
    if (assignment.noteEvent) {
      const event = assignment.noteEvent;
      assert(assignment.accepted === false && assignment.status === "ASSIGNED_REVIEW_REQUIRED" &&
        syllableById.has(event.syllableId) && finite(event.startMs) &&
        finite(event.endMs) && event.startMs === candidate.startMs &&
        event.endMs === candidate.endMs && event.midiNote === candidate.midiNote &&
        event.startMs >= syllableById.get(event.syllableId).startMs &&
        event.endMs <= syllableById.get(event.syllableId).endMs,
        "DH55_EVENT_CANDIDATE_MISMATCH");
      const list = noteBySyllable.get(event.syllableId);
      if (list.length) assert(event.startMs >= list[list.length - 1].endMs,
        "SYLLABLE_NOTE_ORDER_INVALID");
      list.push({ startMs: event.startMs, endMs: event.endMs, midiNote: event.midiNote });
      assignedEvents.push(event);
    } else {
      assert(assignment.accepted === false &&
        assignment.status === "MANUAL_REVIEW_REQUIRED", "DH55_UNASSIGNED_STATUS_INVALID");
    }
  }
  assert(seenCandidateIndexes.size === noteTimeline.noteCandidates.length,
    "DH55_ASSIGNMENT_COVERAGE_MISMATCH");
  assert(assignedEvents.length === noteMapping.noteEventsForDh53.length,
    "DH55_EXPORT_COUNT_MISMATCH");
  for (let i = 0; i < assignedEvents.length; i++) {
    const a = assignedEvents[i], b = noteMapping.noteEventsForDh53[i];
    assert(a.syllableId === b.syllableId && a.startMs === b.startMs &&
      a.endMs === b.endMs && a.midiNote === b.midiNote, "DH55_EXPORT_MISMATCH");
  }
  let previousOnset = -Infinity;
  for (const onset of noteTimeline.onsetCandidates) {
    assert(onset && finite(onset.timeMs) && onset.timeMs >= 0 &&
      onset.timeMs <= durationMs && onset.timeMs > previousOnset &&
      finite(onset.spectralFlux) && onset.spectralFlux >= 0,
      "DH54_ONSET_INVALID");
    previousOnset = onset.timeMs;
  }
  const syllableAudits = lyricTimeline.syllables.map(syllable => {
    const notes = noteBySyllable.get(syllable.id);
    const phones = syllable.phones;
    const syllableDuration = syllable.endMs - syllable.startMs;
    const noteCoverageMs = unionDuration(notes);
    const phoneCoverageMs = unionDuration(phones);
    const firstNote = notes[0] ?? null;
    const lastNote = notes[notes.length - 1] ?? null;
    const internalGaps = [];
    for (let i = 1; i < notes.length; i++) {
      const gapMs = notes[i].startMs - notes[i - 1].endMs;
      if (gapMs > 0) internalGaps.push({ startMs: notes[i - 1].endMs,
        endMs: notes[i].startMs, durationMs: round(gapMs) });
    }
    const notePhoneOverlaps = notes.map(note => ({
      startMs: note.startMs,
      endMs: note.endMs,
      midiNote: note.midiNote,
      phones: phones.filter(phone =>
        Math.min(note.endMs, phone.endMs) > Math.max(note.startMs, phone.startMs))
        .map(phone => phone.symbol)
    }));
    const onsetHint = nearestOnset(noteTimeline.onsetCandidates, syllable.startMs,
      config.onsetToleranceMs);
    const startOffsetMs = firstNote ? round(firstNote.startMs - syllable.startMs) : null;
    const endOffsetMs = lastNote ? round(syllable.endMs - lastNote.endMs) : null;
    const flags = [];
    if (!notes.length) flags.push("NO_ASSIGNED_NOTE_CANDIDATE");
    if (notes.length > 1) flags.push("MULTI_NOTE_SYLLABLE_REVIEW");
    if (startOffsetMs !== null && startOffsetMs > config.lateStartToleranceMs)
      flags.push("NOTE_START_LATER_THAN_SYLLABLE");
    if (endOffsetMs !== null && endOffsetMs > config.earlyEndToleranceMs)
      flags.push("NOTE_END_EARLIER_THAN_SYLLABLE");
    if (internalGaps.some(gap => gap.durationMs > config.maxInternalGapMs))
      flags.push("LARGE_INTERNAL_NOTE_GAP");
    if (notes.some(note => !phones.some(phone =>
      Math.min(note.endMs, phone.endMs) > Math.max(note.startMs, phone.startMs))))
      flags.push("NOTE_WITHOUT_PHONE_OVERLAP");
    if (phones.some(phone => !notes.some(note =>
      Math.min(note.endMs, phone.endMs) > Math.max(note.startMs, phone.startMs))))
      flags.push("PHONE_WITHOUT_NOTE_OVERLAP");
    if (!onsetHint) flags.push("NO_NEARBY_SPECTRAL_ONSET_HINT");
    return {
      syllableId: syllable.id,
      text: syllable.text,
      pinyin: syllable.pinyin,
      reviewed: syllable.reviewed === true,
      intervalMs: { start: syllable.startMs, end: syllable.endMs },
      noteCount: notes.length,
      noteCoverageRatio: round(noteCoverageMs / syllableDuration),
      phoneCoverageRatio: round(phoneCoverageMs / syllableDuration),
      firstNoteStartOffsetMs: startOffsetMs,
      lastNoteEndOffsetMs: endOffsetMs,
      internalGaps,
      notePhoneOverlaps,
      nearestOnsetHint: onsetHint,
      flags,
      status: "REVIEW_REQUIRED"
    };
  });
  const allFlags = syllableAudits.flatMap(item => item.flags);
  return {
    schemaVersion: "1.0.0",
    method: "DH56_SYLLABLE_NOTE_TIMING_AUDIT",
    durationMs,
    syllableAudits,
    summary: {
      syllableCount: syllableAudits.length,
      assignedNoteCount: assignedEvents.length,
      unassignedNoteCount: noteMapping.summary?.manualReviewCount ??
        noteMapping.assignments.filter(item => !item.noteEvent).length,
      flaggedSyllableCount: syllableAudits.filter(item => item.flags.length).length,
      flagCounts: Object.fromEntries([...new Set(allFlags)].map(flag =>
        [flag, allFlags.filter(item => item === flag).length])),
      acceptedCount: 0
    },
    thresholds: config,
    requiresHumanReview: true,
    automaticBoundaryCorrection: false,
    automaticNoteAcceptance: false,
    modelTraining: false,
    modelInference: false,
    limitations: [
      "This module audits supplied timestamps and does not estimate or correct them.",
      "A spectral-flux onset can be a consonant, percussion transient, or accompaniment event.",
      "Phone overlap is temporal only; it does not establish phonetic or musical correctness.",
      "DH-54 pitch candidates may contain octave errors or accompaniment tracking.",
      "No forced alignment, ASR, source separation, melody transcription, or deployment is performed."
    ]
  };
}
