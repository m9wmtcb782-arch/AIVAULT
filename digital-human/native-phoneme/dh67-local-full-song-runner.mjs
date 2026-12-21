/**
 * DH-67 — browser-local full-song runner over the DH-52 → DH-63 → DH-66 path.
 * Imports a checksummed DH-48 checkpoint, decodes one local source file,
 * encodes bounded mono PCM WAV chunks, runs the caller's own DH-46/47 weights,
 * and returns review-required candidate segments only.
 */
import { importDH48Checkpoint } from "./dh48-checkpoint-integrity.mjs";
import { inferDH52AudioFile } from "./dh52-audio-file-inference.mjs";
import { createDH63PhoneSegmentCandidates } from "./dh63-frame-to-phone-candidates.mjs";
import { planDH66Chunks, mergeDH66ChunkCandidates } from "./dh66-chunked-candidate-inference.mjs";

const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
const MAX_DURATION_MS = 600_000;
const MAX_DECODED_CHANNEL_SAMPLES = 30_000_000;
const MAX_CHUNK_BYTES = 32 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/i;
const RIGHTS_TYPES = new Set(["original_recording", "explicit_consent", "public_domain", "licensed"]);

function fail(code, Type = TypeError) { throw new Type(code); }
function resolveCrypto(options) {
  const provider = options.cryptoProvider ?? globalThis.crypto;
  if (!provider?.subtle?.digest) fail("DH67_WEBCRYPTO_SHA256_UNAVAILABLE", Error);
  return provider;
}
function createAudioContext(options) {
  if (typeof options.audioContextFactory === "function") return options.audioContextFactory();
  const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Ctor) fail("DH67_WEB_AUDIO_API_UNAVAILABLE", Error);
  return new Ctor();
}
async function digestHex(bytes, cryptoProvider) {
  const digest = await cryptoProvider.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}
