/**
 * DH-50 — Browser-local audio file ingestion for the native phonetic trainer.
 * Hashes the exact source file bytes, decodes with Web Audio, validates the
 * decoded format against DH-39, downmixes to mono, and invokes DH-49.
 * No upload, network, persistence, or paid service.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";
import { trainDH49FromPcmManifest } from "./dh49-pcm-to-gru-training.mjs";

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_DURATION_MS = 20_000;
const MAX_MANIFEST_SAMPLES = 128;
const MAX_TOTAL_FILE_BYTES = 128 * 1024 * 1024;
const MAX_TOTAL_PCM_SAMPLES = 12_000_000;
const SHA256 = /^[a-f0-9]{64}$/i;

function resolveCrypto(options) {
  const provider = options.cryptoProvider ?? globalThis.crypto;
  if (!provider?.subtle?.digest) throw new Error("DH50_WEBCRYPTO_SHA256_UNAVAILABLE");
  return provider;
}
function resolveAudioContext(options, sampleRate) {
  if (typeof options.audioContextFactory === "function") {
    return options.audioContextFactory({ sampleRate });
  }
  const AudioContextCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioContextCtor) throw new Error("DH50_WEB_AUDIO_API_UNAVAILABLE");
  try { return new AudioContextCtor({ sampleRate }); }
  catch { return new AudioContextCtor(); }
}
async function sha256Hex(bytes, cryptoProvider) {
  const digest = await cryptoProvider.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}
function validateFile(sample, file) {
  if (!file || typeof file.arrayBuffer !== "function" ||
      !Number.isSafeInteger(file.size) || file.size <= 0) {
    throw new TypeError("DH50_AUDIO_BLOB_REQUIRED:" + sample.sampleId);
  }
  if (file.size > MAX_FILE_BYTES) throw new RangeError("DH50_FILE_SIZE_LIMIT_EXCEEDED:" + sample.sampleId);
  if (sample.audio.durationMs > MAX_DURATION_MS) {
    throw new RangeError("DH50_MANIFEST_DURATION_LIMIT_EXCEEDED:" + sample.sampleId);
  }
}
function downmixToMono(audioBuffer, expectedChannels, sampleId) {
  if (!Number.isInteger(audioBuffer.numberOfChannels) ||
      audioBuffer.numberOfChannels !== expectedChannels ||
      audioBuffer.numberOfChannels < 1 || audioBuffer.numberOfChannels > 2) {
    throw new Error("DH50_CHANNEL_COUNT_MISMATCH:" + sampleId);
  }
  const length = audioBuffer.length;
  if (!Number.isInteger(length) || length <= 0) throw new Error("DH50_DECODED_AUDIO_EMPTY:" + sampleId);
  const mono = new Float32Array(length);
  for (let channel = 0; channel < audioBuffer.numberOfChannels; channel++) {
    const samples = audioBuffer.getChannelData(channel);
    if (!samples || samples.length !== length) throw new Error("DH50_DECODED_CHANNEL_INVALID:" + sampleId);
    const gain = 1 / audioBuffer.numberOfChannels;
    for (let i = 0; i < length; i++) {
      const value = samples[i];
      if (!Number.isFinite(value) || value < -1 || value > 1) throw new Error("DH50_DECODED_PCM_OUT_OF_RANGE:" + sampleId);
      mono[i] += value * gain;
    }
  }
  return mono;
}

/**
 * audioFilesBySampleId[id] = File|Blob containing the exact audio bytes whose
 * SHA-256 is recorded in manifest.samples[].audio.sha256.
 */
