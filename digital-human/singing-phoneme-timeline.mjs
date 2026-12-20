// AIVAULT DH-30: score-constrained singing phoneme timeline.
const fail = message => { throw new TypeError(message); };
const MAX_DURATION_SECONDS = 600;
const MAX_SYLLABLES = 4000;
const MAX_NOTES = 20000;
const KINDS = new Set(['consonant', 'vowel']);

function validateSyllables(syllables) {
  if (!Array.isArray(syllables) || syllables.length < 1 || syllables.length > MAX_SYLLABLES) {
    fail('syllables 必須是 1–4,000 筆');
  }
  syllables.forEach((unit, index) => {
    if (!unit || typeof unit.text !== 'string' || !unit.text.trim()) fail('音節文字無效，索引 ' + index);
    if (!Number.isInteger(unit.sourceCodePoint) || unit.sourceCodePoint < 0) fail('sourceCodePoint 無效，索引 ' + index);
    if ((unit.sourceUtf16Start == null) !== (unit.sourceUtf16End == null)) fail('sourceUtf16Start/sourceUtf16End 必須同時提供');
    if (unit.sourceUtf16Start != null && (!Number.isInteger(unit.sourceUtf16Start) || !Number.isInteger(unit.sourceUtf16End) || unit.sourceUtf16Start < 0 || unit.sourceUtf16End <= unit.sourceUtf16Start)) fail('UTF-16 source offsets 無效');
    if (!Array.isArray(unit.phonemes) || unit.phonemes.length < 1 || unit.phonemes.length > 16) fail('每個音節必須有 1–16 個音素');
    let seenVowel = false;
    let seenCoda = false;
    for (const phone of unit.phonemes) {
      if (!phone || typeof phone.symbol !== 'string' || !phone.symbol.trim() || !KINDS.has(phone.kind)) {
        fail('音素必須有 symbol 及 consonant/vowel kind');
      }
      if (phone.kind === 'vowel') {
        if (seenCoda) fail('音節的母音必須位於聲母與韻尾之間');
        seenVowel = true;
      } else if (seenVowel) {
        seenCoda = true;
      }
    }
    if (!seenVowel) fail('每個歌唱音節至少需要一個母音音素');
    if (index > 0 && unit.sourceCodePoint <= syllables[index - 1].sourceCodePoint) {
      fail('sourceCodePoint 必須嚴格遞增');
    }
  });
}

function validateNotes(noteEvents, syllableCount) {
  if (!Array.isArray(noteEvents) || noteEvents.length < syllableCount || noteEvents.length > MAX_NOTES) {
    fail('noteEvents 數量必須足以覆蓋所有歌詞音節，且不得超過 20,000');
  }
  let lastStart = -1;
  let lastEnd = 0;
  let lastUnit = -1;
  const byUnit = Array.from({ length: syllableCount }, () => []);
  noteEvents.forEach((note, index) => {
    if (!note || !Number.isFinite(note.start) || !Number.isFinite(note.end) ||
        note.start < 0 || note.end <= note.start || note.start < lastStart || note.start < lastEnd) {
      fail('音符必須依時間排序且不得重疊，索引 ' + index);
    }
    if (!Number.isInteger(note.pitchMidi) || note.pitchMidi < 0 || note.pitchMidi > 127) {
      fail('pitchMidi 必須介於 0 至 127，索引 ' + index);
    }
    if (!Number.isInteger(note.lyricUnitIndex) || note.lyricUnitIndex < 0 || note.lyricUnitIndex >= syllableCount) {
      fail('lyricUnitIndex 超出歌詞音節範圍，索引 ' + index);
    }
    if (note.lyricUnitIndex < lastUnit) fail('音符的 lyricUnitIndex 不可倒退');
    lastStart = note.start;
    lastEnd = note.end;
    lastUnit = note.lyricUnitIndex;
    byUnit[note.lyricUnitIndex].push({ ...note, noteIndex: index });
  });
  for (let i = 0; i < byUnit.length; i++) {
    if (!byUnit[i].length) fail('歌詞音節 ' + i + ' 沒有對應音符');
  }
  return byUnit;
}

function addEvent(events, phone, start, end, note, unitIndex, role) {
  if (!(end > start)) return;
  events.push(Object.freeze({
    symbol: phone.symbol,
    kind: phone.kind,
    role,
    start,
    end,
    durationSeconds: end - start,
    noteIndex: note.noteIndex,
    pitchMidi: note.pitchMidi,
    lyricUnitIndex: unitIndex
  }));
}

