import { validateCorpusManifest, authorizeDh39SingingTrainingScope } from "./dh39-corpus-schema.mjs";
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { trainDh78CtcModel } from "./dh78-ctc-sequence-trainer.mjs";

const SAMPLE_RATE = 16000;
const FRAME_MS = 25;
const HOP_MS = 10;
const MEL_BINS = 40;
const NFFT = 512;
const MAX_SAMPLE_MS = 20000;
const MAX_PCM_SAMPLES = SAMPLE_RATE * MAX_SAMPLE_MS / 1000;
const MAX_TOTAL_PCM_SAMPLES = 12000000;
const MAX_SAMPLES = 128;
const FEATURE_SPEC = Object.freeze({
  type: "DH49_DH42_DH45_CPU_46D",
  dimension: 46,
  melBins: MEL_BINS,
  sampleRate: SAMPLE_RATE,
  frameMs: FRAME_MS,
  hopMs: HOP_MS,
  nfft: NFFT,
  minF0Hz: 65,
  maxF0Hz: 800,
  minMelHz: 40,
  maxMelHz: 8000,
  vectorVersion: "DH49_FEATURE_VECTOR_V1",
  algorithm: "DH42_HANN_STFT_TRIANGULAR_MEL_LOG1P"
});

function assert(ok, code, Type = TypeError) {
  if (!ok) throw new Type(code);
}
function approvedForTraining(sample) {
  return sample.annotation?.status === "approved" &&
    sample.rights?.consentConfirmed === true;
}
function allowedRecordingMode(sample, includeMixed) {
  return sample.recording?.mode === "singing" ||
    (includeMixed === true && sample.recording?.mode === "mixed");
}
function featureVector(frame) {
  const values = [
    ...frame.mel,
    Math.log1p(Math.max(0, frame.rms) * 100),
    frame.spectralCentroidHz / (SAMPLE_RATE / 2),
    frame.spectralFlux,
    frame.voiced ? 1 : 0,
    frame.f0Hz == null ? 0 : frame.f0Hz / 1000,
    frame.f0Confidence
  ];
  assert(values.length === 46 && values.every(Number.isFinite), "DH80_FEATURE_VECTOR_INVALID");
  return values;
}
function validatePcm(sample, entry) {
  assert(entry && (entry.pcm instanceof Float32Array || entry.pcm instanceof Float64Array),
    "DH80_PCM_FLOAT_ARRAY_REQUIRED");
  // The manifest describes the original file's rate; the PCM entry must
  // already be resampled to the model's canonical 16 kHz rate.
  assert(entry.sampleRate === SAMPLE_RATE,
    "DH80_PCM_SAMPLE_RATE_MUST_BE_16KHZ", RangeError);
  assert(sample.audio.channels === 1, "DH80_MONO_SOURCE_AUDIO_REQUIRED", RangeError);
  assert(String(entry.sourceAudioSha256 || "").toLowerCase() === sample.audio.sha256.toLowerCase(),
    "DH80_AUDIO_HASH_ATTESTATION_MISMATCH");
  assert(entry.pcm.length > 0 && entry.pcm.length <= MAX_PCM_SAMPLES,
    "DH80_PCM_LENGTH_INVALID", RangeError);
  for (let i = 0; i < entry.pcm.length; i++) {
    assert(Number.isFinite(entry.pcm[i]) && entry.pcm[i] >= -1 && entry.pcm[i] <= 1,
      "DH80_PCM_SAMPLE_INVALID:" + i, RangeError);
  }
  const durationMs = entry.pcm.length / SAMPLE_RATE * 1000;
  assert(Math.abs(durationMs - sample.audio.durationMs) <= 100,
    "DH80_PCM_DURATION_MISMATCH", RangeError);
  return durationMs;
}
function buildSample(sample, entry, phoneInventory) {
  const units = sample.annotation.units;
  assert(units.length > 0, "DH80_ANNOTATION_UNITS_REQUIRED");
  assert(units.every(unit => unit.kind === undefined || unit.kind === "phoneme"),
    "DH80_ONLY_PHONEME_UNITS_SUPPORTED");
  const targetPhoneIds = units.map(unit => phoneInventory.indexOf(unit.phone));
  assert(targetPhoneIds.every(id => id >= 0), "DH80_PHONE_INVENTORY_LOOKUP_FAILED");
  const spectrum = analyzeSpectrum(entry.pcm, {
    sampleRate: SAMPLE_RATE,
    frameMs: FRAME_MS,
    hopMs: HOP_MS,
    nfft: NFFT,
    melBins: MEL_BINS,
    minF0Hz: FEATURE_SPEC.minF0Hz,
    maxF0Hz: FEATURE_SPEC.maxF0Hz,
    minMelHz: FEATURE_SPEC.minMelHz,
    maxMelHz: FEATURE_SPEC.maxMelHz
  });
  const frames = spectrum.frames.map(featureVector);
  assert(frames.length > 0 && frames.length <= 4000, "DH80_FEATURE_FRAMES_INVALID");
  assert(frames.length >= targetPhoneIds.length +
    targetPhoneIds.slice(1).filter((phone, i) => phone === targetPhoneIds[i]).length,
    "DH80_CTC_SEQUENCE_TOO_SHORT");
  return {
    schemaVersion: "1.0.0",
    sampleId: sample.sampleId,
    speakerId: sample.recording.speakerId,
    sourceAudioSha256: sample.audio.sha256.toLowerCase(),
    rightsGate: "PASSED_DECLARATIONS_ONLY",
    annotationGate: "APPROVED_HUMAN_SEQUENCE_ANNOTATION",
    audioUploaded: false,
    trainingExecution: "LOCAL_IN_MEMORY",
    featureSpec: { ...FEATURE_SPEC },
    phoneInventory: phoneInventory.slice(),
    frames,
    targetPhoneIds,
    recordingMode: sample.recording.mode
  };
}

