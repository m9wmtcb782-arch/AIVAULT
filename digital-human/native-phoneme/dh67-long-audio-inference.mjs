/**
 * DH-67 — Browser-local long-form audio chunk inference.
 * No upload, persistence, or network inference.
 */
import { inferDH52AudioFile } from "./dh52-audio-file-inference.mjs";
import { createDH63PhoneSegmentCandidates } from "./dh63-frame-to-phone-candidates.mjs";
import { planDH66Chunks, mergeDH66ChunkCandidates } from "./dh66-chunked-candidate-inference.mjs";

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_DURATION_MS = 600_000;
const MAX_DECODED_CHANNEL_SAMPLES = 30_000_000;
const RIGHTS_TYPES = new Set(["original_recording", "explicit_consent", "public_domain", "licensed"]);
const finite = Number.isFinite;
const round3 = value => Math.round(value * 1000) / 1000;

function fail(code, Type = TypeError) {
  const error = new Type(code);
  error.code = code;
  throw error;
}
function resolveCrypto(options) {
  const provider = options.cryptoProvider ?? globalThis.crypto;
  if (!provider?.subtle?.digest) fail("DH67_WEBCRYPTO_SHA256_UNAVAILABLE");
  return provider;
}
function resolveAudioContext(factory, code) {
  if (typeof factory === "function") return factory();
  const AudioContextCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioContextCtor) fail(code);
  return new AudioContextCtor();
}
async function sha256Hex(bytes, cryptoProvider) {
  const digest = await cryptoProvider.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}
function validateRights(rights) {
  if (!rights || typeof rights !== "object" || Array.isArray(rights) ||
      !RIGHTS_TYPES.has(rights.sourceType) ||
      typeof rights.evidenceRef !== "string" || !rights.evidenceRef.trim() ||
      rights.rightsConfirmed !== true || rights.consentConfirmed !== true ||
      typeof rights.usageScope !== "string" ||
      !/(^|[^a-z])(inference|evaluation)([^a-z]|$)/i.test(rights.usageScope)) {
    fail("DH67_AUDIO_RIGHTS_AND_CONSENT_REQUIRED");
  }
  return {
    sourceType: rights.sourceType,
    evidenceRef: rights.evidenceRef.trim(),
    usageScope: rights.usageScope.trim(),
    rightsConfirmed: true,
    consentConfirmed: true
  };
}
function validateAudioBuffer(decoded, maxDurationMs) {
  if (!decoded || !Number.isInteger(decoded.sampleRate) ||
      decoded.sampleRate < 8_000 || decoded.sampleRate > 192_000) {
    fail("DH67_DECODED_SAMPLE_RATE_INVALID");
  }
  if (!Number.isInteger(decoded.numberOfChannels) ||
      decoded.numberOfChannels < 1 || decoded.numberOfChannels > 2) {
    fail("DH67_CHANNEL_COUNT_UNSUPPORTED");
  }
  if (!Number.isSafeInteger(decoded.length) || decoded.length < 1 ||
      decoded.length * decoded.numberOfChannels > MAX_DECODED_CHANNEL_SAMPLES) {
    fail("DH67_DECODED_PCM_MEMORY_LIMIT_EXCEEDED", RangeError);
  }
  const durationMs = decoded.length / decoded.sampleRate * 1000;
  if (!finite(decoded.duration) || decoded.duration <= 0 ||
      Math.abs(decoded.duration * 1000 - durationMs) > 100 ||
      durationMs > maxDurationMs || durationMs > MAX_DURATION_MS) {
    fail("DH67_DECODED_DURATION_INVALID_OR_LIMIT_EXCEEDED", RangeError);
  }
  for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
    const data = decoded.getChannelData(channel);
    if (!data || data.length !== decoded.length) fail("DH67_DECODED_CHANNEL_INVALID");
  }
  return round3(durationMs);
}
function extractMonoChunk(decoded, startMs, endMs) {
  const start = Math.max(0, Math.min(decoded.length, Math.round(startMs * decoded.sampleRate / 1000)));
  const end = Math.max(start, Math.min(decoded.length, Math.round(endMs * decoded.sampleRate / 1000)));
  if (end <= start) fail("DH67_EMPTY_CHUNK", RangeError);
  const mono = new Float32Array(end - start);
  const gain = 1 / decoded.numberOfChannels;
  for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
    const source = decoded.getChannelData(channel);
    for (let i = start; i < end; i++) {
      const value = source[i];
      if (!finite(value) || value < -1 || value > 1) fail("DH67_PCM_SAMPLE_OUT_OF_RANGE");
      mono[i - start] += value * gain;
    }
  }
  return { mono, startSample: start, endSample: end };
}
function writeAscii(view, offset, value) {
  for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
}
function encodeMonoPcm16Wav(samples, sampleRate) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767), true);
  }
  return bytes;
}
function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error("DH67_INFERENCE_ABORTED");
  error.name = "AbortError";
  error.code = "DH67_INFERENCE_ABORTED";
  throw error;
}

