/**
 * DH-53 reviewed music-note to lyric-syllable bridge.
 * Notes are human-annotated inputs; vowel extension outputs are suggestions only.
 */
const finite = Number.isFinite;
function assert(condition, code) { if (!condition) throw new TypeError(code); }

export function buildNoteSyllableBridge(lyricTimeline, noteAnnotations, {
  vowelPhoneSymbols = ["a", "e", "i", "o", "u", "v", "ə", "ɤ", "ɑ", "ɔ", "ɛ", "ɯ"]
} = {}) {
  assert(lyricTimeline?.method === "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
    "DH46_LYRIC_TIMELINE_REQUIRED");
  assert(lyricTimeline.alignmentStatus === "human_reviewed", "LYRIC_TIMELINE_NOT_REVIEWED");
  assert(Array.isArray(lyricTimeline.syllables) && lyricTimeline.syllables.length > 0,
    "LYRIC_SYLLABLES_REQUIRED");
  assert(Array.isArray(noteAnnotations) && noteAnnotations.length > 0, "NOTE_ANNOTATIONS_REQUIRED");
  assert(Array.isArray(vowelPhoneSymbols) && vowelPhoneSymbols.length > 0 &&
    vowelPhoneSymbols.every(x => typeof x === "string" && x.trim()), "VOWEL_PHONE_INVENTORY_REQUIRED");
  const syllables = new Map(lyricTimeline.syllables.map(s => [s.id, s]));
  const noteIds = new Set(), assigned = new Map();
  let previousStart = -Infinity, previousEnd = -Infinity;
  const notes = noteAnnotations.map((note, index) => {
    assert(note && typeof note.noteId === "string" && note.noteId.trim() &&
      !noteIds.has(note.noteId), "NOTE_ID_INVALID:" + index);
    noteIds.add(note.noteId);
    assert(typeof note.syllableId === "string" && syllables.has(note.syllableId),
      "NOTE_SYLLABLE_REFERENCE_INVALID:" + index);
    assert(finite(note.startMs) && finite(note.endMs) && note.startMs >= 0 &&
      note.endMs > note.startMs && note.endMs <= lyricTimeline.durationMs,
      "NOTE_INTERVAL_INVALID:" + index);
    assert(note.startMs >= previousStart && note.startMs >= previousEnd,
      "NOTE_ORDER_OR_OVERLAP_INVALID:" + index);
    assert(Number.isInteger(note.midi) && note.midi >= 0 && note.midi <= 127,
      "MIDI_NOTE_INVALID:" + index);
    assert(note.status === "approved" && note.reviewed === true,
      "NOTE_ANNOTATION_NOT_REVIEWED:" + index);
    assert(typeof note.reviewerId === "string" && note.reviewerId.trim(),
      "NOTE_REVIEWER_REQUIRED:" + index);
    if (!assigned.has(note.syllableId)) assigned.set(note.syllableId, []);
    assigned.get(note.syllableId).push(note);
    previousStart = note.startMs;
    previousEnd = note.endMs;
    return { noteId: note.noteId, syllableId: note.syllableId,
      startMs: note.startMs, endMs: note.endMs, midi: note.midi };
  });
  const mappings = [];
  const vowelHoldSuggestions = [];
  for (const syllable of lyricTimeline.syllables) {
    const mapped = assigned.get(syllable.id) || [];
    if (!mapped.length) {
      mappings.push({ syllableId: syllable.id, noteIds: [], status: "unmapped" });
      continue;
    }
    const first = mapped[0], last = mapped[mapped.length - 1];
    const melisma = mapped.length > 1;
    mappings.push({
      syllableId: syllable.id,
      noteIds: mapped.map(n => n.noteId),
      noteCount: mapped.length,
      startMs: first.startMs,
      endMs: last.endMs,
      status: melisma ? "multi_note_melisma" : "single_note"
    });
    const vowelPhones = syllable.phones.filter(p => vowelPhoneSymbols.includes(p.symbol));
    const vowel = vowelPhones.at(-1);
    if (vowel && last.endMs > vowel.endMs) {
      vowelHoldSuggestions.push({
        syllableId: syllable.id,
        phone: vowel.symbol,
        originalStartMs: vowel.startMs,
        originalEndMs: vowel.endMs,
        suggestedStartMs: vowel.startMs,
        suggestedEndMs: last.endMs,
        extensionMs: last.endMs - vowel.endMs,
        noteIds: mapped.map(n => n.noteId),
        reason: melisma ? "HUMAN_REVIEWED_MULTI_NOTE_MELISMA" : "HUMAN_REVIEWED_NOTE_SUSTAIN",
        accepted: false
      });
    }
  }
  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH53_REVIEWED_NOTE_SYLLABLE_BRIDGE",
    sourceAudioSha256: lyricTimeline.sourceAudioSha256 ?? null,
    noteTimeline: notes,
    syllableMappings: mappings,
    vowelHoldSuggestions,
    summary: {
      syllableCount: lyricTimeline.syllables.length,
      mappedSyllables: mappings.filter(x => x.status !== "unmapped").length,
      melismaSyllables: mappings.filter(x => x.status === "multi_note_melisma").length,
      vowelHoldSuggestions: vowelHoldSuggestions.length
    },
    modelInference: false,
    automaticTimingMutation: false,
    uploaded: false,
    limitations: [
      "Musical note events must be human-annotated and reviewed; no pitch or note transcription is performed.",
      "Vowel extension is a suggestion and never changes the DH-46 source phoneme timeline.",
      "The supplied vowel phone inventory must match the caller's phoneme inventory.",
      "This bridge does not infer rhythm, meter, lyric text, or audio-to-note alignment."
    ]
  });
}