/**
 * Compile approved DH-39 samples and local PCM into DH-78 CTC training records.
 * pcmBySampleId[id] = { pcm: Float32Array|Float64Array, sampleRate, sourceAudioSha256 }.
 * Audio bytes are never uploaded or included in the returned training records.
 */
export function compileDh80CtcSamples(manifest, pcmBySampleId, { includeMixed = false } = {}) {
  const validation = validateCorpusManifest(manifest);
  assert(validation.ok, "DH80_CORPUS_MANIFEST_INVALID");
  assert(Array.isArray(manifest.samples) && manifest.samples.length <= MAX_SAMPLES,
    "DH80_SAMPLE_COUNT_LIMIT", RangeError);
  assert(pcmBySampleId && typeof pcmBySampleId === "object", "DH80_LOCAL_PCM_MAP_REQUIRED");
  let totalPcmSamples = 0;
  const accepted = [];
  const rejected = [];
  for (const sample of manifest.samples) {
    if (!approvedForTraining(sample)) {
      rejected.push({ sampleId: sample.sampleId, reason: "ANNOTATION_OR_TRAINING_RIGHTS_NOT_APPROVED" });
      continue;
    }
    if (!allowedRecordingMode(sample, includeMixed)) {
      rejected.push({ sampleId: sample.sampleId, reason: "RECORDING_MODE_NOT_ALLOWED_FOR_SINGING_CTC" });
      continue;
    }
    const scope = authorizeDh39SingingTrainingScope(sample, { includeMixed });
    assert(scope.ok, "DH80_" + scope.reason);
    const entry = pcmBySampleId[sample.sampleId];
    if (!entry) {
      rejected.push({ sampleId: sample.sampleId, reason: "LOCAL_PCM_NOT_PROVIDED" });
      continue;
    }
    const durationMs = validatePcm(sample, entry);
    totalPcmSamples += entry.pcm.length;
    assert(totalPcmSamples <= MAX_TOTAL_PCM_SAMPLES, "DH80_TOTAL_PCM_LIMIT_EXCEEDED", RangeError);
    accepted.push({ sample, entry, durationMs });
  }
  assert(accepted.length >= 3, "DH80_AT_LEAST_THREE_APPROVED_RECORDINGS_REQUIRED");
  const speakers = new Set(accepted.map(x => x.sample.recording.speakerId));
  assert(speakers.size >= 3, "DH80_AT_LEAST_THREE_SPEAKERS_REQUIRED");
  const inventory = [...new Set(accepted.flatMap(x => x.sample.annotation.units.map(u => u.phone)))].sort();
  assert(inventory.length >= 2 && inventory.every(x => typeof x === "string" && x.trim()),
    "DH80_PHONE_INVENTORY_INVALID");
  const samples = accepted.map(({ sample, entry }) => buildSample(sample, entry, inventory));
  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH80_DH39_DH42_LOCAL_PCM_TO_DH78_CTC",
    featureSpec: FEATURE_SPEC,
    phoneInventory: inventory,
    samples,
    rejectedSamples: rejected,
    summary: {
      manifestSamples: manifest.samples.length,
      acceptedSamples: samples.length,
      rejectedSamples: rejected.length,
      speakerCount: speakers.size,
      recordingModes: [...new Set(samples.map(item => item.recordingMode))],
      mixedModeIncluded: includeMixed === true,
      phoneCount: inventory.length,
      featureFrameCount: samples.reduce((sum, item) => sum + item.frames.length, 0),
      pcmSamplesProcessed: totalPcmSamples,
      uploaded: false,
      rawAudioReturned: false
    },
    provenance: {
      sourceAudioSha256: samples.map(x => x.sourceAudioSha256),
      rightsGate: "PASSED_DECLARATIONS_ONLY",
      realCorpusVerified: false,
      corpusOrigin: "CALLER_SUPPLIED_NOT_INDEPENDENTLY_VERIFIED",
      recordingModes: [...new Set(samples.map(item => item.recordingMode))],
      mixedModeIncluded: includeMixed === true
    },
    limitations: [
      "Audio SHA-256 is caller-attested against the manifest; this function does not independently hash the original compressed file.",
      "Only approved, rights-declared, human-reviewed phoneme units are accepted; declarations still require independent rights review.",
      "This compiler uses the exact DH-49/DH-42/DH-45 46D CPU feature vector; it does not separate vocals from accompaniment.",
      "No lyric transcription or forced alignment is performed; target phone sequences come from human annotations.",
      "The caller must preserve speaker-disjoint evaluation; DH-78 performs deterministic speaker-level splitting."
    ]
  });
}

export function trainDh80CtcFromManifest(manifest, pcmBySampleId, options = {}) {
  const { includeMixed = false, ...trainingOptions } = options;
  const compiled = compileDh80CtcSamples(manifest, pcmBySampleId, { includeMixed });
  const training = trainDh78CtcModel(compiled.samples, trainingOptions);
  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH80_LOCAL_PCM_CTC_TRAINING",
    compiledSummary: compiled.summary,
    rejectedSamples: compiled.rejectedSamples,
    status: training.status ?? "EXPERIMENTAL_TRAINING_COMPLETED",
    readiness: training.readiness,
    training,
    modelTraining: training.modelTraining === true,
    audioUploaded: false,
    deployment: false,
    realCorpusVerified: false
  });
}

export const DH80_FEATURE_SPEC = FEATURE_SPEC;
