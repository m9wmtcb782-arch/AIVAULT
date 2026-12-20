// AIVAULT DH-32: CPU YIN fundamental-frequency estimator for monophonic audio.
const fail = message => { throw new TypeError(message); };
const MAX_INPUT_SAMPLES = 14_400_000;
const MAX_FRAMES = 10_000;
const DEFAULT_MAX_OPERATIONS = 400_000_000;

function validate(input, options) {
  const pcm = input?.pcm;
  if (!(pcm instanceof Float32Array) && !(pcm instanceof Float64Array)) fail('pcm 必須是 Float32Array 或 Float64Array');
  if (!Number.isInteger(input.sampleRate) || input.sampleRate < 8000 || input.sampleRate > 48000) fail('sampleRate 必須介於 8000 至 48000 Hz');
  if (pcm.length < 1 || pcm.length > MAX_INPUT_SAMPLES) fail('PCM 樣本數必須介於 1 至 14,400,000');
  for (let i = 0; i < pcm.length; i++) {
    if (!Number.isFinite(pcm[i]) || pcm[i] < -1.0001 || pcm[i] > 1.0001) fail('PCM 必須是有限且正規化至 [-1,1] 的浮點樣本');
  }
  const minPitchHz = options.minPitchHz ?? 65;
  const maxPitchHz = options.maxPitchHz ?? 600;
  const minRms = options.minRms ?? 0.008;
  const yinThreshold = options.yinThreshold ?? 0.15;
  const fallbackThreshold = options.fallbackThreshold ?? 0.30;
  const frameSize = options.frameSize ?? 512;
  const hopSize = options.hopSize ?? 128;
  const maxOperations = options.maxOperations ?? DEFAULT_MAX_OPERATIONS;
  if (!Number.isFinite(minPitchHz) || !Number.isFinite(maxPitchHz) || minPitchHz < 40 || maxPitchHz > 1000 || minPitchHz >= maxPitchHz) fail('音高搜尋範圍必須介於 40 至 1000 Hz');
  if (!Number.isFinite(minRms) || minRms < 0 || minRms > 1) fail('minRms 必須介於 0 與 1');
  if (!Number.isFinite(yinThreshold) || yinThreshold < 0.05 || yinThreshold > 0.4) fail('yinThreshold 必須介於 0.05 與 0.4');
  if (!Number.isFinite(fallbackThreshold) || fallbackThreshold < yinThreshold || fallbackThreshold > 0.6) fail('fallbackThreshold 必須大於 yinThreshold 且不超過 0.6');
  if (!Number.isInteger(frameSize) || frameSize < 256 || frameSize > 2048) fail('frameSize 必須介於 256 至 2048');
  if (!Number.isInteger(hopSize) || hopSize < 64 || hopSize > frameSize / 2) fail('hopSize 必須介於 64 至 frameSize/2');
  if (!Number.isSafeInteger(maxOperations) || maxOperations < 1 || maxOperations > 1_000_000_000) fail('maxOperations 超出允許範圍');

  const decimation = Math.max(1, Math.floor(input.sampleRate / 4000));
  const analysisRate = input.sampleRate / decimation;
  const minLag = Math.max(2, Math.floor(analysisRate / maxPitchHz));
  const maxLag = Math.min(frameSize - 2, Math.ceil(analysisRate / minPitchHz));
  if (maxLag <= minLag + 1) fail('frameSize 或音高範圍不足以進行 YIN 分析');
  const reducedLength = Math.ceil(pcm.length / decimation);
  const frameCount = Math.max(1, Math.ceil(Math.max(0, reducedLength - frameSize) / hopSize) + 1);
  if (frameCount > MAX_FRAMES) fail('YIN frame 數量超過 10,000 上限');
  const estimatedOperations = frameCount * maxLag * (frameSize - maxLag);
  if (estimatedOperations > maxOperations) fail('YIN CPU 工作量超出上限；請縮短音訊或分段處理');
  return { pcm, sampleRate: input.sampleRate, decimation, analysisRate, minPitchHz, maxPitchHz, minRms, yinThreshold, fallbackThreshold, frameSize, hopSize, minLag, maxLag, frameCount, estimatedOperations };
}

function decimateBoxcar(pcm, factor) {
  if (factor === 1) return new Float32Array(pcm);
  const output = new Float32Array(Math.ceil(pcm.length / factor));
  for (let i = 0; i < output.length; i++) {
    const start = i * factor, end = Math.min(pcm.length, start + factor);
    let sum = 0;
    for (let j = start; j < end; j++) sum += pcm[j];
    output[i] = sum / (end - start);
  }
  return output;
}

