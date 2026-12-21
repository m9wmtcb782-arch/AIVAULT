/**
 * DH-71 CPU heuristic gap-candidate estimator.
 *
 * Consumes DH-42 spectrum frames. Emits an uncalibrated candidate score, not a
 * trained VAD or a verified probability of silence. Music and breath can fool it.
 */
const finite = Number.isFinite;
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const sigmoid = x => 1 / (1 + Math.exp(-clamp(x, -30, 30)));
function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}
function quantile(values, q) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
}

/**
 * @param {object} spectrum - DH-42 analyzeSpectrum result; no raw audio is accepted.
 * @param {string} sourceAudioSha256 - hash of the audio from which spectrum was made.
 */
export function estimateDh71GapCandidates({
  spectrum,
  sourceAudioSha256,
  minRmsThreshold = 0.008,
  noiseMultiplier = 1.8,
  rmsScaleRatio = 0.5,
  fluxThreshold = 0.08,
  fluxScale = 0.04,
  highCentroidHz = 6000,
  highCentroidPenalty = 0.15,
  voicedScore = 0.15,
  unvoicedScore = 0.7
} = {}) {
  assert(spectrum?.method === "CPU_STFT_MEL_AUTOCORRELATION" &&
    Array.isArray(spectrum.frames) && spectrum.frames.length > 0,
  "DH42_SPECTRUM_REQUIRED");
  assert(typeof sourceAudioSha256 === "string" &&
    /^[a-f0-9]{64}$/i.test(sourceAudioSha256), "SOURCE_AUDIO_SHA256_REQUIRED");
  assert(finite(spectrum.hopMs) && spectrum.hopMs > 0 &&
    finite(spectrum.durationMs) && spectrum.durationMs > 0, "SPECTRUM_TIMING_INVALID");
  for (const [name, value, min, max] of [
    ["minRmsThreshold", minRmsThreshold, 1e-6, 1],
    ["noiseMultiplier", noiseMultiplier, 1, 10],
    ["rmsScaleRatio", rmsScaleRatio, 0.05, 2],
    ["fluxThreshold", fluxThreshold, 0, 10],
    ["fluxScale", fluxScale, 1e-5, 10],
    ["highCentroidHz", highCentroidHz, 100, 96000],
    ["highCentroidPenalty", highCentroidPenalty, 0, 1],
    ["voicedScore", voicedScore, 0, 1],
    ["unvoicedScore", unvoicedScore, 0, 1]
  ]) assert(finite(value) && value >= min && value <= max, "DH71_PARAMETER_INVALID:" + name);

  const rmsValues = spectrum.frames.map((frame, index) => {
    assert(frame && finite(frame.rms) && frame.rms >= 0 &&
      finite(frame.spectralFlux) && frame.spectralFlux >= 0 &&
      finite(frame.spectralCentroidHz) && frame.spectralCentroidHz >= 0 &&
      typeof frame.voiced === "boolean", "DH42_FRAME_INVALID:" + index);
    return frame.rms;
  });
  const lowNoiseEstimate = quantile(rmsValues, 0.2);
  const medianRms = quantile(rmsValues, 0.5);
  // Prevent a constant, non-silent recording from raising its own threshold.
  const adaptiveThreshold = Math.max(
    minRmsThreshold,
    Math.min(lowNoiseEstimate * noiseMultiplier, medianRms * 0.35)
  );
  const rmsScale = Math.max(adaptiveThreshold * rmsScaleRatio, 1e-5);

  const frames = spectrum.frames.map((frame, index) => {
    const energyScore = sigmoid((adaptiveThreshold - frame.rms) / rmsScale);
    const fluxScore = sigmoid((fluxThreshold - frame.spectralFlux) / fluxScale);
    const voicingScoreValue = frame.voiced ? voicedScore : unvoicedScore;
    const centroidPenalty = frame.spectralCentroidHz > highCentroidHz
      ? highCentroidPenalty : 0;
    const score = clamp(
      0.7 * energyScore + 0.2 * fluxScore + 0.1 * voicingScoreValue - centroidPenalty,
      0, 1
    );
    return {
      frameIndex: index,
      centerMs: finite(frame.centerMs) ? frame.centerMs : null,
      rms: frame.rms,
      spectralFlux: frame.spectralFlux,
      spectralCentroidHz: frame.spectralCentroidHz,
      voiced: frame.voiced,
      gapCandidateScore: Number(score.toFixed(6)),
      requiresHumanReview: true
    };
  });
  const gapPosterior = frames.map(frame => frame.gapCandidateScore);
  const highCandidates = gapPosterior.filter(score => score >= 0.7).length;

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH71_CPU_HEURISTIC_GAP_CANDIDATE",
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    durationMs: spectrum.durationMs,
    hopMs: spectrum.hopMs,
    gapPosterior,
    frames,
    summary: {
      frameCount: frames.length,
      highCandidateFrames: highCandidates,
      highCandidateRatio: Number((highCandidates / frames.length).toFixed(6)),
      adaptiveRmsThreshold: Number(adaptiveThreshold.toFixed(8)),
      lowNoiseEstimate: Number(lowNoiseEstimate.toFixed(8)),
      medianRms: Number(medianRms.toFixed(8))
    },
    scoreSemantics: "UNCALIBRATED_HEURISTIC_CANDIDATE_SCORE_NOT_PROBABILITY",
    modelInference: false,
    calibrated: false,
    sourceAudioUploaded: false,
    limitations: [
      "This is a heuristic over DH-42 features, not a trained voice-activity detector.",
      "A quiet voice, breath, or low-energy consonant may be marked as a gap.",
      "Music accompaniment may mask true silence and cause missed gaps.",
      "No probability calibration or real speech/singing corpus evaluation is included.",
      "All candidate intervals require human review before DH-70 alignment."
    ]
  });
}
