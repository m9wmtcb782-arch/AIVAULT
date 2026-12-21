/**
 * DH-49 — Local PCM to DH-47 training bridge.
 * Extracts the exact DH-45 46D CPU acoustic features from local PCM, binds
 * them to DH-39 annotation intervals, then invokes the DH-47 CPU GRU trainer.
 * No audio upload, network, CUDA, persistence, or paid API.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { trainDH47FromManifest } from "./dh47-cpu-gru-trainer.mjs";

const FEATURE_SIZE = 46;
const MEL_BINS = 40;
const FRAME_MS = 25;
const HOP_MS = 10;
const MAX_SAMPLE_MS = 20_000;
const MAX_PCM_SAMPLES = 3_840_000;
const MAX_TOTAL_PCM_SAMPLES = 12_000_000;
const MAX_MANIFEST_SAMPLES = 128;

function nextPowerOfTwo(value) {
  let result = 256;
  while (result < value) result *= 2;
  return result;
}
function featureVector(frame, sampleRate) {
  const features = [
    ...frame.mel,
    Math.log1p(Math.max(0, frame.rms) * 100),
    frame.spectralCentroidHz / (sampleRate / 2),
    frame.spectralFlux,
    frame.voiced ? 1 : 0,
    frame.f0Hz == null ? 0 : frame.f0Hz / 1000,
    frame.f0Confidence
  ];
  if (features.length !== FEATURE_SIZE || features.some(value => !Number.isFinite(value))) {
    throw new Error("DH49_FEATURE_VECTOR_INVALID");
  }
  return features;
}
function assertLocalPcm(sample, entry) {
  if (!entry || !(entry.pcm instanceof Float32Array || entry.pcm instanceof Float64Array)) {
    throw new TypeError("DH49_PCM_FLOAT_ARRAY_REQUIRED:" + sample.sampleId);
  }
  if (!Number.isInteger(entry.sampleRate) || entry.sampleRate !== sample.audio.sampleRateHz) {
    throw new RangeError("DH49_PCM_SAMPLE_RATE_MISMATCH:" + sample.sampleId);
  }
  if (String(entry.sourceAudioSha256 ?? "").toLowerCase() !== String(sample.audio.sha256).toLowerCase()) {
    throw new Error("DH49_PCM_SOURCE_HASH_ATTESTATION_MISMATCH:" + sample.sampleId);
  }
  if (!entry.pcm.length || entry.pcm.length > MAX_PCM_SAMPLES) {
    throw new RangeError("DH49_PCM_SAMPLE_COUNT_INVALID:" + sample.sampleId);
  }
  for (let i = 0; i < entry.pcm.length; i++) {
    if (!Number.isFinite(entry.pcm[i]) || entry.pcm[i] < -1 || entry.pcm[i] > 1) {
      throw new RangeError("DH49_PCM_SAMPLE_OUT_OF_RANGE:" + sample.sampleId + ":" + i);
    }
  }
  const durationMs = entry.pcm.length / entry.sampleRate * 1000;
  if (Math.abs(durationMs - sample.audio.durationMs) > 100) {
    throw new RangeError("DH49_PCM_DURATION_MISMATCH:" + sample.sampleId);
  }
  if (durationMs > MAX_SAMPLE_MS) throw new RangeError("DH49_PCM_DURATION_LIMIT_EXCEEDED:" + sample.sampleId);
}
function approvedForTraining(sample) {
  return sample.annotation.status === "approved" &&
    sample.rights.consentConfirmed === true &&
    /(^|[^a-z])training([^a-z]|$)/i.test(String(sample.rights.usageScope));
}

/**
 * Extract DH-45-compatible 46D features from local PCM and train DH-47.
 * pcmBySampleId[id] = { pcm: Float32Array|Float64Array, sampleRate, sourceAudioSha256 }.
 */
