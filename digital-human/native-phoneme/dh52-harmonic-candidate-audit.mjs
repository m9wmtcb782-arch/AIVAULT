/**
 * DH-52 Native CPU harmonic-candidate timeline and leakage audit.
 * Consumes DH-51 HPSS outputs. Candidate means harmonic-dominant audio only,
 * never a claim that a segment is human voice or a vocal stem.
 */
export const DH52_SCHEMA = "aivault.dh52.harmonic-candidate-audit.v1";
const fail = code => { const e = new TypeError(code); e.code = code; throw e; };
const finite = Number.isFinite;

function validate(input, options) {
  if (!input || input.schema !== "aivault.dh51.hpss.v1") fail("DH52_DH51_RESULT_REQUIRED");
  if (!(input.harmonic instanceof Float32Array) || !(input.percussive instanceof Float32Array)) fail("DH52_FLOAT32_STEMS_REQUIRED");
  if (input.harmonic.length < 1 || input.harmonic.length !== input.percussive.length) fail("DH52_STEM_LENGTH_MISMATCH");
  if (!Number.isInteger(input.sampleRate) || input.sampleRate < 8000 || input.sampleRate > 96000) fail("DH52_SAMPLE_RATE_INVALID");
  if (!/^[a-f0-9]{64}$/i.test(input.sourceAudioSha256 ?? "")) fail("DH52_SOURCE_HASH_REQUIRED");
  if (input.sourceAudioSha256 !== input.sourceAudioSha256.toLowerCase()) fail("DH52_SOURCE_HASH_NOT_NORMALIZED");
  for (const stem of [input.harmonic, input.percussive]) {
    for (let i = 0; i < stem.length; i++) if (!finite(stem[i])) fail("DH52_NON_FINITE_STEM_SAMPLE");
  }
  if (!Number.isInteger(options.frameMs) || options.frameMs < 20 || options.frameMs > 100) fail("DH52_FRAME_MS_INVALID");
  if (!Number.isInteger(options.hopMs) || options.hopMs < 5 || options.hopMs > options.frameMs / 2) fail("DH52_HOP_MS_INVALID");
  if (!(options.harmonicShareThreshold > 0 && options.harmonicShareThreshold <= 1)) fail("DH52_HARMONIC_THRESHOLD_INVALID");
  if (!(options.minimumHarmonicRms >= 0 && options.minimumHarmonicRms <= 1)) fail("DH52_RMS_THRESHOLD_INVALID");
  if (!Number.isInteger(options.minimumRunFrames) || options.minimumRunFrames < 1 || options.minimumRunFrames > 100) fail("DH52_MINIMUM_RUN_INVALID");
  if (input.harmonic.length / input.sampleRate > 30) fail("DH52_DURATION_LIMIT_30_SECONDS");
}

function rms(stem, start, end) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += stem[i] * stem[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

/**
 * Returns frame-level energy ratios and contiguous harmonic-dominant regions.
 * This is a structural audit for downstream review, not voice detection.
 */
export function analyzeDH52HarmonicCandidates(hpssResult, options = {}) {
  const config = {
    frameMs: options.frameMs ?? 40,
    hopMs: options.hopMs ?? 10,
    harmonicShareThreshold: options.harmonicShareThreshold ?? 0.65,
    minimumHarmonicRms: options.minimumHarmonicRms ?? 0.008,
    minimumRunFrames: options.minimumRunFrames ?? 3
  };
  validate(hpssResult, config);
  const { harmonic, percussive, sampleRate, sourceAudioSha256 } = hpssResult;
  const frameSize = Math.max(1, Math.round(sampleRate * config.frameMs / 1000));
  const hopSize = Math.max(1, Math.round(sampleRate * config.hopMs / 1000));
  const frameCount = Math.ceil(harmonic.length / hopSize);
  if (frameCount > 5000) fail("DH52_FRAME_BUDGET_EXCEEDED");

  const frames = [];
  for (let index = 0; index < frameCount; index++) {
    const start = index * hopSize;
    const end = Math.min(harmonic.length, start + frameSize);
    if (end <= start) continue;
    const hRms = rms(harmonic, start, end);
    const pRms = rms(percussive, start, end);
    const hEnergy = hRms * hRms;
    const pEnergy = pRms * pRms;
    const total = hEnergy + pEnergy;
    const share = total > 1e-20 ? hEnergy / total : 0;
    frames.push({
      index,
      startMs: Number((start / sampleRate * 1000).toFixed(3)),
      endMs: Number((end / sampleRate * 1000).toFixed(3)),
      harmonicRms: Number(hRms.toFixed(7)),
      percussiveRms: Number(pRms.toFixed(7)),
      harmonicEnergyShare: Number(share.toFixed(6)),
      percussiveLeakageShare: Number((1 - share).toFixed(6)),
      harmonicDominant: share >= config.harmonicShareThreshold && hRms >= config.minimumHarmonicRms
    });
  }

  const regions = [];
  let runStart = -1;
  const closeRun = endIndex => {
    const count = endIndex - runStart;
    if (count >= config.minimumRunFrames) {
      const first = frames[runStart], last = frames[endIndex - 1];
      const meanShare = frames.slice(runStart, endIndex).reduce((sum, frame) => sum + frame.harmonicEnergyShare, 0) / count;
      regions.push({
        startMs: first.startMs,
        endMs: last.endMs,
        frameCount: count,
        meanHarmonicEnergyShare: Number(meanShare.toFixed(6)),
        interpretation: "HARMONIC_DOMINANT_REGION_NOT_CONFIRMED_VOCAL"
      });
    }
  };
  for (let i = 0; i <= frames.length; i++) {
    const active = i < frames.length && frames[i].harmonicDominant;
    if (active && runStart < 0) runStart = i;
    if (!active && runStart >= 0) { closeRun(i); runStart = -1; }
  }

  const harmonicFrames = frames.filter(frame => frame.harmonicDominant).length;
  const meanLeakage = frames.length
    ? frames.reduce((sum, frame) => sum + frame.percussiveLeakageShare, 0) / frames.length
    : 0;
  return {
    schema: DH52_SCHEMA,
    engine: "AIVAULT_DH52_CPU_HARMONIC_CANDIDATE_AUDIT",
    sourceAudioSha256,
    sampleRate,
    frameMs: config.frameMs,
    hopMs: config.hopMs,
    frameCount: frames.length,
    candidateFrameCount: harmonicFrames,
    candidateFrameShare: Number((harmonicFrames / Math.max(1, frames.length)).toFixed(6)),
    meanPercussiveLeakageShare: Number(meanLeakage.toFixed(6)),
    frames,
    regions,
    interpretation: "HARMONIC_STRUCTURE_CANDIDATES_ONLY_NOT_VOICE_ACTIVITY_DETECTION",
    limitations: [
      "Sustained instruments can be marked as harmonic-dominant candidates.",
      "Human singing can appear in both harmonic and percussive components.",
      "Energy ratios do not identify vocals, speakers, lyrics or source identity.",
      "No neural source separation, pitch recognition, ASR or forced alignment is performed.",
      "Thresholds are heuristics and are not calibrated probabilities.",
      "Synthetic tests do not establish performance on real mixed songs."
    ]
  };
}
