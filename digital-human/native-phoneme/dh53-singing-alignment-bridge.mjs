/**
 * DH-53 joins human-reviewed DH-46 lyric/phone timing with DH-51 pitch analysis
 * and DH-52 contour candidates, producing a DH-20-compatible phoneme input.
 * It does not infer, shift, or fabricate any alignment boundary.
 */
const finite = Number.isFinite;
const SHA256 = /^[a-f0-9]{64}$/i;
function requireValue(ok, code) {
  if (!ok) throw new TypeError(code);
}
function sameHash(a, b) {
  return a == null || b == null || a.toLowerCase() === b.toLowerCase();
}
function assertHashCompatibility(...hashes) {
  const present = hashes.filter(value => value != null);
  requireValue(present.every(value => typeof value === "string" && SHA256.test(value)),
    "SOURCE_AUDIO_SHA256_INVALID");
  requireValue(present.every(value => value.toLowerCase() === present[0].toLowerCase()),
    "SOURCE_AUDIO_HASH_MISMATCH");
  return present[0]?.toLowerCase() ?? null;
}
function validateFrames(frames, durationMs) {
  requireValue(Array.isArray(frames), "DH51_FRAMES_REQUIRED");
  let previous = -Infinity;
  for (const frame of frames) {
    requireValue(frame && finite(frame.timeMs) && frame.timeMs > previous &&
      frame.timeMs >= 0 && frame.timeMs <= durationMs, "DH51_FRAME_TIME_INVALID");
    previous = frame.timeMs;
  }
}
export function buildSingingAlignmentBridge({
  lyricTimeline,
  melodyAnalysis,
  contourAnalysis,
  noteEvents = []
} = {}) {
  requireValue(lyricTimeline?.method === "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
    "DH46_TIMELINE_REQUIRED");
  requireValue(melodyAnalysis?.method === "DH51_MELODY_REFERENCE_RELATIVE_F0_ANALYSIS",
    "DH51_ANALYSIS_REQUIRED");
  requireValue(contourAnalysis?.method === "DH52_REVIEWABLE_SINGING_CONTOUR_HEURISTICS",
    "DH52_ANALYSIS_REQUIRED");
  requireValue(Array.isArray(lyricTimeline.syllables) && lyricTimeline.syllables.length > 0,
    "DH46_SYLLABLES_REQUIRED");
  requireValue(Array.isArray(lyricTimeline.phonemeTimeline?.phonemes),
    "DH46_PHONEME_TIMELINE_REQUIRED");
  requireValue(Array.isArray(melodyAnalysis.syllableContours) &&
    Array.isArray(contourAnalysis.syllables), "ANALYSIS_SYLLABLES_REQUIRED");
  requireValue(Array.isArray(noteEvents), "NOTE_EVENTS_ARRAY_INVALID");
  const durationMs = lyricTimeline.durationMs;
  requireValue(finite(durationMs) && durationMs > 0 && durationMs <= 600000,
    "DURATION_MS_INVALID");
  const sourceAudioSha256 = assertHashCompatibility(
    lyricTimeline.sourceAudioSha256,
    lyricTimeline.phonemeTimeline.sourceAudioSha256
  );
  requireValue(sameHash(sourceAudioSha256, melodyAnalysis.sourceAudioSha256) &&
    sameHash(sourceAudioSha256, contourAnalysis.sourceAudioSha256),
    "SOURCE_AUDIO_HASH_MISMATCH");
  validateFrames(melodyAnalysis.frames, durationMs);

  const lyricById = new Map(lyricTimeline.syllables.map(item => [item.id, item]));
  requireValue(lyricById.size === lyricTimeline.syllables.length, "DUPLICATE_SYLLABLE_ID");
  const melodyById = new Map(melodyAnalysis.syllableContours.map(item => [item.syllableId, item]));
  const contourById = new Map(contourAnalysis.syllables.map(item => [item.syllableId, item]));
  requireValue(melodyById.size === melodyAnalysis.syllableContours.length &&
    contourById.size === contourAnalysis.syllables.length, "DUPLICATE_ANALYSIS_SYLLABLE_ID");
  requireValue(melodyById.size === lyricById.size && contourById.size === lyricById.size,
    "SYLLABLE_COUNT_MISMATCH");
  for (const id of lyricById.keys()) {
    requireValue(melodyById.has(id) && contourById.has(id), "SYLLABLE_ANALYSIS_MISSING:" + id);
  }
  for (const id of melodyById.keys()) requireValue(lyricById.has(id), "UNKNOWN_MELODY_SYLLABLE:" + id);
  for (const id of contourById.keys()) requireValue(lyricById.has(id), "UNKNOWN_CONTOUR_SYLLABLE:" + id);

  const notesBySyllable = new Map();
  for (const note of noteEvents) {
    const syllable = note && lyricById.get(note.syllableId);
    requireValue(syllable && finite(note.startMs) && finite(note.endMs) &&
      note.startMs >= syllable.startMs && note.endMs <= syllable.endMs &&
      note.endMs > note.startMs && Number.isInteger(note.midiNote) &&
      note.midiNote >= 0 && note.midiNote <= 127, "NOTE_EVENT_INVALID");
    const list = notesBySyllable.get(note.syllableId) ?? [];
    if (list.length) requireValue(note.startMs >= list[list.length - 1].endMs,
      "NOTE_EVENT_ORDER_INVALID");
    list.push({ startMs: note.startMs, endMs: note.endMs, midiNote: note.midiNote });
    notesBySyllable.set(note.syllableId, list);
  }

  const singingSyllables = lyricTimeline.syllables.map(syllable => {
    const melody = melodyById.get(syllable.id);
    const contour = contourById.get(syllable.id);
    requireValue(Number.isInteger(syllable.tone) && syllable.tone >= 1 && syllable.tone <= 5,
      "LEXICAL_TONE_INVALID:" + syllable.id);
    requireValue(finite(syllable.startMs) && finite(syllable.endMs) &&
      syllable.startMs >= 0 && syllable.endMs > syllable.startMs &&
      syllable.endMs <= durationMs, "SYLLABLE_INTERVAL_INVALID:" + syllable.id);
    if (contour.startMs != null || contour.endMs != null) {
      requireValue(contour.startMs === syllable.startMs && contour.endMs === syllable.endMs,
        "CONTOUR_INTERVAL_MISMATCH:" + syllable.id);
    }
    return {
      id: syllable.id,
      text: syllable.text,
      pinyin: syllable.pinyin,
      lexicalTone: syllable.tone,
      lexicalToneSource: "DH46_HUMAN_REVIEWED_ANNOTATION",
      reviewed: syllable.reviewed === true,
      startMs: syllable.startMs,
      endMs: syllable.endMs,
      phones: syllable.phones.map(phone => ({
        symbol: phone.symbol, startMs: phone.startMs, endMs: phone.endMs,
        confidence: phone.confidence ?? null
      })),
      melodyRelativePitch: {
        medianResidualCents: melody.medianResidualCents ?? null,
        minResidualCents: melody.minResidualCents ?? null,
        maxResidualCents: melody.maxResidualCents ?? null,
        residualSlopeCentsPerSecond: melody.residualSlopeCentsPerSecond ?? null,
        melodyReferenceCoverage: melody.melodyReferenceCoverage ?? null
      },
      contour: {
        voicedCoverage: contour.voicedCoverage,
        residualPitch: contour.residualPitch,
        candidates: contour.candidates,
        accepted: false
      },
      noteEvents: notesBySyllable.get(syllable.id) ?? []
    };
  });

  const phonemes = lyricTimeline.phonemeTimeline.phonemes.map(phone => ({
    symbol: phone.symbol,
    start: phone.start,
    end: phone.end,
    confidence: phone.confidence ?? null,
    syllableId: phone.syllableId,
    text: phone.text,
    pinyin: phone.pinyin,
    tone: phone.tone
  }));
  for (const phone of phonemes) {
    requireValue(typeof phone.symbol === "string" && finite(phone.start) &&
      finite(phone.end) && phone.start >= 0 && phone.end > phone.start &&
      phone.end <= durationMs / 1000 && lyricById.has(phone.syllableId),
      "DH20_PHONEME_EVENT_INVALID");
  }
  return {
    schemaVersion: "1.0.0",
    method: "DH53_DH46_DH51_DH52_SINGING_ALIGNMENT_BRIDGE",
    durationSeconds: durationMs / 1000,
    sourceAudioSha256,
    singingSyllables,
    dh20Input: {
      durationSeconds: durationMs / 1000,
      sourceAudioSha256,
      phonemes
    },
    alignmentStatus: lyricTimeline.alignmentStatus,
    requiresHumanReview: true,
    automaticBoundaryInference: false,
    modelTraining: false,
    modelInference: false,
    deployment: false,
    summary: {
      syllableCount: singingSyllables.length,
      phonemeCount: phonemes.length,
      reviewedSyllables: singingSyllables.filter(item => item.reviewed).length,
      noteEventCount: noteEvents.length,
      contourCandidateCount: singingSyllables.reduce((sum, item) => sum + item.contour.candidates.length, 0)
    },
    limitations: [
      "DH-53 joins existing reviewed timestamps; it does not infer or adjust lyric, syllable, or phoneme boundaries.",
      "Lexical tone labels remain DH-46 human annotations and are never replaced by melody-relative pitch.",
      "DH-51 and DH-52 descriptors are advisory and may contain F0 or accompaniment errors.",
      "The dh20Input is structurally compatible with phonemesToVisemeTracks; actual DH-20 rendering and face deformation require separate integration tests.",
      "No ASR, G2P, forced alignment, note transcription, trained model, or automatic singing recognition is implemented."
    ]
  };
}
