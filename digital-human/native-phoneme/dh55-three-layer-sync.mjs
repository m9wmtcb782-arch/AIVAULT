/**
 * DH-55 three-layer lyric/phoneme/music-note timeline compiler.
 * Joins already human-reviewed DH-46 and DH-53 timelines; it does not align raw audio.
 */
const finite = Number.isFinite;
function assert(condition, code) { if (!condition) throw new TypeError(code); }

export function compileThreeLayerSyncTimeline(lyricTimeline, noteBridge, {
  vowelPhoneSymbols = ["a", "e", "i", "o", "u", "v", "ə", "ɤ", "ɑ", "ɔ", "ɛ", "ɯ"]
} = {}) {
  assert(lyricTimeline?.method === "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE" &&
    lyricTimeline.alignmentStatus === "human_reviewed", "DH46_REVIEWED_TIMELINE_REQUIRED");
  assert(noteBridge?.method === "DH53_REVIEWED_NOTE_SYLLABLE_BRIDGE" &&
    noteBridge.automaticTimingMutation === false, "DH53_NOTE_BRIDGE_REQUIRED");
  assert(lyricTimeline.durationMs > 0 && finite(lyricTimeline.durationMs), "LYRIC_DURATION_INVALID");
  assert(lyricTimeline.sourceAudioSha256 === noteBridge.sourceAudioSha256,
    "SOURCE_AUDIO_HASH_MISMATCH");
  assert(Array.isArray(lyricTimeline.syllables) && lyricTimeline.syllables.length > 0,
    "LYRIC_SYLLABLES_REQUIRED");
  assert(Array.isArray(noteBridge.noteTimeline), "NOTE_TIMELINE_REQUIRED");
  assert(Array.isArray(vowelPhoneSymbols) && vowelPhoneSymbols.length > 0 &&
    vowelPhoneSymbols.every(x => typeof x === "string" && x.trim()), "VOWEL_PHONE_INVENTORY_INVALID");

  const syllables = new Map();
  for (const syllable of lyricTimeline.syllables) {
    assert(syllable && typeof syllable.id === "string" && syllable.id.trim() &&
      !syllables.has(syllable.id), "SYLLABLE_ID_INVALID");
    assert(finite(syllable.startMs) && finite(syllable.endMs) &&
      syllable.startMs >= 0 && syllable.endMs > syllable.startMs &&
      syllable.endMs <= lyricTimeline.durationMs, "SYLLABLE_INTERVAL_INVALID");
    assert(Array.isArray(syllable.phones) && syllable.phones.length > 0, "SYLLABLE_PHONES_REQUIRED");
    let priorEnd = syllable.startMs;
    for (const phone of syllable.phones) {
      assert(typeof phone.symbol === "string" && phone.symbol.trim() &&
        finite(phone.startMs) && finite(phone.endMs) &&
        phone.startMs >= syllable.startMs && phone.endMs <= syllable.endMs &&
        phone.endMs > phone.startMs && phone.startMs >= priorEnd, "PHONE_INTERVAL_INVALID");
      priorEnd = phone.endMs;
    }
    syllables.set(syllable.id, syllable);
  }

  const noteIds = new Set();
  const notesBySyllable = new Map();
  let priorNoteEnd = -Infinity;
  const notes = noteBridge.noteTimeline.map((note, index) => {
    assert(note && typeof note.noteId === "string" && note.noteId.trim() &&
      !noteIds.has(note.noteId), "NOTE_ID_INVALID:" + index);
    noteIds.add(note.noteId);
    const syllable = syllables.get(note.syllableId);
    assert(syllable, "NOTE_SYLLABLE_REFERENCE_INVALID:" + index);
    assert(finite(note.startMs) && finite(note.endMs) &&
      note.startMs >= syllable.startMs && note.endMs <= syllable.endMs &&
      note.endMs > note.startMs, "NOTE_OUTSIDE_SYLLABLE:" + index);
    assert(note.startMs >= priorNoteEnd, "NOTE_TIMELINE_OVERLAP_OR_ORDER_INVALID");
    assert(Number.isInteger(note.midi) && note.midi >= 0 && note.midi <= 127,
      "NOTE_MIDI_INVALID:" + index);
    priorNoteEnd = note.endMs;
    if (!notesBySyllable.has(note.syllableId)) notesBySyllable.set(note.syllableId, []);
    notesBySyllable.get(note.syllableId).push(note);
    return { ...note, layer: "music_note", reviewStatus: "human_reviewed" };
  });

  const phonemes = [];
  const syllableLayer = [];
  const vowelAssignments = [];
  for (const syllable of lyricTimeline.syllables) {
    const mappedNotes = notesBySyllable.get(syllable.id) || [];
    syllableLayer.push({
      syllableId: syllable.id, text: syllable.text, pinyin: syllable.pinyin, tone: syllable.tone,
      startMs: syllable.startMs, endMs: syllable.endMs,
      noteIds: mappedNotes.map(note => note.noteId),
      noteMappingStatus: mappedNotes.length > 1 ? "multi_note_melisma" :
        mappedNotes.length === 1 ? "single_note" : "unmapped"
    });
    const vowel = syllable.phones.filter(phone => vowelPhoneSymbols.includes(phone.symbol)).at(-1) ?? null;
    for (const phone of syllable.phones) {
      const assignedNotes = vowel && phone === vowel ? mappedNotes : [];
      phonemes.push({
        syllableId: syllable.id,
        text: syllable.text,
        pinyin: syllable.pinyin,
        tone: syllable.tone,
        phone: phone.symbol,
        startMs: phone.startMs,
        endMs: phone.endMs,
        noteIds: assignedNotes.map(note => note.noteId),
        layer: "phoneme",
        timingSource: "DH46_HUMAN_REVIEWED"
      });
    }
    if (vowel && mappedNotes.length) {
      const noteEnd = mappedNotes[mappedNotes.length - 1].endMs;
      if (noteEnd > vowel.endMs) vowelAssignments.push({
        syllableId: syllable.id,
        phone: vowel.symbol,
        originalEndMs: vowel.endMs,
        suggestedEndMs: noteEnd,
        extensionMs: noteEnd - vowel.endMs,
        accepted: false,
        requiresHumanReview: true
      });
    }
  }

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH55_THREE_LAYER_HUMAN_REVIEWED_SYNC",
    sourceAudioSha256: lyricTimeline.sourceAudioSha256,
    durationMs: lyricTimeline.durationMs,
    layers: {
      syllables: syllableLayer,
      phonemes,
      notes
    },
    vowelHoldSuggestions: vowelAssignments,
    summary: {
      syllableCount: syllableLayer.length,
      phonemeCount: phonemes.length,
      noteCount: notes.length,
      mappedSyllables: syllableLayer.filter(x => x.noteMappingStatus !== "unmapped").length,
      melismaSyllables: syllableLayer.filter(x => x.noteMappingStatus === "multi_note_melisma").length,
      pendingVowelExtensions: vowelAssignments.length
    },
    modelInference: false,
    automaticAlignment: false,
    automaticTimingMutation: false,
    uploaded: false,
    limitations: [
      "This joins reviewed annotations; it does not align raw audio, lyrics, phonemes, or musical notes.",
      "Note-to-syllable mapping is inherited from human-reviewed DH-53 input.",
      "Only monophonic note events are represented.",
      "Vowel extension suggestions never mutate source phoneme boundaries.",
      "The caller must provide the matching source-audio hash and compatible phoneme inventory."
    ]
  });
}
