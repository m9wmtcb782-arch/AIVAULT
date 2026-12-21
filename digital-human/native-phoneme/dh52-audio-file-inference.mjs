/**
 * DH-52 — Local audio-file inference with an in-memory DH-47 model.
 * Hashes original file bytes, decodes locally with Web Audio, extracts the
 * DH-45/DH-49 46D descriptors, and runs DH-47/DH-46 CPU frame inference.
 * No upload, network, persistence, or paid API.
 */
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { inferDH47Sequence } from "./dh47-cpu-gru-trainer.mjs";
import { DH46_MODEL_SCHEMA } from "./dh46-bidirectional-gru-runtime.mjs";

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_DURATION_MS = 20_000;
const MEL_BINS = 40;
const FRAME_MS = 25;
const HOP_MS = 10;

function resolveCrypto(options) {
  const provider = options.cryptoProvider ?? globalThis.crypto;
  if (!provider?.subtle?.digest) throw new Error("DH52_WEBCRYPTO_SHA256_UNAVAILABLE");
  return provider;
}
function resolveAudioContext(options) {
  if (typeof options.audioContextFactory === "function") return options.audioContextFactory();
  const AudioContextCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioContextCtor) throw new Error("DH52_WEB_AUDIO_API_UNAVAILABLE");
  return new AudioContextCtor();
}
async function hashFile(bytes, cryptoProvider) {
  const digest = await cryptoProvider.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}
function toMono(audioBuffer) {
  if (!Number.isInteger(audioBuffer.numberOfChannels) ||
      audioBuffer.numberOfChannels < 1 || audioBuffer.numberOfChannels > 2) {
    throw new Error("DH52_CHANNEL_COUNT_UNSUPPORTED");
  }
  if (!Number.isInteger(audioBuffer.length) || audioBuffer.length < 1) {
    throw new Error("DH52_DECODED_AUDIO_EMPTY");
  }
  const mono = new Float32Array(audioBuffer.length);
  for (let channel = 0; channel < audioBuffer.numberOfChannels; channel++) {
    const source = audioBuffer.getChannelData(channel);
    if (!source || source.length !== mono.length) throw new Error("DH52_DECODED_CHANNEL_INVALID");
    const gain = 1 / audioBuffer.numberOfChannels;
    for (let i = 0; i < source.length; i++) {
      if (!Number.isFinite(source[i]) || source[i] < -1 || source[i] > 1) throw new Error("DH52_DECODED_PCM_OUT_OF_RANGE");
      mono[i] += source[i] * gain;
    }
  }
  return mono;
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
  if (features.length !== 46 || features.some(value => !Number.isFinite(value))) {
    throw new Error("DH52_FEATURE_VECTOR_INVALID");
  }
  return features;
}

/** Run frame-level phone/tone inference on a new local audio file. */
export async function inferDH52AudioFile(model, file, options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) throw new TypeError("DH52_OPTIONS_INVALID");
  if (!model || model.schema !== DH46_MODEL_SCHEMA) throw new TypeError("DH52_TRAINED_DH46_MODEL_REQUIRED");
  if (!file || typeof file.arrayBuffer !== "function" ||
      !Number.isSafeInteger(file.size) || file.size <= 0) {
    throw new TypeError("DH52_AUDIO_BLOB_REQUIRED");
  }
  const maxBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const maxDurationMs = options.maxDurationMs ?? MAX_DURATION_MS;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024 || maxBytes > 128 * 1024 * 1024) {
    throw new RangeError("DH52_MAX_FILE_BYTES_INVALID");
  }
  if (!Number.isFinite(maxDurationMs) || maxDurationMs < 100 || maxDurationMs > 120_000) {
    throw new RangeError("DH52_MAX_DURATION_INVALID");
  }
  if (file.size > maxBytes) throw new RangeError("DH52_FILE_SIZE_LIMIT_EXCEEDED");
  const cryptoProvider = resolveCrypto(options);
  const bytes = await file.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== file.size) {
    throw new Error("DH52_SOURCE_FILE_READ_FAILED");
  }
  const sourceAudioSha256 = await hashFile(bytes, cryptoProvider);
  const context = resolveAudioContext(options);
  try {
    const decoded = await context.decodeAudioData(bytes.slice(0));
    if (!decoded || !Number.isInteger(decoded.sampleRate) || decoded.sampleRate < 8000 || decoded.sampleRate > 192000) {
      throw new Error("DH52_DECODED_SAMPLE_RATE_INVALID");
    }
    if (!Number.isFinite(decoded.duration) || decoded.duration <= 0 ||
        decoded.duration * 1000 > maxDurationMs ||
        Math.abs(decoded.duration - decoded.length / decoded.sampleRate) > 0.05) {
      throw new RangeError("DH52_DECODED_DURATION_INVALID_OR_LIMIT_EXCEEDED");
    }
    const pcm = toMono(decoded);
    const spectrum = analyzeSpectrum(pcm, {
      sampleRate: decoded.sampleRate,
      frameMs: FRAME_MS,
      hopMs: HOP_MS,
      melBins: MEL_BINS,
      nfft: nextPowerOfTwo(Math.round(decoded.sampleRate * FRAME_MS / 1000)),
      minF0Hz: 65,
      maxF0Hz: Math.min(800, decoded.sampleRate / 2 - 1)
    });
    if (!spectrum.frames.length) throw new Error("DH52_NO_COMPLETE_ACOUSTIC_FRAMES");
    const timestampsMs = spectrum.frames.map(frame => frame.centerMs);
    const inference = inferDH47Sequence(
      model,
      spectrum.frames.map(frame => featureVector(frame, decoded.sampleRate)),
      { abstainThreshold: options.abstainThreshold ?? 0.55, timestampsMs }
    );
    const unresolvedFrames = inference.frames.filter(frame => frame.status === "unresolved").length;
    return {
      schema: "aivault.dh52.audio-file-inference.v1",
      engine: "AIVAULT_DH52_LOCAL_CPU_AUDIO_INFERENCE",
      sourceAudioSha256,
      sampleRate: decoded.sampleRate,
      durationMs: spectrum.durationMs,
      frameCount: inference.frameCount,
      unresolvedFrames,
      resolvedFrames: inference.frameCount - unresolvedFrames,
      frames: inference.frames,
      modelVersion: inference.modelVersion,
      modelWeightsSource: inference.modelWeightsSource,
      trainedWeightsVerified: inference.trainedWeightsVerified,
      uploaded: false,
      persisted: false,
      inferenceOnly: true,
      warnings: [
        "Output is frame-level phone/tone classification, not transcript decoding or forced alignment.",
        "Bidirectional GRU inference uses future frames and is not zero-latency streaming.",
        "Low-confidence frames remain unresolved; no phoneme is invented for them.",
        "Singing, accompaniment, vibrato, melisma, Mandarin tone accuracy, and iPhone Safari remain REQUIRES TEST."
      ]
    };
  } finally {
    if (typeof context.close === "function" && context.state !== "closed") await context.close();
  }
}
function nextPowerOfTwo(value) {
  let result = 256;
  while (result < value) result *= 2;
  return result;
}