/**
 * Build a deterministic singing timeline from caller-supplied lyric phonemes
 * and a monophonic melody note sequence. Repeated notes assigned to one lyric
 * unit form melisma: the vowel is emitted once per note, preserving note pitch
 * and note boundaries. This is score-constrained scheduling, not audio ASR.
 */
export function buildSingingPhonemeTimeline({
  syllables,
  noteEvents,
  durationSeconds,
  sourceAudioSha256 = null,
  sourceScoreId = null
}, {
  maxConsonantSeconds = 0.08,
  edgeRatio = 0.15
} = {}) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > MAX_DURATION_SECONDS) {
    fail('durationSeconds 必須介於 0 至 600 秒');
  }
  if (sourceAudioSha256 !== null && !/^[a-f0-9]{64}$/i.test(sourceAudioSha256)) {
    fail('sourceAudioSha256 必須是 64 位十六進位 SHA-256');
  }
  if (sourceScoreId !== null && (typeof sourceScoreId !== 'string' || !sourceScoreId.trim() || sourceScoreId.length > 128)) {
    fail('sourceScoreId 必須是 1–128 字元');
  }
  if (!Number.isFinite(maxConsonantSeconds) || maxConsonantSeconds <= 0 || maxConsonantSeconds > 0.2) {
    fail('maxConsonantSeconds 必須介於 0 至 0.2 秒');
  }
  if (!Number.isFinite(edgeRatio) || edgeRatio <= 0 || edgeRatio > 0.3) {
    fail('edgeRatio 必須大於 0 且不得超過 0.3');
  }
  validateSyllables(syllables);
  const byUnit = validateNotes(noteEvents, syllables.length);
  const finalNote = noteEvents[noteEvents.length - 1];
  if (finalNote.end > durationSeconds) fail('音符結束時間超出 durationSeconds');

  const phonemes = [];
  const syllableTimeline = [];
  const melismaGroups = [];

  for (let unitIndex = 0; unitIndex < syllables.length; unitIndex++) {
    const unit = syllables[unitIndex];
    const notes = byUnit[unitIndex];
    const phones = unit.phonemes;
    let firstVowel = phones.findIndex(p => p.kind === 'vowel');
    let lastVowel = -1;
    for (let i = phones.length - 1; i >= 0; i--) {
      if (phones[i].kind === 'vowel') { lastVowel = i; break; }
    }
    const onsets = phones.slice(0, firstVowel);
    const nuclei = phones.slice(firstVowel, lastVowel + 1);
    const codas = phones.slice(lastVowel + 1);
    const first = notes[0], last = notes[notes.length - 1];
    const onsetWindow = onsets.length ? Math.min(maxConsonantSeconds, (first.end - first.start) * edgeRatio) : 0;
    const codaWindow = codas.length ? Math.min(maxConsonantSeconds, (last.end - last.start) * edgeRatio) : 0;

    onsets.forEach((phone, i) => {
      const start = first.start + onsetWindow * i / onsets.length;
      const end = first.start + onsetWindow * (i + 1) / onsets.length;
      addEvent(phonemes, phone, start, end, first, unitIndex, 'ONSET');
    });

    const vowelIntervals = notes.map((note, i) => ({
      note,
      start: note.start + (i === 0 ? onsetWindow : 0),
      end: note.end - (i === notes.length - 1 ? codaWindow : 0)
    })).filter(x => x.end > x.start);
    const available = vowelIntervals.reduce((sum, x) => sum + x.end - x.start, 0);
    if (!(available > 0)) fail('音符太短，無法保留母音時長；請調整音符或子音窗口');

    // Split multiple vocalic phones proportionally across the available sung
    // duration; a single nucleus is naturally held across every melisma note.
    // Each phone scans the bounded note intervals once (O(phones × notes)).
    const totalVowelDuration = available;
    let intervalGlobalStart = 0;
    const indexedIntervals = vowelIntervals.map(interval => {
      const start = intervalGlobalStart;
      intervalGlobalStart += interval.end - interval.start;
      return { ...interval, globalStart: start, globalEnd: intervalGlobalStart };
    });
    for (let phoneIndex = 0; phoneIndex < nuclei.length; phoneIndex++) {
      const phoneGlobalStart = totalVowelDuration * phoneIndex / nuclei.length;
      const phoneGlobalEnd = totalVowelDuration * (phoneIndex + 1) / nuclei.length;
      for (const interval of indexedIntervals) {
        if (interval.globalEnd <= phoneGlobalStart) continue;
        if (interval.globalStart >= phoneGlobalEnd) break;
        const overlapStart = Math.max(phoneGlobalStart, interval.globalStart);
        const overlapEnd = Math.min(phoneGlobalEnd, interval.globalEnd);
        if (overlapEnd <= overlapStart) continue;
        const start = interval.start + (overlapStart - interval.globalStart);
        const end = interval.start + (overlapEnd - interval.globalStart);
        addEvent(phonemes, nuclei[phoneIndex], start, end, interval.note, unitIndex, 'VOWEL_HOLD');
      }
    }

    codas.forEach((phone, i) => {
      const start = last.end - codaWindow + codaWindow * i / codas.length;
      const end = last.end - codaWindow + codaWindow * (i + 1) / codas.length;
      addEvent(phonemes, phone, start, end, last, unitIndex, 'CODA');
    });

    const noteStart = first.start, noteEnd = last.end;
    syllableTimeline.push(Object.freeze({
      lyricUnitIndex: unitIndex,
      text: unit.text,
      sourceCodePoint: unit.sourceCodePoint,
      sourceUtf16Start: unit.sourceUtf16Start ?? null,
      sourceUtf16End: unit.sourceUtf16End ?? null,
      start: noteStart,
      end: noteEnd,
      durationSeconds: noteEnd - noteStart,
      noteIndices: Object.freeze(notes.map(n => n.noteIndex)),
      noteCount: notes.length
    }));
    if (notes.length > 1) melismaGroups.push(Object.freeze({
      lyricUnitIndex: unitIndex,
      text: unit.text,
      noteIndices: Object.freeze(notes.map(n => n.noteIndex)),
      start: noteStart,
      end: noteEnd,
      noteCount: notes.length,
      pitchMidi: Object.freeze(notes.map(n => n.pitchMidi))
    }));
  }

  phonemes.sort((a, b) => a.start - b.start || a.end - b.end || a.lyricUnitIndex - b.lyricUnitIndex);
  for (let i = 0; i < phonemes.length; i++) {
    if (phonemes[i].start < 0 || phonemes[i].end > durationSeconds || phonemes[i].end <= phonemes[i].start) {
      fail('產生的音素時間軸超出音訊範圍');
    }
    if (i > 0 && phonemes[i].start < phonemes[i - 1].start) fail('音素時間軸排序錯誤');
  }

  return Object.freeze({
    version: 'aivault-singing-phoneme-timeline-v1',
    durationSeconds,
    timeUnit: 'seconds',
    phonemes: Object.freeze(phonemes),
    syllableTimeline: Object.freeze(syllableTimeline),
    melismaGroups: Object.freeze(melismaGroups),
    sourceAudioSha256,
    sourceScoreId,
    alignmentStatus: 'SCORE_CONSTRAINED_ESTIMATE_REQUIRES_REVIEW',
    provenance: Object.freeze({
      lyricSource: 'CALLER_SUPPLIED_G2P_PHONEMES',
      noteSource: 'CALLER_SUPPLIED_MELODY_EVENTS',
      audioRecognitionPerformed: false,
      noteDetectionPerformed: false
    }),
    limitations: Object.freeze([
      'NO_AUDIO_ASR_OR_AUTOMATIC_NOTE_TRANSCRIPTION',
      'MONOPHONIC_MELODY_EVENTS_ONLY',
      'LYRIC_TO_NOTE_ASSIGNMENT_IS_CALLER_SUPPLIED',
      'CONSONANT_WINDOWS_ARE_HEURISTIC',
      'SINGING_TIMING_REQUIRES_REAL_AUDIO_VALIDATION'
    ])
  });
}

export function validateSingingPhonemeTimeline(input, options = {}) {
  const result = buildSingingPhonemeTimeline(input, options);
  return Object.freeze({
    valid: true,
    phonemeCount: result.phonemes.length,
    syllableCount: result.syllableTimeline.length,
    melismaCount: result.melismaGroups.length,
    durationSeconds: result.durationSeconds,
    alignmentStatus: result.alignmentStatus
  });
}
