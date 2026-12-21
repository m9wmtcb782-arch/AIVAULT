/**
 * DH-67 — Local full-recording inference orchestrator.
 *
 * Decodes one local audio file, computes its source SHA-256, slices bounded
 * overlapping PCM chunks, runs the existing DH-47 CPU GRU, converts each
 * chunk to DH-63 review-only candidates, and merges them with DH-66.
 *
 * No network, upload, persistence, GPU, or automatic alignment.
 */
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { inferDH47Sequence } from "./dh47-cpu-gru-trainer.mjs";
import { DH46_MODEL_SCHEMA } from "./dh46-bidirectional-gru-runtime.mjs";
import { createDH63PhoneSegmentCandidates } from "./dh63-frame-to-phone-candidates.mjs";
import { planDH66Chunks, mergeDH66ChunkCandidates } from "./dh66-chunked-candidate-inference.mjs";

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_DURATION_MS = 600_000;
const MAX_PCM_SAMPLES = 12_000_000;
const MAX_TOTAL_FRAMES = 60_000;
const MAX_TOTAL_INFERENCE_MACS = 500_000_000;
const MEL_BINS = 40;
const FRAME_MS = 25;
const HOP_MS = 10;
const SHA256 = /^[a-f0-9]{64}$/i;
const finite = Number.isFinite;

function resolveCrypto(options) {
  const provider = options.cryptoProvider ?? globalThis.crypto;
  if (!provider?.subtle?.digest) throw new Error("DH67_WEBCRYPTO_SHA256_UNAVAILABLE");
  return provider;
}
function resolveAudioContext(options) {
  if (typeof options.audioContextFactory === "function") return options.audioContextFactory();
  const AudioContextCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioContextCtor) throw new Error("DH67_WEB_AUDIO_API_UNAVAILABLE");
  return new AudioContextCtor();
}
async function digestHex(bytes, cryptoProvider) {
  const digest = await cryptoProvider.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}
