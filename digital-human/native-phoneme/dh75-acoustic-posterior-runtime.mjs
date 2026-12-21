/**
 * DH-75 — CTC acoustic posterior adapter for singing alignment.
 * Uses DH-42's 46D CPU feature vectors and a DH-79 integrity-verified
 * DH-78 checkpoint. Blank probability is removed and phone posteriors are
 * renormalized for DH-74's known-phoneme duration-constrained aligner.
 * This does not transcribe lyrics or claim real singing accuracy.
 */
import { predictDh79CtcPosteriors } from "./dh79-checkpoint-integrity.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const finite = Number.isFinite;
function assert(ok, code, Type = TypeError) { if (!ok) throw new Type(code); }

function validateSpectrum(spectrum, spec) {
  assert(spectrum?.method === "CPU_STFT_MEL_AUTOCORRELATION" &&
    Array.isArray(spectrum.frames) && spectrum.frames.length > 0 &&
    spectrum.frames.length <= 6000, "DH75_DH42_SPECTRUM_REQUIRED");
  assert(spectrum.sampleRate === spec.sampleRate && spectrum.frameMs === spec.frameMs &&
    spectrum.hopMs === spec.hopMs && spectrum.nfft === spec.nfft &&
    spectrum.melBins === spec.melBins, "DH75_FEATURE_SPEC_MISMATCH");
  assert(finite(spectrum.durationMs) && spectrum.durationMs > 0,
    "DH75_SPECTRUM_DURATION_INVALID");
  let previous = -Infinity;
  for (let i = 0; i < spectrum.frames.length; i++) {
    const f = spectrum.frames[i];
    assert(f && finite(f.centerMs) && f.centerMs > previous &&
      f.centerMs >= 0 && f.centerMs <= spectrum.durationMs,
    "DH75_FRAME_TIMESTAMP_INVALID:" + i);
    assert(Array.isArray(f.mel) && f.mel.length === spec.melBins &&
      f.mel.every(finite), "DH75_MEL_FEATURE_INVALID:" + i);
    assert(finite(f.rms) && f.rms >= 0 && finite(f.spectralCentroidHz) &&
      f.spectralCentroidHz >= 0 && finite(f.spectralFlux) && f.spectralFlux >= 0 &&
      typeof f.voiced === "boolean" && (f.f0Hz === null || finite(f.f0Hz)) &&
      finite(f.f0Confidence), "DH75_PROSODY_FEATURE_INVALID:" + i);
    previous = f.centerMs;
  }
}
function toFeatureVector(frame, spec) {
  const vector = [
    ...frame.mel, Math.log1p(Math.max(0, frame.rms) * 100),
    frame.spectralCentroidHz / (spec.sampleRate / 2), frame.spectralFlux,
    frame.voiced ? 1 : 0, frame.f0Hz == null ? 0 : frame.f0Hz / 1000,
    frame.f0Confidence
  ];
  assert(vector.length === spec.dimension && vector.every(finite),
    "DH75_FEATURE_VECTOR_INVALID");
  return vector;
}

/** loadedCheckpoint must be the result of loadDh79Checkpoint. */
export function runDh75AcousticPosterior({
  spectrum, loadedCheckpoint, sourceAudioSha256
} = {}) {
  assert(loadedCheckpoint?.integrityVerified === true &&
    SHA256.test(loadedCheckpoint.modelSha256 || "") &&
    loadedCheckpoint.model?.architecture === "AIVAULT_DH78_CTC_MLP_V1",
  "DH75_DH79_VERIFIED_CTC_CHECKPOINT_REQUIRED");
  assert(SHA256.test(sourceAudioSha256 || ""), "DH75_SOURCE_AUDIO_SHA256_REQUIRED");
  const model = loadedCheckpoint.model, spec = model.featureSpec;
  validateSpectrum(spectrum, spec);
  const features = spectrum.frames.map(frame => toFeatureVector(frame, spec));
  const ctc = predictDh79CtcPosteriors(features, loadedCheckpoint, sourceAudioSha256);
  assert(JSON.stringify(ctc.labels) === JSON.stringify(model.phoneInventory) &&
    ctc.blankIndex === model.blankIndex &&
    ctc.frameProbabilities.length === spectrum.frames.length,
  "DH75_CTC_POSTERIOR_SHAPE_MISMATCH");
  const frameProbabilities = ctc.frameProbabilities.map((row, i) => {
    assert(Array.isArray(row) && row.length === model.classCount &&
      row.every(v => finite(v) && v >= 0 && v <= 1),
    "DH75_CTC_POSTERIOR_ROW_INVALID:" + i);
    const phones = row.filter((_, index) => index !== ctc.blankIndex);
    const sum = phones.reduce((a, b) => a + b, 0);
    assert(finite(sum) && sum > 0, "DH75_NO_PHONE_POSTERIOR_MASS:" + i);
    return phones.map(v => v / sum);
  });
  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH75_DH79_DH78_CTC_PHONE_POSTERIORS",
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    durationMs: spectrum.durationMs, hopMs: spectrum.hopMs,
    frameTimesMs: spectrum.frames.map(f => f.centerMs),
    phoneInventory: ctc.labels.slice(), frameProbabilities,
    blankProbabilities: ctc.frameProbabilities.map(row => row[ctc.blankIndex]),
    checkpointSha256: ctc.modelSha256,
    modelArchitecture: model.architecture, modelInputDim: model.inputDim,
    modelTrainingVerified: false, modelInference: true,
    requiresHumanReview: true, uploaded: false,
    limitations: [
      "Uses a DH-78 CPU CTC MLP trained from caller-supplied human-reviewed phone sequences.",
      "DH-79 integrity verification proves payload consistency, not training provenance or model accuracy.",
      "Blank probability is removed and remaining phone probabilities are renormalized; these are derived alignment scores, not calibrated nonblank posteriors.",
      "No automatic lyric recognition, G2P, source separation, or singing-specialized acoustic evaluation.",
      "Real singing accuracy, accompaniment robustness, vibrato, melisma, and iPhone Safari remain NOT VERIFIED."
    ]
  });
}
