// AIVAULT DH-31: bounded monophonic pitch-contour to note candidates.
const fail = message => { throw new TypeError(message); };
const MAX_FRAMES = 100_000;
const MAX_NOTES = 20_000;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function hzToMidi(hz) { return 69 + 12 * Math.log2(hz / 440); }
function midiToHz(midi) { return 440 * 2 ** ((midi - 69) / 12); }

function validateAnalysis(result, options) {
  if (!['aivault-pcm-analysis-v1', 'aivault-yin-pitch-track-v1'].includes(result?.version) || !Array.isArray(result.frames) || !result.frames.length) {
    fail('input 必須是 DH-21 PCM analysis 或 DH-32 YIN pitch track');
  }
  if (result.frames.length > MAX_FRAMES) fail('PCM frame 數量超過 DH-31 上限');
  if (!Number.isFinite(result.sampleRate) || result.sampleRate < 8000 || result.sampleRate > 192000) fail('sampleRate 無效');
  let previousStart = -1;
  for (let i = 0; i < result.frames.length; i++) {
    const frame = result.frames[i];
    if (!frame || !Number.isFinite(frame.startSeconds) || !Number.isFinite(frame.endSeconds) ||
        frame.startSeconds < 0 || frame.endSeconds <= frame.startSeconds || frame.startSeconds < previousStart ||
        !Number.isFinite(frame.rms) || frame.rms < 0 || frame.rms > 1.0001 ||
        !Number.isFinite(frame.voicing) || frame.voicing < 0 || frame.voicing > 1 ||
        (frame.pitchHz !== null && (!Number.isFinite(frame.pitchHz) || frame.pitchHz <= 0))) {
      fail('DH-21 frame 資料無效，索引 ' + i);
    }
    previousStart = frame.startSeconds;
  }
  const minVoicing = options.minVoicing ?? 0.45;
  const minRms = options.minRms ?? 0.008;
  const medianRadius = options.medianRadius ?? 1;
  const maxGapFrames = options.maxGapFrames ?? 1;
  const pitchTolerance = options.pitchToleranceSemitones ?? 0.65;
  const minDuration = options.minNoteDurationSeconds ?? 0.08;
  if (!Number.isFinite(minVoicing) || minVoicing < 0 || minVoicing > 1) fail('minVoicing 必須介於 0 與 1');
  if (!Number.isFinite(minRms) || minRms < 0 || minRms > 1) fail('minRms 必須介於 0 與 1');
  if (!Number.isInteger(medianRadius) || medianRadius < 0 || medianRadius > 8) fail('medianRadius 必須介於 0 至 8');
  if (!Number.isInteger(maxGapFrames) || maxGapFrames < 0 || maxGapFrames > 5) fail('maxGapFrames 必須介於 0 至 5');
  if (!Number.isFinite(pitchTolerance) || pitchTolerance < 0.1 || pitchTolerance > 2) fail('pitchToleranceSemitones 必須介於 0.1 至 2');
  if (!Number.isFinite(minDuration) || minDuration < 0.02 || minDuration > 2) fail('minNoteDurationSeconds 必須介於 0.02 至 2');
  return { frames: result.frames, sampleRate: result.sampleRate, minVoicing, minRms, medianRadius, maxGapFrames, pitchTolerance, minDuration };
}

function medianSmooth(values, radius) {
  return values.map((value, index) => {
    if (value === null) return null;
    const window = [];
    for (let j = Math.max(0, index - radius); j <= Math.min(values.length - 1, index + radius); j++) {
      if (values[j] !== null) window.push(values[j]);
    }
    return window.length ? median(window) : null;
  });
}

/**
 * Extracts candidate monophonic melody notes from DH-21's framewise
 * autocorrelation pitch track. It does not separate vocals from accompaniment.
 * Note candidates deliberately have lyricUnitIndex:null until a caller assigns
 * lyrics; no lyric timing is invented.
 */