/**
 * model: caller-supplied in-memory DH-46/DH-47 model.
 * file: local Blob/File.
 * options.audioRights: explicit rights/consent declaration for inference/evaluation.
 */
export async function inferDH67LongAudioCandidates(model, file, options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) fail("DH67_OPTIONS_INVALID");
  const rightsEvidence = validateRights(options.audioRights);
  if (!model || typeof model !== "object") fail("DH67_MODEL_REQUIRED");
  if (!file || typeof file.arrayBuffer !== "function" ||
      !Number.isSafeInteger(file.size) || file.size <= 0) fail("DH67_AUDIO_BLOB_REQUIRED");
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const maxDurationMs = options.maxDurationMs ?? MAX_DURATION_MS;
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1024 || maxFileBytes > MAX_FILE_BYTES) {
    fail("DH67_MAX_FILE_BYTES_INVALID", RangeError);
  }
  if (!finite(maxDurationMs) || maxDurationMs < 1_000 || maxDurationMs > MAX_DURATION_MS) {
    fail("DH67_MAX_DURATION_INVALID", RangeError);
  }
  if (file.size > maxFileBytes) fail("DH67_FILE_SIZE_LIMIT_EXCEEDED", RangeError);
  if (options.onProgress !== undefined && typeof options.onProgress !== "function") {
    fail("DH67_PROGRESS_CALLBACK_INVALID");
  }
  const cryptoProvider = resolveCrypto(options);
  const sourceBytes = await file.arrayBuffer();
  if (!(sourceBytes instanceof ArrayBuffer) || sourceBytes.byteLength !== file.size) {
    fail("DH67_SOURCE_FILE_READ_FAILED");
  }
  const sourceAudioSha256 = await sha256Hex(sourceBytes, cryptoProvider);
  throwIfAborted(options.signal);
  options.onProgress?.({ phase: "decode", completed: 0, total: 1 });
  const sourceContext = resolveAudioContext(
    options.sourceAudioContextFactory ?? options.audioContextFactory,
    "DH67_WEB_AUDIO_API_UNAVAILABLE"
  );
  try {
    let decoded;
    try {
      decoded = await sourceContext.decodeAudioData(sourceBytes.slice(0));
    } catch (error) {
      throw new Error("DH67_SOURCE_AUDIO_DECODE_FAILED:" + (error?.message ?? String(error)));
    }
    const durationMs = validateAudioBuffer(decoded, maxDurationMs);
    const chunkPlan = planDH66Chunks({
      durationMs,
      chunkDurationMs: options.chunkDurationMs ?? 20_000,
      overlapMs: options.overlapMs ?? 400,
      maxChunks: options.maxChunks ?? 32
    });
    const chunkResults = [];
    const chunkDiagnostics = [];
    for (const chunk of chunkPlan.chunks) {
      throwIfAborted(options.signal);
      const { mono, startSample, endSample } = extractMonoChunk(decoded, chunk.startMs, chunk.endMs);
      const wavBytes = encodeMonoPcm16Wav(mono, decoded.sampleRate);
      const chunkSha256 = await sha256Hex(wavBytes, cryptoProvider);
      const chunkBlob = new Blob([wavBytes], { type: "audio/wav" });
      const inference = await inferDH52AudioFile(model, chunkBlob, {
        cryptoProvider,
        audioContextFactory: options.inferenceAudioContextFactory ?? options.audioContextFactory,
        maxFileBytes: Math.min(32 * 1024 * 1024, maxFileBytes),
        maxDurationMs: 20_000,
        abstainThreshold: options.abstainThreshold ?? 0.55
      });
      if (inference.sourceAudioSha256.toLowerCase() !== chunkSha256.toLowerCase()) {
        fail("DH67_CHUNK_HASH_MISMATCH");
      }
      const candidates = createDH63PhoneSegmentCandidates(inference, options.dh63Options ?? {});
      chunkResults.push({
        chunkIndex: chunk.index,
        sourceAudioSha256: chunkSha256,
        durationMs: inference.durationMs,
        segments: candidates.segments
      });
      chunkDiagnostics.push({
        chunkIndex: chunk.index,
        startMs: chunk.startMs,
        endMs: chunk.endMs,
        durationMs: inference.durationMs,
        sampleStart: startSample,
        sampleEnd: endSample,
        sourceAudioSha256: chunkSha256,
        frameCount: inference.frameCount,
        unresolvedFrames: inference.unresolvedFrames,
        candidateSegmentCount: candidates.summary.candidateSegmentCount,
        modelVersion: inference.modelVersion,
        modelWeightsSource: inference.modelWeightsSource,
        trainedWeightsVerified: inference.trainedWeightsVerified
      });
      options.onProgress?.({
        phase: "inference",
        completed: chunk.index + 1,
        total: chunkPlan.chunkCount,
        chunkIndex: chunk.index
      });
    }
    throwIfAborted(options.signal);
    const merged = mergeDH66ChunkCandidates({
      chunkPlan,
      chunkResults,
      sourceAudioSha256,
      durationMs
    });
    return {
      schema: "aivault.dh67.long-audio-candidate-inference.v1",
      engine: "AIVAULT_DH67_LOCAL_CPU_LONG_AUDIO_INFERENCE",
      sourceAudioSha256,
      durationMs,
      sampleRateHz: decoded.sampleRate,
      sourceChannels: decoded.numberOfChannels,
      chunkPlan,
      chunkDiagnostics,
      merged,
      rightsEvidence,
      modelVersion: model.version ?? null,
      modelWeightsSource: model.weightsSource ?? null,
      trainedWeightsVerified: model.trainedWeightsVerified === true,
      sampleRateCompatibility: "NOT_VERIFIED_MODEL_TRAINING_RATE_NOT_RECORDED",
      modelAccuracy: "NOT_VERIFIED",
      automaticAlignment: false,
      transcriptGenerated: false,
      uploaded: false,
      persisted: false,
      humanReviewRequired: true,
      approvalStatus: "CANDIDATE_ONLY",
      warnings: [
        "DH-67 decodes and processes audio locally; original audio and chunk WAV files remain in memory only.",
        "Stereo input is arithmetic-mean downmixed to mono; chunk WAV encoding is PCM signed 16-bit little-endian with no sample-rate conversion.",
        "The DH-47 model schema does not record its training sample rate; matching inference sample rate and model accuracy are NOT VERIFIED.",
        "DH-52 outputs frame-level model predictions, not a transcript or forced alignment; DH-63 and DH-66 outputs remain candidates requiring human review.",
        "Singing/accompaniment accuracy, chunk seam quality, real human visual lip-sync, and iPhone Safari remain REQUIRES TEST."
      ]
    };
  } finally {
    if (typeof sourceContext.close === "function" && sourceContext.state !== "closed") {
      await sourceContext.close();
    }
  }
}
