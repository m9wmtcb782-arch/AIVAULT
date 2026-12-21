/**
 * DH-67 — bounded local long-audio chunk inference.
 *
 * Decodes one local file in the browser, creates bounded mono WAV chunks,
 * invokes DH-52 sequentially, segments each result with DH-63, and merges
 * review-only candidates with DH-66. No upload or persistence.
 */
import { inferDH52AudioFile } from "./dh52-audio-file-inference.mjs";
import { createDH63PhoneSegmentCandidates } from "./dh63-frame-to-phone-candidates.mjs";
import { planDH66Chunks, mergeDH66ChunkCandidates } from "./dh66-chunked-candidate-inference.mjs";

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_DURATION_MS = 600_000;
const MAX_DECODED_SAMPLE_VALUES = 30_000_000;
const MAX_SAMPLE_RATE = 96_000;
const finite = Number.isFinite;
const round3 = value => Math.round(value * 1000) / 1000;

function fail(code, message = "") {
  const error = new Error(message ? code + ":" + message : code);
  error.code = code;
  throw error;
}

function validateOptions(options) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    fail("DH67_OPTIONS_INVALID");
  }
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const maxDurationMs = options.maxDurationMs ?? MAX_DURATION_MS;
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1024 ||
      maxFileBytes > 128 * 1024 * 1024) fail("DH67_MAX_FILE_BYTES_INVALID");
  if (!finite(maxDurationMs) || maxDurationMs < 100 || maxDurationMs > MAX_DURATION_MS) {
    fail("DH67_MAX_DURATION_INVALID");
  }
  if (options.onProgress !== undefined && typeof options.onProgress !== "function") {
    fail("DH67_PROGRESS_CALLBACK_INVALID");
  }
  if (options.signal !== undefined &&
      (!options.signal || typeof options.signal.aborted !== "boolean")) {
    fail("DH67_ABORT_SIGNAL_INVALID");
  }
  if (options.dh52Options !== undefined &&
      (!options.dh52Options || typeof options.dh52Options !== "object" ||
       Array.isArray(options.dh52Options))) fail("DH67_DH52_OPTIONS_INVALID");
  if (options.dh63Options !== undefined &&
      (!options.dh63Options || typeof options.dh63Options !== "object" ||
       Array.isArray(options.dh63Options))) fail("DH67_DH63_OPTIONS_INVALID");
  if (options.inferChunk !== undefined && typeof options.inferChunk !== "function") {
    fail("DH67_INFERENCE_ADAPTER_INVALID");
  }
  return { maxFileBytes, maxDurationMs };
}

function resolveCrypto(options) {
  const provider = options.cryptoProvider ?? globalThis.crypto;
  if (!provider?.subtle?.digest) fail("DH67_WEBCRYPTO_SHA256_UNAVAILABLE");
  return provider;
}

function resolveAudioContext(options) {
  if (typeof options.audioContextFactory === "function") return options.audioContextFactory();
  const AudioContextCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioContextCtor) fail("DH67_WEB_AUDIO_API_UNAVAILABLE");
  return new AudioContextCtor();
}

async function hashBytes(bytes, cryptoProvider) {
  const digest = await cryptoProvider.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}

function checkAborted(signal) {
  if (signal?.aborted) fail("DH67_ABORTED");
}

function report(onProgress, detail) {
  if (onProgress) onProgress(Object.freeze({ ...detail }));
}

function writeAscii(view, offset, value) {
  for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
}