export function trainDH49FromPcmManifest(manifest, pcmBySampleId, options = {}) {
  const validation = validateCorpusManifest(manifest);
  if (!validation.ok) {
    const error = new Error("DH-39 corpus validation failed; DH-49 training refused");
    error.validation = validation; throw error;
  }
  if (!pcmBySampleId || typeof pcmBySampleId !== "object") throw new TypeError("DH49_PCM_SAMPLE_MAP_REQUIRED");
  if (manifest.samples.length > MAX_MANIFEST_SAMPLES) throw new RangeError("DH49_MANIFEST_SAMPLE_LIMIT_EXCEEDED");
  const sequencesBySampleId = {};
  const rejectedSamples = [];
  let totalExtractedFrames = 0;
  let totalPcmSamples = 0;
  for (const sample of manifest.samples) {
    if (!approvedForTraining(sample)) {
      rejectedSamples.push({ sampleId: sample.sampleId, reason: "ANNOTATION_OR_TRAINING_RIGHTS_NOT_APPROVED" });
      continue;
    }
    const entry = pcmBySampleId[sample.sampleId];
    if (!entry) {
      rejectedSamples.push({ sampleId: sample.sampleId, reason: "LOCAL_PCM_NOT_PROVIDED" });
      continue;
    }
    assertLocalPcm(sample, entry);
    totalPcmSamples += entry.pcm.length;
    if (totalPcmSamples > MAX_TOTAL_PCM_SAMPLES) throw new RangeError("DH49_TOTAL_PCM_SAMPLE_LIMIT_EXCEEDED");
    const spectrum = analyzeSpectrum(entry.pcm, {
      sampleRate: entry.sampleRate,
      frameMs: FRAME_MS,
      hopMs: HOP_MS,
      nfft: nextPowerOfTwo(Math.round(entry.sampleRate * FRAME_MS / 1000)),
      melBins: MEL_BINS,
      minF0Hz: 65,
      maxF0Hz: Math.min(800, entry.sampleRate / 2 - 1)
    });
    const frames = [];
    for (const acousticFrame of spectrum.frames) {
      const unit = sample.annotation.units.find(item =>
        acousticFrame.centerMs >= item.startMs && acousticFrame.centerMs < item.endMs
      );
      if (!unit) continue;
      frames.push({
        timestampMs: acousticFrame.centerMs,
        features: featureVector(acousticFrame, entry.sampleRate),
        phone: unit.phone,
        tone: unit.tone
      });
    }
    if (frames.length < 2) {
      rejectedSamples.push({ sampleId: sample.sampleId, reason: "INSUFFICIENT_ANNOTATED_ACOUSTIC_FRAMES" });
      continue;
    }
    totalExtractedFrames += frames.length;
    sequencesBySampleId[sample.sampleId] = {
      sourceAudioSha256: entry.sourceAudioSha256,
      frames
    };
  }
  const training = trainDH47FromManifest(manifest, sequencesBySampleId, options);
  return {
    ...training,
    featureExtraction: {
      engine: "AIVAULT_DH49_DH42_DH45_CPU_FEATURE_BRIDGE",
      method: "DH42_CPU_STFT_MEL_AUTOCORRELATION",
      featureDimensions: FEATURE_SIZE,
      melBins: MEL_BINS,
      frameMs: FRAME_MS,
      hopMs: HOP_MS,
      extractedFrameCount: totalExtractedFrames,
      totalPcmSamples,
      sourceAudioSha256Attestation: "CALLER_SUPPLIED_NOT_INDEPENDENTLY_RECOMPUTED",
      uploaded: false
    },
    rejectedSamples: [...rejectedSamples, ...training.rejectedSamples.filter(item =>
      !rejectedSamples.some(rejected => rejected.sampleId === item.sampleId)
    )],
    status: "LOCAL_PCM_CPU_TRAINED_IN_MEMORY_REQUIRES_REAL_CORPUS_EVALUATION",
    warnings: [
      "DH-49 uses deterministic DH-42 CPU descriptors; these are not learned phoneme embeddings.",
      "The source SHA256 is an attestation binding; DH-49 does not independently hash decoded PCM against the original compressed file.",
      "Only annotation-covered acoustic frames are passed to DH-47.",
      "Speaker-disjoint evaluation and all DH-47 training limitations still apply.",
      "Singing, accompaniment, vibrato, melisma, Mandarin tone accuracy, and iPhone Safari remain REQUIRES TEST."
    ]
  };
}