function estimateYin(frame, sampleRate, minLag, maxLag, threshold, fallbackThreshold, minRms, rms) {
  if (rms < minRms) return { pitchHz: null, voicing: 0, cmnd: null };
  const count = frame.length - maxLag;
  const differences = new Float64Array(maxLag + 1);
  let totalDifference = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const delta = frame[i] - frame[i + lag];
      sum += delta * delta;
    }
    differences[lag] = sum;
    totalDifference += sum;
  }
  if (totalDifference <= 1e-12) return { pitchHz: null, voicing: 0, cmnd: null };
  const cmnd = new Float64Array(maxLag + 1);
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    running += differences[lag];
    if (lag >= minLag) cmnd[lag] = running > 1e-12 ? differences[lag] * lag / running : 1;
  }

  let selected = -1;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (cmnd[lag] < threshold && cmnd[lag] <= cmnd[lag - 1]) {
      selected = lag;
      while (selected + 1 <= maxLag && cmnd[selected + 1] < cmnd[selected]) selected++;
      break;
    }
  }
  if (selected < 0) {
    let best = Infinity;
    for (let lag = minLag + 1; lag <= maxLag; lag++) {
      if (cmnd[lag] < best) { best = cmnd[lag]; selected = lag; }
    }
    if (selected < 0 || cmnd[selected] > fallbackThreshold) return { pitchHz: null, voicing: 0, cmnd: selected < 0 ? null : cmnd[selected] };
  }

  const left = cmnd[Math.max(minLag, selected - 1)];
  const center = cmnd[selected];
  const right = cmnd[Math.min(maxLag, selected + 1)];
  const denominator = left - 2 * center + right;
  const correction = Math.abs(denominator) > 1e-12 ? 0.5 * (left - right) / denominator : 0;
  const refinedLag = selected + Math.max(-0.5, Math.min(0.5, correction));
  const confidence = Math.max(0, Math.min(1, 1 - center));
  return { pitchHz: sampleRate / refinedLag, voicing: confidence, cmnd: center };
}

/**
 * CPU-only YIN pitch track for mono normalized PCM. The 4 kHz analysis stream
 * is boxcar-decimated to bound autocorrelation work. Output frames are not
 * voice-separated and remain candidate estimates, not ground-truth notes.
 */
export function analyzePcmPitchWithYin(input, options = {}) {
  const cfg = validate(input, options);
  const reduced = decimateBoxcar(cfg.pcm, cfg.decimation);
  const frames = [];
  for (let frameIndex = 0; frameIndex < cfg.frameCount; frameIndex++) {
    const start = frameIndex * cfg.hopSize;
    const available = Math.max(0, Math.min(cfg.frameSize, reduced.length - start));
    const frame = new Float64Array(cfg.frameSize);
    let sum = 0, peak = 0;
    for (let i = 0; i < available; i++) {
      const value = reduced[start + i];
      frame[i] = value;
      sum += value * value;
      peak = Math.max(peak, Math.abs(value));
    }
    const rms = Math.sqrt(sum / Math.max(1, available));
    // Do not estimate pitch from heavily zero-padded partial frames.
    const estimate = available < Math.ceil(cfg.frameSize * 0.75)
      ? { pitchHz: null, voicing: 0, cmnd: null }
      : estimateYin(frame, cfg.analysisRate, cfg.minLag, cfg.maxLag, cfg.yinThreshold, cfg.fallbackThreshold, cfg.minRms, rms);
    const startSeconds = start * cfg.decimation / cfg.sampleRate;
    const endSeconds = Math.min(cfg.pcm.length, (start + available) * cfg.decimation) / cfg.sampleRate;
    frames.push(Object.freeze({
      startSeconds,
      endSeconds,
      centerSeconds: (startSeconds + endSeconds) / 2,
      rms,
      peak,
      pitchHz: estimate.pitchHz,
      voicing: estimate.voicing,
      voiced: estimate.pitchHz !== null,
      yinDifference: estimate.cmnd
    }));
  }
  const voiced = frames.filter(frame => frame.voiced);
  const sorted = voiced.map(frame => frame.pitchHz).sort((a, b) => a - b);
  const medianPitchHz = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
  return Object.freeze({
    version: 'aivault-yin-pitch-track-v1',
    sampleRate: cfg.sampleRate,
    analysisSampleRate: cfg.analysisRate,
    decimation: cfg.decimation,
    durationSeconds: cfg.pcm.length / cfg.sampleRate,
    frameSize: cfg.frameSize,
    hopSize: cfg.hopSize,
    frameCount: frames.length,
    estimatedOperations: cfg.estimatedOperations,
    frames: Object.freeze(frames),
    summary: Object.freeze({
      voicedRatio: voiced.length / frames.length,
      medianPitchHz,
      pitchStatus: medianPitchHz === null ? 'NO_RELIABLE_PITCH_ESTIMATE' : 'YIN_FUNDAMENTAL_CANDIDATE'
    }),
    provenance: Object.freeze({
      input: 'CALLER_SUPPLIED_DECODED_MONO_PCM',
      algorithm: 'YIN_CUMULATIVE_MEAN_NORMALIZED_DIFFERENCE',
      vocalSourceSeparationPerformed: false,
      audioBytesStored: false
    }),
    limitations: Object.freeze([
      'MONO_MIX_ONLY_NO_VOCAL_SOURCE_SEPARATION',
      'PITCH_CANDIDATES_NOT_GROUND_TRUTH',
      'POLYPHONIC_MUSIC_MAY_CAUSE_PITCH_TRACKING_ERRORS',
      'YIN_PARAMETERS_REQUIRE_REAL_SINGING_VALIDATION',
      'CPU_OPERATION_BUDGET_MAY_REQUIRE_AUDIO_CHUNKING'
    ])
  });
}