function encodeMonoWav(audioBuffer, startSample, endSample) {
  const sampleRate = audioBuffer.sampleRate;
  const channelCount = audioBuffer.numberOfChannels;
  const sampleCount = endSample - startSample;
  if (!Number.isInteger(sampleCount) || sampleCount < 1) fail("DH67_CHUNK_SAMPLE_RANGE_INVALID");
  const dataBytes = sampleCount * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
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
  view.setUint32(40, dataBytes, true);

  const channels = Array.from({ length: channelCount }, (_, index) => audioBuffer.getChannelData(index));
  for (let i = 0; i < sampleCount; i++) {
    let sample = 0;
    const sourceIndex = startSample + i;
    for (const channel of channels) sample += channel[sourceIndex];
    sample /= channelCount;
    if (!finite(sample) || sample < -1.00001 || sample > 1.00001) {
      fail("DH67_DECODED_PCM_SAMPLE_INVALID", String(sourceIndex));
    }
    sample = Math.max(-1, Math.min(1, sample));
    const pcm16 = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    view.setInt16(44 + i * 2, pcm16, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/**
 * Run local CPU phone/tone inference on an audio file up to ten minutes.
 *
 * model is the caller-loaded AIVAULT DH-46/DH-47 model.
 * inferChunk is an injectable test seam; production defaults to DH-52.
 * Chunks are processed sequentially to bound transient memory.
 */
export async function inferDH67LongAudioFile(model, file, options = {}) {
  const limits = validateOptions(options);
  checkAborted(options.signal);
  if (!model) fail("DH67_TRAINED_MODEL_REQUIRED");
  if (!file || typeof file.arrayBuffer !== "function" ||
      !Number.isSafeInteger(file.size) || file.size <= 0) {
    fail("DH67_AUDIO_FILE_REQUIRED");
  }
  if (file.size > limits.maxFileBytes) fail("DH67_FILE_SIZE_LIMIT_EXCEEDED");

  const cryptoProvider = resolveCrypto(options);
  let sourceBytes = await file.arrayBuffer();
  if (!(sourceBytes instanceof ArrayBuffer) || sourceBytes.byteLength !== file.size) {
    fail("DH67_SOURCE_FILE_READ_FAILED");
  }
  const sourceAudioSha256 = await hashBytes(sourceBytes, cryptoProvider);
  checkAborted(options.signal);
  report(options.onProgress, { phase: "decode", status: "started", percent: 0 });

  const context = resolveAudioContext(options);
  let audioBuffer;
  try {
    audioBuffer = await context.decodeAudioData(sourceBytes.slice(0));
  } finally {
    if (typeof context.close === "function" && context.state !== "closed") {
      await context.close();
    }
  }
  sourceBytes = null;

  if (!audioBuffer || !Number.isInteger(audioBuffer.numberOfChannels) ||
      audioBuffer.numberOfChannels < 1 || audioBuffer.numberOfChannels > 2 ||
      !Number.isInteger(audioBuffer.length) || audioBuffer.length < 1 ||
      !Number.isInteger(audioBuffer.sampleRate) || audioBuffer.sampleRate < 8000 ||
      audioBuffer.sampleRate > MAX_SAMPLE_RATE ||
      typeof audioBuffer.getChannelData !== "function") {
    fail("DH67_DECODED_AUDIO_FORMAT_UNSUPPORTED");
  }
  if (audioBuffer.length * audioBuffer.numberOfChannels > MAX_DECODED_SAMPLE_VALUES) {
    fail("DH67_DECODED_MEMORY_BUDGET_EXCEEDED");
  }
  const decodedDurationMs = audioBuffer.length / audioBuffer.sampleRate * 1000;
  if (!finite(audioBuffer.duration) || audioBuffer.duration <= 0 ||
      Math.abs(audioBuffer.duration * 1000 - decodedDurationMs) > 50 ||
      decodedDurationMs > limits.maxDurationMs || decodedDurationMs > MAX_DURATION_MS) {
    fail("DH67_DECODED_DURATION_INVALID_OR_LIMIT_EXCEEDED");
  }
  const durationMs = round3(decodedDurationMs);
  const chunkPlan = planDH66Chunks({
    durationMs,
    chunkDurationMs: options.chunkDurationMs ?? 20_000,
    overlapMs: options.overlapMs ?? 400,
    maxChunks: options.maxChunks ?? 32
  });
  report(options.onProgress, {
    phase: "decode", status: "completed", percent: 0.05,
    durationMs, sampleRate: audioBuffer.sampleRate, chunkCount: chunkPlan.chunkCount
  });

  const inferenceOptions = {
    ...(options.dh52Options ?? {}),
    cryptoProvider: options.dh52Options?.cryptoProvider ?? cryptoProvider
  };
  if (typeof options.audioContextFactory === "function" &&
      typeof inferenceOptions.audioContextFactory !== "function") {
    inferenceOptions.audioContextFactory = options.audioContextFactory;
  }
  const inferChunk = options.inferChunk ?? inferDH52AudioFile;
  const chunkResults = [];
  const chunkReports = [];
  const unresolvedCandidates = [];
  let totalFrameCount = 0;
  let totalUnresolvedFrames = 0;

  for (const chunk of chunkPlan.chunks) {
    checkAborted(options.signal);
    report(options.onProgress, {
      phase: "inference", status: "started", chunkIndex: chunk.index,
      chunkCount: chunkPlan.chunkCount,
      percent: 0.05 + 0.9 * chunk.index / chunkPlan.chunkCount
    });

    const startSample = Math.max(0, Math.min(audioBuffer.length - 1,
      Math.round(chunk.startMs * audioBuffer.sampleRate / 1000)));
    const endSample = Math.max(startSample + 1, Math.min(audioBuffer.length,
      Math.round(chunk.endMs * audioBuffer.sampleRate / 1000)));
    const wavChunk = encodeMonoWav(audioBuffer, startSample, endSample);
    const inference = await inferChunk(model, wavChunk, inferenceOptions);
    checkAborted(options.signal);
    if (!inference || inference.schema !== "aivault.dh52.audio-file-inference.v1" ||
        !Array.isArray(inference.frames) || !finite(inference.durationMs) ||
        !Number.isInteger(inference.frameCount) || inference.frameCount !== inference.frames.length) {
      fail("DH67_DH52_INFERENCE_RESULT_INVALID", String(chunk.index));
    }

    const segmented = createDH63PhoneSegmentCandidates(inference, options.dh63Options ?? {});
    const knownSegments = [];
    let unresolvedSegmentCount = 0;
    for (const segment of segmented.segments) {
      if (typeof segment.candidatePhone === "string" && segment.candidatePhone.length > 0) {
        knownSegments.push(segment);
      } else {
        unresolvedSegmentCount++;
        unresolvedCandidates.push({
          ...segment,
          startMs: round3(chunk.startMs + segment.startMs),
          endMs: round3(Math.min(durationMs, chunk.startMs + segment.endMs)),
          chunkIndex: chunk.index,
          sourceAudioSha256,
          chunkSourceAudioSha256: inference.sourceAudioSha256
        });
      }
    }

    chunkResults.push({
      chunkIndex: chunk.index,
      sourceAudioSha256: inference.sourceAudioSha256,
      durationMs: inference.durationMs,
      segments: knownSegments
    });
    totalFrameCount += inference.frameCount;
    totalUnresolvedFrames += segmented.summary.unresolvedFrames;
    chunkReports.push({
      chunkIndex: chunk.index,
      startMs: chunk.startMs,
      endMs: chunk.endMs,
      durationMs: inference.durationMs,
      chunkSourceAudioSha256: inference.sourceAudioSha256,
      frameCount: inference.frameCount,
      candidateSegmentCount: knownSegments.length,
      unresolvedSegmentCount,
      unresolvedFrameCount: segmented.summary.unresolvedFrames,
      modelVersion: inference.modelVersion ?? null,
      trainedWeightsVerified: inference.trainedWeightsVerified ?? null
    });
    report(options.onProgress, {
      phase: "inference", status: "completed", chunkIndex: chunk.index,
      chunkCount: chunkPlan.chunkCount,
      frameCount: inference.frameCount,
      candidateSegmentCount: knownSegments.length,
      unresolvedSegmentCount,
      percent: 0.05 + 0.9 * (chunk.index + 1) / chunkPlan.chunkCount
    });
  }

  const merged = mergeDH66ChunkCandidates({
    chunkPlan,
    chunkResults,
    sourceAudioSha256,
    durationMs
  });
  report(options.onProgress, { phase: "complete", status: "completed", percent: 1 });

  return {
    schema: "aivault.dh67.long-audio-inference.v1",
    engine: "AIVAULT_DH67_LOCAL_CPU_LONG_AUDIO_PIPELINE",
    sourceAudioSha256,
    durationMs,
    sampleRate: audioBuffer.sampleRate,
    channelCount: audioBuffer.numberOfChannels,
    chunkPlan: merged.chunkPlan,
    chunkReports,
    segments: merged.segments,
    unresolvedCandidates,
    summary: {
      chunkCount: chunkPlan.chunkCount,
      totalFrameCount,
      totalUnresolvedFrames,
      unresolvedCandidateSegments: unresolvedCandidates.length,
      mergedCandidateSegments: merged.segments.length,
      mergedAcrossChunks: merged.summary.mergedSegmentCount,
      boundaryConflictCount: merged.summary.boundaryConflictCount,
      candidateOnly: true,
      reviewRequired: true
    },
    modelInferencePerformed: true,
    automaticAlignment: false,
    transcriptGenerated: false,
    meshDeformed: false,
    uploaded: false,
    persisted: false,
    warnings: [
      "Each chunk is independently decoded by DH-52 after local PCM-to-WAV encoding.",
      "DH-52 produces frame-level phone/tone classifications, not transcript decoding or forced alignment.",
      "Unknown/abstained segments are retained separately; known phone candidates remain review-only.",
      "Chunk overlap conflicts are preserved for human review; no candidate is automatically approved.",
      "The full source hash identifies the original file; per-chunk hashes identify generated WAV chunk bytes.",
      "Audio is decoded into memory before chunk inference; decoded sample values are capped.",
      "Synthetic tests do not establish real Mandarin singing accuracy, long-song quality, or iPhone Safari performance."
    ]
  };
}
