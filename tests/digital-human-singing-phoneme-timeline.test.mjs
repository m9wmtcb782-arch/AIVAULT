import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSingingPhonemeTimeline, validateSingingPhonemeTimeline } from '../digital-human/singing-phoneme-timeline.mjs';

const syllables = [
  { text: '我', sourceCodePoint: 0, phonemes: [{ symbol: 'w', kind: 'consonant' }, { symbol: 'o', kind: 'vowel' }] },
  { text: '愛', sourceCodePoint: 1, phonemes: [{ symbol: 'ai', kind: 'vowel' }] },
  { text: '你', sourceCodePoint: 2, phonemes: [{ symbol: 'n', kind: 'consonant' }, { symbol: 'i', kind: 'vowel' }] }
];
const notes = [
  { start: 0, end: 0.5, pitchMidi: 60, lyricUnitIndex: 0 },
  { start: 0.5, end: 1.0, pitchMidi: 62, lyricUnitIndex: 1 },
  { start: 1.0, end: 1.7, pitchMidi: 64, lyricUnitIndex: 1 },
  { start: 1.7, end: 2.4, pitchMidi: 67, lyricUnitIndex: 1 },
  { start: 2.4, end: 2.9, pitchMidi: 65, lyricUnitIndex: 2 }
];

test('holds one vowel across repeated notes and records melisma pitch changes', () => {
  const result = buildSingingPhonemeTimeline({ syllables, noteEvents: notes, durationSeconds: 3 });
  const love = result.phonemes.filter(x => x.lyricUnitIndex === 1);
  assert.equal(love.length, 3);
  assert.ok(love.every(x => x.symbol === 'ai' && x.kind === 'vowel' && x.role === 'VOWEL_HOLD'));
  assert.deepEqual(love.map(x => x.pitchMidi), [62, 64, 67]);
  assert.equal(result.melismaGroups.length, 1);
  assert.equal(result.melismaGroups[0].noteCount, 3);
});

test('places onset consonants only at the first note and preserves source offsets', () => {
  const result = buildSingingPhonemeTimeline({ syllables, noteEvents: notes, durationSeconds: 3 });
  const onset = result.phonemes.filter(x => x.lyricUnitIndex === 2 && x.role === 'ONSET');
  const vowel = result.phonemes.filter(x => x.lyricUnitIndex === 2 && x.role === 'VOWEL_HOLD');
  assert.equal(onset.length, 1);
  assert.equal(onset[0].noteIndex, 4);
  assert.equal(vowel[0].start, onset[0].end);
  assert.equal(result.syllableTimeline[2].sourceCodePoint, 2);
});

test('does not stretch a vowel through a rest between melody notes', () => {
  const one = [{ text: '啊', sourceCodePoint: 0, phonemes: [{ symbol: 'a', kind: 'vowel' }] }];
  const separated = [
    { start: 0, end: 0.4, pitchMidi: 60, lyricUnitIndex: 0 },
    { start: 0.8, end: 1.2, pitchMidi: 62, lyricUnitIndex: 0 }
  ];
  const result = buildSingingPhonemeTimeline({ syllables: one, noteEvents: separated, durationSeconds: 1.5 });
  assert.equal(result.phonemes.length, 2);
  assert.equal(result.phonemes[0].end, 0.4);
  assert.equal(result.phonemes[1].start, 0.8);
});

test('rejects syllables without a vowel nucleus', () => {
  const invalid = [{ text: 'ㄅ', sourceCodePoint: 0, phonemes: [{ symbol: 'b', kind: 'consonant' }] }];
  assert.throws(() => buildSingingPhonemeTimeline({
    syllables: invalid, noteEvents: [{ start: 0, end: 0.4, pitchMidi: 60, lyricUnitIndex: 0 }], durationSeconds: 1
  }), /至少需要一個母音/);
});

test('rejects overlapping or unordered melody note events', () => {
  const overlapping = [
    { start: 0, end: 0.6, pitchMidi: 60, lyricUnitIndex: 0 },
    { start: 0.5, end: 1, pitchMidi: 62, lyricUnitIndex: 1 },
    { start: 1, end: 1.4, pitchMidi: 64, lyricUnitIndex: 2 }
  ];
  assert.throws(() => buildSingingPhonemeTimeline({ syllables, noteEvents: overlapping, durationSeconds: 2 }), /不得重疊/);
});

test('requires every lyric syllable to be assigned at least one note', () => {
  assert.throws(() => buildSingingPhonemeTimeline({
    syllables, noteEvents: [notes[0], notes[1], notes[2], notes[3]], durationSeconds: 3
  }), /沒有對應音符/);
});

test('keeps note and phoneme times within the audio duration', () => {
  assert.throws(() => buildSingingPhonemeTimeline({ syllables, noteEvents: notes, durationSeconds: 2 }), /超出 durationSeconds/);
});

test('returns a validated contract with explicit non-ASR provenance', () => {
  const result = validateSingingPhonemeTimeline({ syllables, noteEvents: notes, durationSeconds: 3 });
  assert.equal(result.valid, true);
  assert.equal(result.alignmentStatus, 'SCORE_CONSTRAINED_ESTIMATE_REQUIRES_REVIEW');
});

test('rejects invalid MIDI pitch and source audio hash', () => {
  const bad = notes.map(x => ({ ...x }));
  bad[0].pitchMidi = 128;
  assert.throws(() => buildSingingPhonemeTimeline({ syllables, noteEvents: bad, durationSeconds: 3 }), /pitchMidi/);
  assert.throws(() => buildSingingPhonemeTimeline({ syllables, noteEvents: notes, durationSeconds: 3, sourceAudioSha256: 'bad' }), /SHA-256/);
});

test('places coda consonants at the final melisma note', () => {
  const one = [{ text: '歌', sourceCodePoint: 7, sourceUtf16Start: 7, sourceUtf16End: 8,
    phonemes: [{ symbol: 'g', kind: 'consonant' }, { symbol: 'a', kind: 'vowel' }, { symbol: 'k', kind: 'consonant' }] }];
  const twoNotes = [
    { start: 0, end: 0.5, pitchMidi: 60, lyricUnitIndex: 0 },
    { start: 0.5, end: 1, pitchMidi: 62, lyricUnitIndex: 0 }
  ];
  const result = buildSingingPhonemeTimeline({ syllables: one, noteEvents: twoNotes, durationSeconds: 1.2 });
  const coda = result.phonemes.find(x => x.role === 'CODA');
  assert.equal(coda.symbol, 'k');
  assert.equal(coda.noteIndex, 1);
  assert.equal(result.syllableTimeline[0].sourceUtf16Start, 7);
  assert.equal(result.syllableTimeline[0].sourceUtf16End, 8);
});

test('splits a multi-vowel nucleus in order across the sung duration', () => {
  const one = [{ text: '好', sourceCodePoint: 0, phonemes: [
    { symbol: 'h', kind: 'consonant' }, { symbol: 'a', kind: 'vowel' }, { symbol: 'o', kind: 'vowel' }
  ] }];
  const result = buildSingingPhonemeTimeline({
    syllables: one, noteEvents: [{ start: 0, end: 1, pitchMidi: 60, lyricUnitIndex: 0 }], durationSeconds: 1.1
  });
  const vowels = result.phonemes.filter(x => x.kind === 'vowel');
  assert.deepEqual(vowels.map(x => x.symbol), ['a', 'o']);
  assert.ok(vowels[0].end <= vowels[1].start);
});