export function extractMelodyNoteCandidates(analysis, options = {}) {
  const cfg = validateAnalysis(analysis, options);
  const { frames, minVoicing, minRms, medianRadius, maxGapFrames, pitchTolerance, minDuration } = cfg;
  const raw = frames.map(frame =>
    frame.pitchHz !== null && frame.voiced !== false && frame.voicing >= minVoicing && frame.rms >= minRms
      ? hzToMidi(frame.pitchHz)
      : null
  );
  const smooth = medianSmooth(raw, medianRadius);

  // Bridge only short unvoiced holes when the surrounding pitches agree.
  const bridged = [...smooth];
  for (let i = 0; i < bridged.length;) {
    if (bridged[i] !== null) { i++; continue; }
    const start = i;
    while (i < bridged.length && bridged[i] === null) i++;
    const gap = i - start;
    const left = start > 0 ? bridged[start - 1] : null;
    const right = i < bridged.length ? bridged[i] : null;
    if (gap <= maxGapFrames && left !== null && right !== null && Math.abs(left - right) <= pitchTolerance) {
      for (let j = start; j < i; j++) bridged[j] = (left + right) / 2;
    }
  }

  const groups = [];
  let current = null;
  const flush = () => {
    if (!current) return;
    const duration = current.end - current.start;
    if (duration >= minDuration) {
      if (groups.length >= MAX_NOTES) fail('音符候選數量超過 20,000 上限');
      const midiFloat = median(current.midis);
      const pitchMidi = clamp(Math.round(midiFloat), 0, 127);
      groups.push(Object.freeze({
        index: groups.length,
        start: current.start,
        end: current.end,
        durationSeconds: duration,
        pitchMidi,
        pitchHz: midiToHz(pitchMidi),
        estimatedMidi: Number(midiFloat.toFixed(3)),
        confidence: Number((current.voicingSum / current.frameCount).toFixed(4)),
        frameCount: current.frameCount,
        lyricUnitIndex: null,
        status: 'PITCH_CANDIDATE_REQUIRES_REVIEW'
      }));
    }
    current = null;
  };

  for (let i = 0; i < bridged.length; i++) {
    const midi = bridged[i];
    if (midi === null) { flush(); continue; }
    const frame = frames[i];
    if (!current || Math.abs(midi - current.anchorMidi) > pitchTolerance) {
      flush();
      current = {
        start: frame.startSeconds,
        end: frame.endSeconds,
        anchorMidi: midi,
        midis: [midi],
        voicingSum: frame.voicing,
        frameCount: 1
      };
    } else {
      current.end = frame.endSeconds;
      current.midis.push(midi);
      current.voicingSum += frame.voicing;
      current.frameCount++;
      current.anchorMidi = median(current.midis);
    }
    if (groups.length >= MAX_NOTES) fail('音符候選數量超過 20,000 上限');
  }
  flush();

  return Object.freeze({
    version: 'aivault-melody-note-candidates-v1',
    sampleRate: cfg.sampleRate,
    frameCount: frames.length,
    notes: Object.freeze(groups),
    noteCount: groups.length,
    assignmentStatus: 'LYRIC_ASSIGNMENT_REQUIRED',
    provenance: Object.freeze({
      input: analysis.version === 'aivault-yin-pitch-track-v1' ? 'DH32_YIN_PITCH_TRACK' : 'DH21_AUTOCORRELATION_PITCH_TRACK',
      sourceSeparationPerformed: false,
      scoreTranscriptionPerformed: false,
      lyricAlignmentPerformed: false
    }),
    limitations: Object.freeze([
      'MONOPHONIC_PITCH_CANDIDATES_ONLY',
      'AUTOCORRELATION_MAY_TRACK_HARMONICS_OR_ACCOMPANIMENT',
      'NO_VOCAL_SOURCE_SEPARATION',
      'NO_AUTOMATIC_LYRIC_TO_NOTE_ASSIGNMENT',
      'REPEATED_SAME_PITCH_REARTICULATION_MAY_BE_MERGED',
      'VIBRATO_AND_PORTAMENTO_ARE_MEDIAN_FILTERED_APPROXIMATIONS',
      'REAL_SONG_VALIDATION_REQUIRED'
    ])
  });
}

/**
 * Attach explicit lyric-unit assignments to extracted notes for DH-30.
 * Mapping is caller-supplied, monotonic and zero-based.
 */
export function assignLyricUnitsToMelodyNotes(candidateResult, lyricUnitIndices) {
  if (candidateResult?.version !== 'aivault-melody-note-candidates-v1' || !Array.isArray(candidateResult.notes)) {
    fail('candidateResult 必須是 DH-31 音符候選結果');
  }
  if (!Array.isArray(lyricUnitIndices) || lyricUnitIndices.length !== candidateResult.notes.length || !lyricUnitIndices.length) {
    fail('lyricUnitIndices 必須與音符候選數量完全相同且不可為空');
  }
  let previous = -1;
  const noteEvents = candidateResult.notes.map((note, index) => {
    const lyricUnitIndex = lyricUnitIndices[index];
    if (!Number.isInteger(lyricUnitIndex) || lyricUnitIndex < 0 || lyricUnitIndex < previous) {
      fail('歌詞音節索引必須是非負整數且不得倒退');
    }
    previous = lyricUnitIndex;
    return Object.freeze({
      start: note.start,
      end: note.end,
      pitchMidi: note.pitchMidi,
      lyricUnitIndex,
      sourceNoteCandidateIndex: note.index,
      confidence: note.confidence
    });
  });
  return Object.freeze({
    version: 'aivault-dh30-assigned-note-events-v1',
    noteEvents: Object.freeze(noteEvents),
    assignmentStatus: 'CALLER_ASSIGNED_REQUIRES_REVIEW'
  });
}
