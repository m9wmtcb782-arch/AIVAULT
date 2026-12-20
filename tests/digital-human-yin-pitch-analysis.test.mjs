import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePcmPitchWithYin } from '../digital-human/yin-pitch-analysis.mjs';
import { extractMelodyNoteCandidates } from '../digital-human/melody-note-extraction.mjs';

function sineTrack(frequencies, { sampleRate = 16000, secondsPerPart = 0.6, amplitude = 0.35 } = {}) {
  const partSamples = Math.round(sampleRate * secondsPerPart);
  const pcm = new Float32Array(partSamples * frequencies.length);
  for (let i = 0; i < pcm.length; i++) {
    const part = Math.min(frequencies.length - 1, Math.floor(i / partSamples));
    const hz = frequencies[part];
    pcm[i] = amplitude * Math.sin(2 * Math.PI * hz * i / sampleRate);
  }
  return { pcm, sampleRate };
}

test('YIN estimates a stable 220 Hz fundamental', () => {
  const result = analyzePcmPitchWithYin(sineTrack([220]));
  assert.ok(Math.abs(result.summary.medianPitchHz - 220) < 4);
  assert.ok(result.summary.voicedRatio > 0.9);
});

test('YIN distinguishes 220 Hz and 440 Hz without selecting the 146 Hz subharmonic', () => {
  const result = analyzePcmPitchWithYin(sineTrack([220, 440]));
  const first = result.frames.filter(x => x.centerSeconds > 0.2 && x.centerSeconds < 0.5 && x.pitchHz !== null);
  const second = result.frames.filter(x => x.centerSeconds > 0.85 && x.centerSeconds < 1.1 && x.pitchHz !== null);
  const med = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
  assert.ok(Math.abs(med(first.map(x=>x.pitchHz)) - 220) < 5);
  assert.ok(Math.abs(med(second.map(x=>x.pitchHz)) - 440) < 8);
});

test('YIN track can be converted into DH-31 note candidates', () => {
  const track = analyzePcmPitchWithYin(sineTrack([220, 440]));
  const notes = extractMelodyNoteCandidates(track, { medianRadius: 1, minNoteDurationSeconds: 0.08 });
  assert.ok(notes.noteCount >= 2);
  assert.equal(notes.notes[0].pitchMidi, 57);
  assert.equal(notes.notes[notes.noteCount - 1].pitchMidi, 69);
});

test('returns null pitch for silence', () => {
  const result = analyzePcmPitchWithYin({ pcm: new Float32Array(16000), sampleRate: 16000 });
  assert.equal(result.summary.voicedRatio, 0);
  assert.equal(result.summary.medianPitchHz, null);
});

test('rejects malformed PCM and unsupported sample rates', () => {
  assert.throws(() => analyzePcmPitchWithYin({ pcm: [0, 1], sampleRate: 16000 }), /Float32Array/);
  assert.throws(() => analyzePcmPitchWithYin({ pcm: new Float32Array(100), sampleRate: 4000 }), /8000 至 48000/);
});

test('rejects excessive CPU work before processing', () => {
  const pcm = new Float32Array(16000 * 20);
  assert.throws(() => analyzePcmPitchWithYin({ pcm, sampleRate: 16000 }, { maxOperations: 1000 }), /CPU 工作量/);
});

test('validates YIN thresholds and pitch bounds', () => {
  const input = sineTrack([220]);
  assert.throws(() => analyzePcmPitchWithYin(input, { yinThreshold: 0.01 }), /yinThreshold/);
  assert.throws(() => analyzePcmPitchWithYin(input, { minPitchHz: 700, maxPitchHz: 600 }), /音高搜尋範圍/);
});

test('supports bounded frame and hop configuration', () => {
  const result = analyzePcmPitchWithYin(sineTrack([330]), { frameSize: 512, hopSize: 128 });
  assert.ok(result.frameCount > 0 && result.frameCount <= 10000);
  assert.equal(result.analysisSampleRate, 4000);
});

test('does not estimate pitch from a heavily zero-padded short clip', () => {
  const pcm = new Float32Array(1600);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.3 * Math.sin(2 * Math.PI * 220 * i / 16000);
  const result = analyzePcmPitchWithYin({ pcm, sampleRate: 16000 });
  assert.equal(result.frameCount, 1);
  assert.equal(result.frames[0].pitchHz, null);
  assert.equal(result.summary.pitchStatus, 'NO_RELIABLE_PITCH_ESTIMATE');
});
