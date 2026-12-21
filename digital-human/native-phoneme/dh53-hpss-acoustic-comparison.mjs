/**
 * DH-53 — compare DH-42 acoustic evidence on original, HPSS harmonic and
 * percussive components. This is a diagnostic probe, not vocal isolation.
 */
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { separateDH51Hpss } from "./dh51-native-hpss.mjs";

export const DH53_SCHEMA = "aivault.dh53.hpss-acoustic-comparison.v1";
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
const fail = code => { const error = new TypeError(code); error.code = code; throw error; };

function summarize(frames) {
  const voiced = frames.filter(frame => frame.voiced && Number.isFinite(frame.f0Hz) && frame.f0Hz > 0);
  const confidence = voiced.map(frame => frame.f0Confidence).filter(Number.isFinite).sort((a,b)=>a-b);
  const pitches = voiced.map(frame => frame.f0Hz).sort((a,b)=>a-b);
  const median = values => values.length ? (values.length % 2 ? values[(values.length-1)/2] : (values[values.length/2-1]+values[values.length/2])/2) : null;
  return Object.freeze({
    frameCount: frames.length,
    voicedFrameCount: voiced.length,
    voicedFrameRatio: frames.length ? Number((voiced.length / frames.length).toFixed(6)) : 0,
    medianF0Hz: median(pitches) === null ? null : Number(median(pitches).toFixed(2)),
    medianF0Confidence: median(confidence) === null ? null : Number(median(confidence).toFixed(4))
  });
}

function pairedPitchDifference(left, right) {
  const count = Math.min(left.length, right.length), differences = [];
  for (let i=0;i<count;i++) {
    const a=left[i], b=right[i];
    if (a.voiced && b.voiced && Number.isFinite(a.f0Hz) && Number.isFinite(b.f0Hz)) differences.push(Math.abs(a.f0Hz-b.f0Hz));
  }
  differences.sort((a,b)=>a-b);
  if (!differences.length) return null;
  const mid=differences.length>>1;
  return Number((differences.length%2?differences[mid]:(differences[mid-1]+differences[mid])/2).toFixed(2));
}

/**
 * pcm: mono Float32Array/Float64Array decoded locally by the caller.
 * sourceAudioSha256: independently computed hash of the exact original PCM source.
 */
export function compareDH53HpssAcoustics(pcm, {
  sampleRate, sourceAudioSha256, hpss = {}, acoustic = {}
} = {}) {
  if (!(pcm instanceof Float32Array || pcm instanceof Float64Array)) fail("DH53_MONO_FLOAT_PCM_REQUIRED");
  if (!validHash(sourceAudioSha256)) fail("DH53_SOURCE_AUDIO_HASH_REQUIRED");
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) fail("DH53_SAMPLE_RATE_INVALID");

  const separation = separateDH51Hpss(pcm, {
    ...hpss, sampleRate, sourceAudioSha256
  });
  const featureOptions = { ...acoustic, sampleRate };
  const original = analyzeSpectrum(pcm, featureOptions);
  const harmonic = analyzeSpectrum(separation.harmonic, featureOptions);
  const percussive = analyzeSpectrum(separation.percussive, featureOptions);

  if (original.frames.length !== harmonic.frames.length || original.frames.length !== percussive.frames.length) {
    fail("DH53_FEATURE_FRAME_ALIGNMENT_FAILED");
  }
  const summaries = Object.freeze({
    original: summarize(original.frames),
    harmonic: summarize(harmonic.frames),
    percussive: summarize(percussive.frames)
  });
  return Object.freeze({
    schema: DH53_SCHEMA,
    mode: "LOCAL_CPU_HARMONIC_PERCUSSIVE_ACOUSTIC_COMPARISON",
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    sampleRate,
    durationMs: original.durationMs,
    hpss: Object.freeze({
      schema: separation.schema,
      nfft: separation.nfft,
      hopSize: separation.hopSize,
      diagnostics: separation.diagnostics
    }),
    featureConfig: Object.freeze({
      frameMs: original.frameMs, hopMs: original.hopMs,
      frameSize: original.frameSize, hopSize: original.hopSize,
      nfft: original.nfft, melBins: original.melBins
    }),
    summaries,
    comparisons: Object.freeze({
      originalToHarmonicMedianF0DeltaHz: pairedPitchDifference(original.frames, harmonic.frames),
      originalToPercussiveMedianF0DeltaHz: pairedPitchDifference(original.frames, percussive.frames),
      interpretation: "DESCRIPTIVE_SIGNAL_DIAGNOSTICS_ONLY"
    }),
    frames: Object.freeze({
      original: original.frames,
      harmonic: harmonic.frames,
      percussive: percussive.frames
    }),
    status: "ANALYSIS_COMPLETE_NOT_VOCAL_SEPARATION",
    limitations: Object.freeze([
      "HPSS separates spectrogram time/frequency structures, not human voices from instruments.",
      "The harmonic component may contain sustained instruments and singing.",
      "The percussive component may contain consonants, drums and transients.",
      "F0 changes are diagnostic observations, not evidence that a component is cleaner vocal audio.",
      "No source separation model, ASR, singing classifier, speaker isolation or lyric recognition is included.",
      "Synthetic fixtures do not establish real-song quality or iPhone performance."
    ])
  });
}
