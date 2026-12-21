/**
 * DH-56 diagnoses timing differences between DH-46 syllables, DH-54 acoustic
 * onset candidates, and DH-55 note-to-syllable assignments.
 * It never edits or auto-corrects any supplied timeline.
 */
const finite = Number.isFinite;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function nearest(items, timeMs, toleranceMs) {
  let best = null;
  for (const item of items) {
    const deltaMs = item.timeMs - timeMs;
    const distanceMs = Math.abs(deltaMs);
    if (distanceMs <= toleranceMs && (!best || distanceMs < best.distanceMs)) {
      best = { timeMs: item.timeMs, deltaMs: Number(deltaMs.toFixed(3)),
        distanceMs: Number(distanceMs.toFixed(3)), confidence: item.confidence ?? null };
    }
  }
  return best;
}
export function diagnoseSingingTimelineCalibration({
  lyricTimeline,
  noteMapping,
  noteTimeline,
  onsetToleranceMs = 120,
  warningOffsetMs = 80
} = {}) {
  assert(lyricTimeline?.method === "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
    "DH46_TIMELINE_REQUIRED");
  assert(noteMapping?.method === "DH55_DH54_NOTE_TO_DH46_SYLLABLE_MAPPING",
    "DH55_MAPPING_REQUIRED");
  assert(noteTimeline?.method === "DH54_CPU_PITCH_REGION_NOTE_CANDIDATES",
    "DH54_NOTE_TIMELINE_REQUIRED");
  assert(Array.isArray(lyricTimeline.syllables) && lyricTimeline.syllables.length > 0,
    "DH46_SYLLABLES_REQUIRED");
  assert(Array.isArray(noteMapping.assignments) &&
    Array.isArray(noteMapping.noteEventsForDh53), "DH55_ASSIGNMENTS_REQUIRED");
  assert(Array.isArray(noteTimeline.onsetCandidates), "DH54_ONSETS_REQUIRED");
  assert(finite(lyricTimeline.durationMs) && lyricTimeline.durationMs > 0,
    "DURATION_MS_INVALID");
  assert(finite(onsetToleranceMs) && onsetToleranceMs >= 0 && onsetToleranceMs <= 1000,
    "ONSET_TOLERANCE_INVALID");
  assert(finite(warningOffsetMs) && warningOffsetMs > 0 && warningOffsetMs <= 2000,
    "WARNING_OFFSET_INVALID");
  const syllableById = new Map();
  let previousEnd = -Infinity;
  for (const syllable of lyricTimeline.syllables) {
    assert(syllable && typeof syllable.id === "string" && syllable.id.trim() &&
      !syllableById.has(syllable.id) && finite(syllable.startMs) &&
      finite(syllable.endMs) && syllable.startMs >= previousEnd &&
      syllable.endMs > syllable.startMs && syllable.endMs <= lyricTimeline.durationMs,
      "SYLLABLE_INTERVAL_INVALID");
    syllableById.set(syllable.id, syllable);
    previousEnd = syllable.endMs;
  }
  const onsetCandidates = noteTimeline.onsetCandidates.map(item => {
    assert(item && finite(item.timeMs) && item.timeMs >= 0 &&
      item.timeMs <= lyricTimeline.durationMs, "ONSET_CANDIDATE_INVALID");
    return { timeMs: item.timeMs, confidence: item.confidence ?? null };
  }).sort((a, b) => a.timeMs - b.timeMs);
  const noteEventsBySyllable = new Map();
  for (const event of noteMapping.noteEventsForDh53) {
    const syllable = syllableById.get(event?.syllableId);
    assert(syllable && finite(event.startMs) && finite(event.endMs) &&
      event.startMs >= syllable.startMs && event.endMs <= syllable.endMs &&
      event.endMs > event.startMs && Number.isInteger(event.midiNote) &&
      event.midiNote >= 0 && event.midiNote <= 127, "MAPPED_NOTE_EVENT_INVALID");
    const list = noteEventsBySyllable.get(event.syllableId) ?? [];
    if (list.length) assert(event.startMs >= list[list.length - 1].endMs,
      "MAPPED_NOTE_EVENT_ORDER_INVALID");
    list.push(event);
    noteEventsBySyllable.set(event.syllableId, list);
  }
  const diagnostics = lyricTimeline.syllables.map(syllable => {
    const notes = noteEventsBySyllable.get(syllable.id) ?? [];
    const firstNote = notes[0] ?? null;
    const acousticOnset = nearest(onsetCandidates, syllable.startMs, onsetToleranceMs);
    const delta = firstNote ? firstNote.startMs - syllable.startMs : null;
    const absDelta = delta === null ? null : Math.abs(delta);
    let status = "NO_NOTE_CANDIDATE";
    if (firstNote) status = absDelta > warningOffsetMs
      ? "TIMING_REVIEW_REQUIRED" : "WITHIN_DIAGNOSTIC_THRESHOLD";
    return {
      syllableId: syllable.id,
      lyricStartMs: syllable.startMs,
      lyricEndMs: syllable.endMs,
      firstMappedNoteStartMs: firstNote?.startMs ?? null,
      firstNoteOffsetMs: delta === null ? null : Number(delta.toFixed(3)),
      nearbyAcousticOnset: acousticOnset,
      noteEventCount: notes.length,
      status,
      accepted: false,
      proposedCorrectionMs: null,
      note: "Offset is diagnostic only; no timeline boundary was changed."
    };
  });
  const counts = diagnostics.reduce((acc, item) => {
    acc[item.status] = (acc[item.status] ?? 0) + 1;
    return acc;
  }, {});
  return {
    schemaVersion: "1.0.0",
    method: "DH56_SINGING_TIMELINE_CALIBRATION_DIAGNOSTICS",
    diagnostics,
    summary: {
      syllableCount: diagnostics.length,
      mappedSyllableCount: diagnostics.filter(item => item.noteEventCount > 0).length,
      timingReviewCount: counts.TIMING_REVIEW_REQUIRED ?? 0,
      noNoteCandidateCount: counts.NO_NOTE_CANDIDATE ?? 0,
      withinThresholdCount: counts.WITHIN_DIAGNOSTIC_THRESHOLD ?? 0
    },
    thresholds: { onsetToleranceMs, warningOffsetMs },
    automaticCorrection: false,
    acceptedCorrections: 0,
    modelTraining: false,
    modelInference: false,
    limitations: [
      "Syllable starts are human-supplied DH-46 boundaries; a nearby spectral-flux peak is not proof of a sung onset.",
      "DH-54 spectral-flux candidates can be percussion or consonants, and pitch candidates can track accompaniment.",
      "The first mapped note may not represent the true vocal onset when note candidates are missing.",
      "No boundary is shifted, clipped, or accepted automatically; human review is mandatory."
    ]
  };
}
