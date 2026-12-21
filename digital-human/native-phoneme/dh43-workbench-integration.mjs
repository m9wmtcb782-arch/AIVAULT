import { extractAcousticFrames, analyzeAnnotatedTimeline } from "./dh41-acoustic-boundary-analysis.mjs";
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";

const MAX_DURATION_MS = 20_000;
const MAX_CHANNELS = 8;

/** Convert an AudioBuffer-like object to mono PCM without uploading or mutating it. */
export function mixAudioBufferToMono(buffer) {
  if (!buffer || !Number.isInteger(buffer.numberOfChannels) || !Number.isInteger(buffer.length) ||
      !Number.isInteger(buffer.sampleRate) || typeof buffer.getChannelData !== "function") {
    throw new TypeError("AUDIO_BUFFER_REQUIRED");
  }
  if (buffer.numberOfChannels < 1 || buffer.numberOfChannels > MAX_CHANNELS) {
    throw new RangeError("CHANNEL_COUNT_UNSUPPORTED");
  }
  if (buffer.length < 1) throw new RangeError("AUDIO_BUFFER_EMPTY");
  const mono = new Float32Array(buffer.length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    if (!samples || samples.length !== buffer.length) throw new TypeError("AUDIO_CHANNEL_LENGTH_MISMATCH");
    for (let i = 0; i < samples.length; i++) {
      const value = Number.isFinite(samples[i]) ? samples[i] : 0;
      mono[i] += value / buffer.numberOfChannels;
    }
  }
  return mono;
}

/**
 * Run DH-41 timing review and DH-42 spectral analysis on a decoded browser AudioBuffer.
 * The 20-second guard prevents accidental long-running synchronous CPU work on mobile.
 */
export function analyzeWorkbenchAudio(buffer, segments = [], options = {}) {
  const requestedMaxDurationMs = options.maxDurationMs ?? MAX_DURATION_MS;
  const durationMs = buffer?.length / buffer?.sampleRate * 1000;
  if (!Number.isFinite(durationMs) || durationMs <= 0) throw new TypeError("AUDIO_BUFFER_REQUIRED");
  if (!Number.isFinite(requestedMaxDurationMs) || requestedMaxDurationMs <= 0) throw new RangeError("MAX_DURATION_INVALID");
  if (requestedMaxDurationMs > MAX_DURATION_MS) throw new RangeError("MAX_DURATION_LIMIT_EXCEEDED");
  const maxDurationMs = Math.min(requestedMaxDurationMs, MAX_DURATION_MS);
  if (durationMs > maxDurationMs) throw new RangeError("AUDIO_DURATION_LIMIT_EXCEEDED");
  if (!Array.isArray(segments)) throw new TypeError("SEGMENTS_ARRAY_REQUIRED");

  const mono = mixAudioBufferToMono(buffer);
  const sampleRate = buffer.sampleRate;
  const timing = extractAcousticFrames(mono, { sampleRate, frameMs: 20, hopMs: 10 });
  let nfft = 2048;
  while (nfft < Math.round(sampleRate * 25 / 1000)) nfft *= 2;
  const spectrum = analyzeSpectrum(mono, {
    sampleRate,
    frameMs: 25,
    hopMs: 20,
    nfft,
    melBins: 40,
    minF0Hz: options.minF0Hz ?? 65,
    maxF0Hz: options.maxF0Hz ?? 800
  });
  if (options.sourceAudioSha256 != null) {
    if (typeof options.sourceAudioSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(options.sourceAudioSha256)) {
      throw new TypeError("SOURCE_AUDIO_SHA256_INVALID");
    }
    spectrum.sourceAudioSha256 = options.sourceAudioSha256.toLowerCase();
  }
  const timeline = analyzeAnnotatedTimeline(timing, segments, {
    searchWindowMs: options.searchWindowMs ?? 120
  });
  const voiced = spectrum.frames.filter(frame => frame.voiced);
  const meanF0Hz = voiced.length
    ? Number((voiced.reduce((sum, frame) => sum + frame.f0Hz, 0) / voiced.length).toFixed(2))
    : null;
  return {
    schemaVersion: "1.0.0",
    method: "DH41_DH42_WORKBENCH_PIPELINE",
    durationMs: Number(durationMs.toFixed(3)),
    sampleRate,
    channels: buffer.numberOfChannels,
    monoSamples: mono.length,
    timing,
    spectrum,
    timeline,
    summary: {
      timingFrames: timing.frames.length,
      spectrumFrames: spectrum.frames.length,
      voicedFrames: voiced.length,
      voicedRatio: spectrum.frames.length ? Number((voiced.length / spectrum.frames.length).toFixed(4)) : 0,
      meanF0Hz,
      melBins: spectrum.melBins,
      annotationCount: segments.length,
      overlapCount: timeline.overlaps.length
    },
    modelInference: false,
    uploaded: false,
    warnings: [
      "Mono mixdown averages channels; it does not separate speakers or instruments.",
      "F0 is an autocorrelation estimate and may track accompaniment or produce octave errors.",
      "RMS boundary suggestions are heuristic and never auto-accepted.",
      "Mel vectors are signal descriptors, not recognized phonemes or trained embeddings."
    ]
  };
}