export async function trainDH50FromAudioFiles(manifest, audioFilesBySampleId, options = {}) {
  const validation = validateCorpusManifest(manifest);
  if (!validation.ok) {
    const error = new Error("DH-39 corpus validation failed; DH-50 ingestion refused");
    error.validation = validation; throw error;
  }
  if (!audioFilesBySampleId || typeof audioFilesBySampleId !== "object") {
    throw new TypeError("DH50_AUDIO_FILE_MAP_REQUIRED");
  }
  if (manifest.samples.length > MAX_MANIFEST_SAMPLES) throw new RangeError("DH50_MANIFEST_SAMPLE_LIMIT_EXCEEDED");
  const cryptoProvider = resolveCrypto(options);
  const pcmBySampleId = {};
  const verifiedSourceHashes = {};
  const rejectedFiles = [];
  let totalFileBytes = 0;
  let totalPcmSamples = 0;
  for (const sample of manifest.samples) {
    const trainingAllowed = sample.annotation.status === "approved" &&
      sample.rights.consentConfirmed === true &&
      /(^|[^a-z])training([^a-z]|$)/i.test(String(sample.rights.usageScope));
    if (!trainingAllowed) {
      rejectedFiles.push({ sampleId: sample.sampleId, reason: "ANNOTATION_OR_TRAINING_RIGHTS_NOT_APPROVED" });
      continue;
    }
    const file = audioFilesBySampleId[sample.sampleId];
    if (!file) {
      rejectedFiles.push({ sampleId: sample.sampleId, reason: "LOCAL_AUDIO_FILE_NOT_PROVIDED" });
      continue;
    }
    validateFile(sample, file);
    totalFileBytes += file.size;
    if (totalFileBytes > MAX_TOTAL_FILE_BYTES) throw new RangeError("DH50_TOTAL_FILE_BYTES_LIMIT_EXCEEDED");
    const bytes = await file.arrayBuffer();
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== file.size) {
      throw new Error("DH50_SOURCE_FILE_READ_FAILED:" + sample.sampleId);
    }
    const actualHash = await sha256Hex(bytes, cryptoProvider);
    if (!SHA256.test(sample.audio.sha256 ?? "") ||
        actualHash.toLowerCase() !== sample.audio.sha256.toLowerCase()) {
      throw new Error("DH50_SOURCE_AUDIO_SHA256_MISMATCH:" + sample.sampleId);
    }
    const context = resolveAudioContext(options, sample.audio.sampleRateHz);
    try {
      const decoded = await context.decodeAudioData(bytes.slice(0));
      if (!decoded || decoded.sampleRate !== sample.audio.sampleRateHz) {
        throw new Error("DH50_DECODED_SAMPLE_RATE_MISMATCH:" + sample.sampleId);
      }
      if (Math.abs(decoded.duration * 1000 - sample.audio.durationMs) > 100) {
        throw new Error("DH50_DECODED_DURATION_MISMATCH:" + sample.sampleId);
      }
      if (decoded.duration * 1000 > MAX_DURATION_MS) {
        throw new RangeError("DH50_DECODED_DURATION_LIMIT_EXCEEDED:" + sample.sampleId);
      }
      const pcm = downmixToMono(decoded, sample.audio.channels, sample.sampleId);
      totalPcmSamples += pcm.length;
      if (totalPcmSamples > MAX_TOTAL_PCM_SAMPLES) throw new RangeError("DH50_TOTAL_PCM_SAMPLE_LIMIT_EXCEEDED");
      pcmBySampleId[sample.sampleId] = {
        pcm,
        sampleRate: decoded.sampleRate,
        sourceAudioSha256: actualHash
      };
      verifiedSourceHashes[sample.sampleId] = actualHash;
    } finally {
      if (typeof context.close === "function" && context.state !== "closed") {
        await context.close();
      }
    }
  }
  const training = trainDH49FromPcmManifest(manifest, pcmBySampleId, options.trainingOptions ?? {});
  return {
    ...training,
    sourceIngestion: {
      engine: "AIVAULT_DH50_BROWSER_WEB_AUDIO",
      sourceFileSha256: "INDEPENDENTLY_COMPUTED_FROM_ORIGINAL_FILE_BYTES",
      verifiedSourceHashes,
      decodedToMonoPcm: true,
      uploaded: false,
      persisted: false,
      totalFileBytes,
      totalPcmSamples
    },
    rejectedFiles,
    warnings: [
      "DH-50 verifies the compressed/original file bytes against the DH-39 manifest SHA256 before decoding.",
      "Browser decode must preserve the manifest sample rate and channel count; incompatible browser decoding is rejected rather than silently resampled.",
      "PCM feature extraction and GRU training remain deterministic research baselines, not production speech or singing recognition.",
      "Real iPhone Safari codec, memory, and performance validation remains REQUIRES TEST."
    ]
  };
}