function validateRights(rights) {
  if (!rights || typeof rights !== "object" || Array.isArray(rights) ||
      !RIGHTS_TYPES.has(rights.sourceType) ||
      typeof rights.evidenceRef !== "string" || !rights.evidenceRef.trim() ||
      rights.evidenceRef.trim().length > 1024 ||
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
function checkAbort(signal) {
  if (signal?.aborted) {
    const error = new Error("DH67_ABORTED");
    error.name = "AbortError";
    throw error;
  }
}
function validateAudioBuffer(decoded, options) {
  if (!decoded || !Number.isInteger(decoded.sampleRate) ||
      decoded.sampleRate < 8_000 || decoded.sampleRate > 192_000) {
    fail("DH67_SAMPLE_RATE_INVALID", RangeError);
  }
  if (!Number.isInteger(decoded.numberOfChannels) ||
      decoded.numberOfChannels < 1 || decoded.numberOfChannels > 2) {
    fail("DH67_CHANNEL_COUNT_UNSUPPORTED", RangeError);
  }
  if (!Number.isInteger(decoded.length) || decoded.length < 1 ||
      typeof decoded.getChannelData !== "function" ||
      decoded.length * decoded.numberOfChannels > options.maxDecodedChannelSamples) {
    fail("DH67_DECODED_PCM_LIMIT_EXCEEDED", RangeError);
  }
  const durationMs = decoded.length / decoded.sampleRate * 1000;
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > options.maxDurationMs ||
      !Number.isFinite(decoded.duration) || decoded.duration <= 0 ||
      Math.abs(durationMs - decoded.duration * 1000) > 50) {
    fail("DH67_DURATION_INVALID_OR_LIMIT_EXCEEDED", RangeError);
  }
  return durationMs;
}
function encodeMonoPcm16Wav(pcm, sampleRate) {
  if (!(pcm instanceof Float32Array) || !pcm.length ||
      !Number.isInteger(sampleRate) || sampleRate < 8_000 || sampleRate > 192_000) {
    fail("DH67_WAV_PCM_INPUT_INVALID");
  }
  const dataBytes = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < pcm.length; i++) {
    const sample = pcm[i];
    if (!Number.isFinite(sample) || sample < -1 || sample > 1) {
      fail("DH67_PCM_SAMPLE_OUT_OF_RANGE", RangeError);
    }
    const quantized = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    view.setInt16(44 + i * 2, quantized, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}
function extractMonoChunk(decoded, startMs, endMs) {
  const start = Math.max(0, Math.min(decoded.length,
    Math.round(startMs * decoded.sampleRate / 1000)));
  const end = Math.max(start, Math.min(decoded.length,
    Math.round(endMs * decoded.sampleRate / 1000)));
  if (end <= start) fail("DH67_CHUNK_SAMPLE_RANGE_EMPTY", RangeError);
  const output = new Float32Array(end - start);
  const channels = Array.from({ length: decoded.numberOfChannels },
    (_, channel) => decoded.getChannelData(channel));
  for (let channel = 0; channel < channels.length; channel++) {
    if (!channels[channel] || channels[channel].length !== decoded.length) {
      fail("DH67_DECODED_CHANNEL_INVALID");
    }
  }
  const gain = 1 / channels.length;
  for (let i = 0; i < output.length; i++) {
    let sample = 0;
    for (const channel of channels) {
      const value = channel[start + i];
      if (!Number.isFinite(value) || value < -1 || value > 1) {
        fail("DH67_DECODED_PCM_OUT_OF_RANGE", RangeError);
      }
      sample += value * gain;
    }
    if (!Number.isFinite(sample) || sample < -1 || sample > 1) {
      fail("DH67_MONO_PCM_OUT_OF_RANGE", RangeError);
    }
    output[i] = sample;
  }
  return output;
}

/**
 * checkpointText: JSON exported by DH-48.
 * audioFile: a browser File/Blob; both remain local and are never uploaded.
 */
export async function runDH67LocalFullSongInference({
  checkpointText,
  audioFile,
  options = {}
} = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    fail("DH67_OPTIONS_INVALID");
  }
  if (typeof checkpointText !== "string" || !checkpointText.trim()) {
    fail("DH67_CHECKPOINT_TEXT_REQUIRED");
  }
  const rightsEvidence = validateRights(options.audioRights);
  if (options.onProgress !== undefined && typeof options.onProgress !== "function") {
    fail("DH67_PROGRESS_CALLBACK_INVALID");
  }
  if (options.signal !== undefined &&
      (!options.signal || typeof options.signal.aborted !== "boolean")) {
    fail("DH67_ABORT_SIGNAL_INVALID");
  }
  if (!audioFile || typeof audioFile.arrayBuffer !== "function" ||
      !Number.isSafeInteger(audioFile.size) || audioFile.size <= 0) {
    fail("DH67_AUDIO_FILE_REQUIRED");
  }
  const maxSourceBytes = options.maxSourceBytes ?? MAX_SOURCE_BYTES;
  const maxDurationMs = options.maxDurationMs ?? MAX_DURATION_MS;
  const maxDecodedChannelSamples = options.maxDecodedChannelSamples ?? MAX_DECODED_CHANNEL_SAMPLES;
  if (!Number.isSafeInteger(maxSourceBytes) || maxSourceBytes < 1024 ||
      maxSourceBytes > 128 * 1024 * 1024) fail("DH67_MAX_SOURCE_BYTES_INVALID", RangeError);
  if (!Number.isFinite(maxDurationMs) || maxDurationMs < 100 ||
      maxDurationMs > MAX_DURATION_MS) fail("DH67_MAX_DURATION_INVALID", RangeError);
  if (!Number.isSafeInteger(maxDecodedChannelSamples) ||
      maxDecodedChannelSamples < 100_000 ||
      maxDecodedChannelSamples > 80_000_000) fail("DH67_PCM_BUDGET_INVALID", RangeError);
  if (audioFile.size > maxSourceBytes) fail("DH67_SOURCE_FILE_SIZE_LIMIT_EXCEEDED", RangeError);

  const cryptoProvider = resolveCrypto(options);
  const imported = await importDH48Checkpoint(checkpointText, { cryptoProvider });
  checkAbort(options.signal);
  const sourceBytes = await audioFile.arrayBuffer();
  if (!(sourceBytes instanceof ArrayBuffer) || sourceBytes.byteLength !== audioFile.size) {
    fail("DH67_SOURCE_FILE_READ_FAILED", Error);
  }
  const sourceAudioSha256 = await digestHex(sourceBytes, cryptoProvider);
  const context = typeof options.sourceAudioContextFactory === "function"\n    ? options.sourceAudioContextFactory()\n    : createAudioContext(options);
  let decoded;
  try {
    decoded = await context.decodeAudioData(sourceBytes.slice(0));
    const durationMs = validateAudioBuffer(decoded, {
      maxDurationMs,
      maxDecodedChannelSamples
    });
    if (options.chunkOptions !== undefined &&
        (!options.chunkOptions || typeof options.chunkOptions !== "object" ||
         Array.isArray(options.chunkOptions) || Object.hasOwn(options.chunkOptions, "durationMs"))) {
      fail("DH67_CHUNK_OPTIONS_INVALID");
    }
    const chunkPlan = planDH66Chunks({
      ...(options.chunkOptions ?? {}),
      durationMs
    });
    const chunkResults = [];
    const chunkDiagnostics = [];
    const progress = typeof options.onProgress === "function" ? options.onProgress : () => {};

    for (const chunk of chunkPlan.chunks) {
      checkAbort(options.signal);
      const pcm = extractMonoChunk(decoded, chunk.startMs, chunk.endMs);
      const wav = encodeMonoPcm16Wav(pcm, decoded.sampleRate);
      if (wav.size > MAX_CHUNK_BYTES) fail("DH67_CHUNK_FILE_SIZE_LIMIT_EXCEEDED", RangeError);
      const chunkBytes = await wav.arrayBuffer();
      const chunkSha256 = await digestHex(chunkBytes, cryptoProvider);
      const inference = await inferDH52AudioFile(imported.model, wav, {
        cryptoProvider,
        audioContextFactory: options.inferenceAudioContextFactory ?? options.audioContextFactory,
        maxFileBytes: MAX_CHUNK_BYTES,
        maxDurationMs: 20_000,
        abstainThreshold: options.abstainThreshold ?? 0.55
      });
      if (inference.sourceAudioSha256.toLowerCase() !== chunkSha256.toLowerCase()) {
        fail("DH67_CHUNK_HASH_MISMATCH");
      }
      const candidates = createDH63PhoneSegmentCandidates(inference, options.candidateOptions ?? {});
      chunkResults.push({
        chunkIndex: chunk.index,
        sourceAudioSha256: chunkSha256,
        durationMs: inference.durationMs,
        segments: candidates.segments,
        summary: candidates.summary
      });
      chunkDiagnostics.push({
        chunkIndex: chunk.index,
        startMs: chunk.startMs,
        endMs: chunk.endMs,
        durationMs: inference.durationMs,
        sourceAudioSha256: chunkSha256,
        frameCount: inference.frameCount,
        unresolvedFrames: inference.unresolvedFrames,
        candidateSegmentCount: candidates.summary.candidateSegmentCount,
        modelVersion: inference.modelVersion,
        modelWeightsSource: inference.modelWeightsSource,
        trainedWeightsVerified: inference.trainedWeightsVerified
      });
      progress({
        completedChunks: chunk.index + 1,
        totalChunks: chunkPlan.chunkCount,
        chunkIndex: chunk.index,
        chunkDurationMs: inference.durationMs,
        candidateSegments: candidates.summary.candidateSegmentCount,
        unresolvedFrames: candidates.summary.unresolvedFrames
      });
      checkAbort(options.signal);
    }

    const merged = mergeDH66ChunkCandidates({
      chunkPlan,
      chunkResults,
      sourceAudioSha256,
      durationMs
    });
    return {
      schema: "aivault.dh67.local-full-song-candidates.v1",
      engine: "AIVAULT_DH67_LOCAL_CPU_FULL_SONG_RUNNER",
      sourceAudioSha256,
      durationMs,
      sampleRate: decoded.sampleRate,
      chunkPlan,
      chunkResults: chunkResults.map(({ chunkIndex, durationMs: chunkDurationMs, sourceAudioSha256: chunkHash, summary }) => ({
        chunkIndex,
        durationMs: chunkDurationMs,
        sourceAudioSha256: chunkHash,
        summary
      })),
      chunkDiagnostics,
      segments: merged.segments,
      summary: {
        ...merged.summary,
        chunkCount: chunkPlan.chunkCount,
        resolvedCandidateCount: merged.segments.filter(item => item.candidatePhone !== null).length,
        unknownCandidateCount: merged.segments.filter(item => item.candidatePhone === null).length
      },
      model: {
        version: String(imported.model.version ?? "unversioned"),
        checkpointSha256: imported.sha256,
        checksumVerified: imported.integrity.checksumVerified,
        signatureVerified: imported.integrity.signatureVerified,
        trainedWeightsVerified: imported.integrity.weightsVerified,
        persisted: imported.integrity.persisted
      },
      rightsEvidence,
      sampleRateCompatibility: "NOT_VERIFIED_MODEL_TRAINING_RATE_NOT_RECORDED",
      uploaded: false,
      persisted: false,
      automaticAlignment: false,
      humanReviewRequired: true,
      approvalStatus: "CANDIDATE_ONLY",
      warnings: [
        "The imported DH-48 checksum is verified; the model weights are not cryptographically signed or independently validated.",
        "Rights and consent are caller declarations tied to an evidence reference; they are not independently verified by this local runner.",
        "The DH-47 model schema does not record its training sample rate; inference sample-rate compatibility is NOT VERIFIED.",
        "DH-67 runs the caller-supplied DH-46/47 model locally; it does not create or train model weights.",
        "DH-63 output is frame-classification-derived candidate segmentation, not transcript decoding or forced alignment.",
        "Chunk overlap conflicts and low-confidence/unknown candidates remain for human review.",
        "The 10-minute ceiling is also constrained by the decoded PCM memory budget.",
        "Singing quality, accompaniment robustness, vibrato, melisma, real human alignment and iPhone Safari remain REQUIRES TEST."
      ]
    };
  } finally {
    if (context && typeof context.close === "function" && context.state !== "closed") {
      await context.close();
    }
  }
}