function nextPowerOfTwo(value) {
  let result = 256;
  while (result < value) result *= 2;
  return result;
}
function canonicalPcmBytes(pcm) {
  const bytes = new Uint8Array(pcm.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < pcm.length; i++) view.setFloat32(i * 4, pcm[i], true);
  return bytes;
}
function downmixToMono(audioBuffer, maxPcmSamples) {
  const channels = audioBuffer.numberOfChannels;
  if (!Number.isInteger(channels) || channels < 1 || channels > 2) {
    throw new Error("DH67_CHANNEL_COUNT_UNSUPPORTED");
  }
  if (!Number.isInteger(audioBuffer.length) || audioBuffer.length < 1) {
    throw new Error("DH67_DECODED_AUDIO_EMPTY");
  }
  if (audioBuffer.length > maxPcmSamples) {
    throw new RangeError("DH67_PCM_SAMPLE_LIMIT_EXCEEDED");
  }
  const mono = new Float32Array(audioBuffer.length);
  for (let channel = 0; channel < channels; channel++) {
    const source = audioBuffer.getChannelData(channel);
    if (!source || source.length !== mono.length) throw new Error("DH67_DECODED_CHANNEL_INVALID");
    const gain = 1 / channels;
    for (let i = 0; i < source.length; i++) {
      const value = source[i];
      if (!finite(value) || value < -1 || value > 1) throw new Error("DH67_DECODED_PCM_OUT_OF_RANGE");
      mono[i] += value * gain;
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
  if (features.length !== 46 || features.some(value => !finite(value))) {
    throw new Error("DH67_FEATURE_VECTOR_INVALID");
  }
  return features;
}
function validateOptions(options) {
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const maxDurationMs = options.maxDurationMs ?? MAX_DURATION_MS;
  const maxPcmSamples = options.maxPcmSamples ?? MAX_PCM_SAMPLES;
  const maxTotalFrames = options.maxTotalFrames ?? MAX_TOTAL_FRAMES;
  const maxTotalInferenceMacs = options.maxTotalInferenceMacs ?? MAX_TOTAL_INFERENCE_MACS;
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1024 || maxFileBytes > 128 * 1024 * 1024) {
    throw new RangeError("DH67_MAX_FILE_BYTES_INVALID");
  }
  if (!finite(maxDurationMs) || maxDurationMs < 100 || maxDurationMs > MAX_DURATION_MS) {
    throw new RangeError("DH67_MAX_DURATION_INVALID");
  }
  if (!Number.isSafeInteger(maxPcmSamples) || maxPcmSamples < 16_000 || maxPcmSamples > MAX_PCM_SAMPLES) {
    throw new RangeError("DH67_MAX_PCM_SAMPLES_INVALID");
  }
  if (!Number.isSafeInteger(maxTotalFrames) || maxTotalFrames < 1 || maxTotalFrames > MAX_TOTAL_FRAMES) {
    throw new RangeError("DH67_MAX_TOTAL_FRAMES_INVALID");
  }
  if (!Number.isSafeInteger(maxTotalInferenceMacs) || maxTotalInferenceMacs < 1_000_000 ||
      maxTotalInferenceMacs > MAX_TOTAL_INFERENCE_MACS) {
    throw new RangeError("DH67_MAX_INFERENCE_MACS_INVALID");
  }
  return { maxFileBytes, maxDurationMs, maxPcmSamples, maxTotalFrames, maxTotalInferenceMacs };
}
function estimateMacs(model, frameCount) {
  const input = model.inputSize;
  const hidden = model.hiddenSize;
  const labels = model.labels.length;
  const perFrame = 2 * 3 * hidden * (input + hidden) + labels * 2 * hidden;
  return perFrame * frameCount;
}
function reportProgress(callback, event) {
  if (typeof callback === "function") callback(Object.freeze({ ...event }));
}
function assertNotAborted(signal) {
  if (signal?.aborted) {
    const error = new Error("DH67_ABORTED");
    error.name = "AbortError";
    throw error;
  }
}

/**
 * Run a caller-supplied DH-47/DH-46 trained model over a local recording.
 *
 * The file must be a File/Blob with arrayBuffer() and a finite byte size.
 * The returned segment list is DH-66 merged DH-63 candidate output only.
 */
export async function inferDH67ChunkedAudioFile(model, file, options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("DH67_OPTIONS_INVALID");
  }
  if (!model || model.schema !== DH46_MODEL_SCHEMA || model.inputSize !== 46 ||
      !Number.isInteger(model.hiddenSize) || !Array.isArray(model.labels)) {
    throw new TypeError("DH67_DH47_COMPATIBLE_MODEL_REQUIRED");
  }
  if (!file || typeof file.arrayBuffer !== "function" ||
      !Number.isSafeInteger(file.size) || file.size <= 0) {
    throw new TypeError("DH67_AUDIO_BLOB_REQUIRED");
  }
  const limits = validateOptions(options);
  if (file.size > limits.maxFileBytes) throw new RangeError("DH67_FILE_SIZE_LIMIT_EXCEEDED");
  const cryptoProvider = resolveCrypto(options);
  assertNotAborted(options.signal);

  const sourceBytes = await file.arrayBuffer();
  if (!(sourceBytes instanceof ArrayBuffer) || sourceBytes.byteLength !== file.size) {
    throw new Error("DH67_SOURCE_FILE_READ_FAILED");
  }
  const sourceAudioSha256 = await digestHex(sourceBytes, cryptoProvider);
  const context = resolveAudioContext(options);
  try {
    const decoded = await context.decodeAudioData(sourceBytes.slice(0));
    if (!decoded || !Number.isInteger(decoded.sampleRate) ||
        decoded.sampleRate < 8_000 || decoded.sampleRate > 192_000) {
      throw new Error("DH67_DECODED_SAMPLE_RATE_INVALID");
    }
    if (!finite(decoded.duration) || decoded.duration <= 0 ||
        decoded.duration * 1000 > limits.maxDurationMs ||
        Math.abs(decoded.duration - decoded.length / decoded.sampleRate) > 0.05) {
      throw new RangeError("DH67_DECODED_DURATION_INVALID_OR_LIMIT_EXCEEDED");
    }
    if (!Number.isInteger(decoded.length) || decoded.length > limits.maxPcmSamples) {
      throw new RangeError("DH67_PCM_SAMPLE_LIMIT_EXCEEDED");
    }
    const pcm = downmixToMono(decoded, limits.maxPcmSamples);
    const durationMs = Number((pcm.length / decoded.sampleRate * 1000).toFixed(3));
    const chunkPlan = planDH66Chunks({
      durationMs,
      chunkDurationMs: options.chunkDurationMs ?? 20_000,
      overlapMs: options.overlapMs ?? 400,
      maxChunks: options.maxChunks ?? 32
    });

    const plannedPcmMs = chunkPlan.chunks.reduce((sum, chunk) => sum + chunk.durationMs, 0);
    const estimatedFrames = Math.ceil(plannedPcmMs / HOP_MS);
    if (estimatedFrames > limits.maxTotalFrames) {
      throw new RangeError("DH67_TOTAL_FRAME_LIMIT_EXCEEDED");
    }
    const estimatedMacs = estimateMacs(model, estimatedFrames);
    if (!finite(estimatedMacs) || estimatedMacs > limits.maxTotalInferenceMacs) {
      throw new RangeError("DH67_INFERENCE_COMPUTE_BUDGET_EXCEEDED");
    }

    const chunkResults = [];
    let totalFrameCount = 0;
    for (const chunk of chunkPlan.chunks) {
      assertNotAborted(options.signal);
      const startSample = Math.max(0, Math.round(chunk.startMs * decoded.sampleRate / 1000));
      const endSample = Math.min(pcm.length, Math.round(chunk.endMs * decoded.sampleRate / 1000));
      if (endSample <= startSample) throw new RangeError("DH67_CHUNK_SAMPLE_RANGE_INVALID:" + chunk.index);
      const chunkPcm = pcm.slice(startSample, endSample);
      const chunkDurationMs = Number((chunkPcm.length / decoded.sampleRate * 1000).toFixed(3));
      const chunkBytes = canonicalPcmBytes(chunkPcm);
      const chunkSourceAudioSha256 = await digestHex(chunkBytes, cryptoProvider);

      const spectrum = analyzeSpectrum(chunkPcm, {
        sampleRate: decoded.sampleRate,
        frameMs: FRAME_MS,
        hopMs: HOP_MS,
        melBins: MEL_BINS,
        nfft: nextPowerOfTwo(Math.round(decoded.sampleRate * FRAME_MS / 1000)),
        minF0Hz: 65,
        maxF0Hz: Math.min(800, decoded.sampleRate / 2 - 1)
      });
      if (!spectrum.frames.length) throw new Error("DH67_NO_COMPLETE_ACOUSTIC_FRAMES:" + chunk.index);
      totalFrameCount += spectrum.frames.length;
      if (totalFrameCount > limits.maxTotalFrames) {
        throw new RangeError("DH67_TOTAL_FRAME_LIMIT_EXCEEDED");
      }
      const featureFrames = spectrum.frames.map(frame => featureVector(frame, decoded.sampleRate));
      const inference = inferDH47Sequence(model, featureFrames, {
        abstainThreshold: options.abstainThreshold ?? 0.55,
        timestampsMs: spectrum.frames.map(frame => frame.centerMs)
      });
      const unresolvedFrames = inference.frames.filter(frame => frame.status === "unresolved").length;
      const dh52Shape = {
        schema: "aivault.dh52.audio-file-inference.v1",
        sourceAudioSha256: chunkSourceAudioSha256,
        durationMs: spectrum.durationMs,
        frameCount: inference.frameCount,
        unresolvedFrames,
        frames: inference.frames
      };
      const candidates = createDH63PhoneSegmentCandidates(dh52Shape, {
        minConfidence: options.minConfidence ?? 0.65,
        minSegmentFrames: options.minSegmentFrames ?? 2,
        maxFrameGapMs: options.maxFrameGapMs ?? 25
      });
      chunkResults.push({
        chunkIndex: chunk.index,
        sourceAudioSha256: chunkSourceAudioSha256,
        durationMs: chunkDurationMs,
        segments: candidates.segments
      });
      reportProgress(options.onProgress, {
        stage: "chunk-inference",
        completedChunks: chunk.index + 1,
        totalChunks: chunkPlan.chunkCount,
        completedFrames: totalFrameCount
      });
    }

    assertNotAborted(options.signal);
    const merged = mergeDH66ChunkCandidates({
      chunkPlan,
      chunkResults,
      sourceAudioSha256,
      durationMs,
      mergeGapMs: options.mergeGapMs ?? 80
    });
    return {
      schema: "aivault.dh67.chunked-audio-candidates.v1",
      engine: "AIVAULT_DH67_LOCAL_CPU_CHUNKED_INFERENCE",
      sourceAudioSha256,
      durationMs,
      sampleRate: decoded.sampleRate,
      channelCount: decoded.numberOfChannels,
      pcmSampleCount: pcm.length,
      totalFrameCount,
      estimatedInferenceMacs: estimatedMacs,
      chunkPlan,
      segments: merged.segments,
      summary: {
        ...merged.summary,
        totalFrameCount,
        estimatedInferenceMacs: estimatedMacs,
        chunkCount: chunkPlan.chunkCount
      },
      modelVersion: String(model.version ?? "unversioned"),
      modelWeightsVerified: model.trainedWeightsVerified === true,
      modelInferencePerformed: true,
      automaticAlignment: false,
      autoAligned: false,
      transcriptGenerated: false,
      humanReviewRequired: true,
      approvalStatus: "CANDIDATE_ONLY",
      uploaded: false,
      persisted: false,
      warnings: [
        "DH-67 decodes the selected local file once and runs sequential CPU inference on overlapping PCM chunks.",
        "Chunk SHA-256 values cover the decoded Float32 mono PCM bytes; the full-source SHA-256 covers the original selected file bytes.",
        "DH-63 segment boundaries are estimated from frame centers; DH-66 resolves chunk seams deterministically but does not validate phonetic correctness.",
        "All outputs remain candidatePhone/candidateTone and require human review; they are not DH-55 aligned phone segments.",
        "Bidirectional GRU inference uses future frames within each chunk and is not zero-latency streaming.",
        "Singing, accompaniment, vibrato, melisma, Mandarin tone accuracy, chunk seam quality, and iPhone Safari remain REQUIRES TEST."
      ]
    };
  } finally {
    if (typeof context.close === "function" && context.state !== "closed") await context.close();
  }
}
