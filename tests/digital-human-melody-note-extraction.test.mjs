import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMelodyNoteCandidates, assignLyricUnitsToMelodyNotes } from '../digital-human/melody-note-extraction.mjs';

function analysis(pitches, options = {}) {
  const hop = options.hop ?? 0.05;
  const frames = pitches.map((pitch, index) => ({
    startSeconds: index * hop,
    endSeconds: (index + 1) * hop,
    rms: options.rms?.[index] ?? 0.2,
    pitchHz: pitch === null ? null : 440 * 2 ** ((pitch - 69) / 12),
    voicing: options.voicing?.[index] ?? (pitch === null ? 0 : 0.9),
    voiced: pitch !== null
  }));
  return { version: 'aivault-pcm-analysis-v1', sampleRate: 16000, frames };
}

test('extracts stable note candidates from a constant pitch track', () => {
  const result = extractMelodyNoteCandidates(analysis(Array(8).fill(69)));
  assert.equal(result.noteCount, 1);
  assert.equal(result.notes[0].pitchMidi, 69);
  assert.equal(result.notes[0].start, 0);
  assert.equal(result.notes[0].end, 0.4);
});

test('splits distinct pitches into separate sequential notes', () => {
  const result = extractMelodyNoteCandidates(analysis([60, 60, 60, 64, 64, 64]));
  assert.deepEqual(result.notes.map(x => x.pitchMidi), [60, 64]);
  assert.equal(result.notes[0].end, result.notes[1].start);
});

test('median smoothing reduces a one-frame pitch spike', () => {
  const result = extractMelodyNoteCandidates(analysis([60, 60, 72, 60, 60]), { medianRadius: 1 });
  assert.equal(result.noteCount, 1);
  assert.equal(result.notes[0].pitchMidi, 60);
});

test('bridges a short unvoiced gap only when adjacent pitches agree', () => {
  const result = extractMelodyNoteCandidates(analysis([60, 60, null, 60, 60]), { medianRadius: 0, maxGapFrames: 1 });
  assert.equal(result.noteCount, 1);
  assert.equal(result.notes[0].frameCount, 5);
});

test('does not bridge a gap when pitches differ', () => {
  const result = extractMelodyNoteCandidates(analysis([60, 60, null, 65, 65]), { medianRadius: 0, maxGapFrames: 1 });
  assert.deepEqual(result.notes.map(x => x.pitchMidi), [60, 65]);
});

test('filters low confidence and low energy frames', () => {
  const result = extractMelodyNoteCandidates(analysis([60, 60, 60], { voicing: [0.9, 0.1, 0.9] }), { medianRadius: 0, maxGapFrames: 0, minNoteDurationSeconds: 0.02 });
  assert.equal(result.noteCount, 2);
});

test('keeps candidate notes unassigned until explicit lyric mapping', () => {
  const candidates = extractMelodyNoteCandidates(analysis([60, 60, 64, 64]));
  assert.ok(candidates.notes.every(x => x.lyricUnitIndex === null));
  const assigned = assignLyricUnitsToMelodyNotes(candidates, [0, 1]);
  assert.deepEqual(assigned.noteEvents.map(x => x.lyricUnitIndex), [0, 1]);
  assert.equal(assigned.noteEvents[0].pitchMidi, 60);
});

test('rejects backwards or mismatched lyric assignments', () => {
  const candidates = extractMelodyNoteCandidates(analysis([60, 60, 64, 64]));
  assert.throws(() => assignLyricUnitsToMelodyNotes(candidates, [1]), /完全相同/);
  assert.throws(() => assignLyricUnitsToMelodyNotes(candidates, [1, 0]), /不得倒退/);
});

test('rejects malformed analysis and unsafe smoothing bounds', () => {
  assert.throws(() => extractMelodyNoteCandidates({ version: 'wrong', frames: [] }), /DH-21/);
  assert.throws(() => extractMelodyNoteCandidates(analysis([60]), { medianRadius: 9 }), /0 至 8/);
});

test('drops note candidates shorter than the configured minimum duration', () => {
  const result = extractMelodyNoteCandidates(analysis([60]), { medianRadius: 0, minNoteDurationSeconds: 0.1 });
  assert.equal(result.noteCount, 0);
});
