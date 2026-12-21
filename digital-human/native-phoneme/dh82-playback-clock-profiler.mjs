/**
 * DH-82 — Deterministic audio-clock / animation-clock playback profiler.
 * Measures timing only; it does not assess phoneme accuracy or natural lip-sync.
 */
const SHA256 = /^[a-f0-9]{64}$/i;
const SHA1 = /^[a-f0-9]{40}$/i;
const finite = Number.isFinite;

function fail(code, Type = TypeError) {
  const error = new Type(code);
  error.code = code;
  throw error;
}
function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b);
  const index = Math.max(0, Math.min(sorted.length-1, Math.ceil(fraction*sorted.length)-1));
  return sorted[index];
}
function mean(values) {
  return values.length ? values.reduce((sum,value)=>sum+value,0)/values.length : null;
}
function validateConfig(options) {
  const targetFrameRate = options.targetFrameRate ?? 60;
  const maxSamples = options.maxSamples ?? 20_000;
  const maxClockDriftMs = options.maxClockDriftMs ?? 40;
  const expectedFrameIntervalMs = 1000/targetFrameRate;
  const maxFrameIntervalMs = options.maxFrameIntervalMs ?? expectedFrameIntervalMs*1.5;
  if (!finite(targetFrameRate) || targetFrameRate < 1 || targetFrameRate > 240)
    fail("DH82_TARGET_FRAME_RATE_INVALID", RangeError);
  if (!Number.isInteger(maxSamples) || maxSamples < 2 || maxSamples > 100_000)
    fail("DH82_MAX_SAMPLES_INVALID", RangeError);
  if (!finite(maxClockDriftMs) || maxClockDriftMs < 0 || maxClockDriftMs > 10_000)
    fail("DH82_MAX_CLOCK_DRIFT_INVALID", RangeError);
  if (!finite(maxFrameIntervalMs) || maxFrameIntervalMs <= 0 || maxFrameIntervalMs > 10_000)
    fail("DH82_MAX_FRAME_INTERVAL_INVALID", RangeError);
  return { targetFrameRate, maxSamples, maxClockDriftMs, expectedFrameIntervalMs, maxFrameIntervalMs };
}

export function createDH82PlaybackClockProfiler(options = {}) {
  const config = validateConfig(options);
  let samples = [];
  let previous = null;
  let discontinuityCount = 0;
  let totalSamples = 0;
  let estimatedDroppedFrames = 0;
  let truncated = false;

  function record({ audioTimeSeconds, animationTimeSeconds, wallTimeMs } = {}) {
    if (![audioTimeSeconds, animationTimeSeconds, wallTimeMs].every(finite) ||
        audioTimeSeconds < 0 || animationTimeSeconds < 0 || wallTimeMs < 0) {
      fail("DH82_SAMPLE_TIME_INVALID", RangeError);
    }
    if (previous && wallTimeMs <= previous.wallTimeMs)
      fail("DH82_WALL_CLOCK_NOT_MONOTONIC", RangeError);
    if (previous && audioTimeSeconds < previous.audioTimeSeconds)
      fail("DH82_AUDIO_TIME_WENT_BACKWARDS_USE_DISCONTINUITY", RangeError);

    totalSamples += 1;
    const frameIntervalMs = previous ? wallTimeMs - previous.wallTimeMs : null;
    const frameJitterMs = frameIntervalMs === null ? null :
      frameIntervalMs - config.expectedFrameIntervalMs;
    const droppedFrames = frameIntervalMs !== null &&
      frameIntervalMs > config.expectedFrameIntervalMs*1.5
      ? Math.max(0, Math.round(frameIntervalMs/config.expectedFrameIntervalMs)-1)
      : 0;
    const sample = {
      sampleIndex: totalSamples-1,
      wallTimeMs,
      audioTimeSeconds,
      animationTimeSeconds,
      signedClockDriftMs: (audioTimeSeconds-animationTimeSeconds)*1000,
      absoluteClockDriftMs: Math.abs(audioTimeSeconds-animationTimeSeconds)*1000,
      frameIntervalMs,
      frameJitterMs,
      estimatedDroppedFrames: droppedFrames
    };
    if (samples.length < config.maxSamples) samples.push(sample);
    else truncated = true;
    estimatedDroppedFrames += droppedFrames;
    previous = { wallTimeMs, audioTimeSeconds };
    return Object.freeze({ ...sample });
  }

  function markDiscontinuity() {
    previous = null;
    discontinuityCount += 1;
    return discontinuityCount;
  }

  function reset() {
    samples = [];
    previous = null;
    discontinuityCount = 0;
    totalSamples = 0;
    estimatedDroppedFrames = 0;
    truncated = false;
  }

  function summary() {
    const intervals = samples.map(item=>item.frameIntervalMs).filter(value=>value!==null);
    const drift = samples.map(item=>item.absoluteClockDriftMs);
    const signedDrift = samples.map(item=>item.signedClockDriftMs);
    const frameIntervalP95Ms = percentile(intervals,0.95);
    const clockDriftP95AbsMs = percentile(drift,0.95);
    const sampleCount = samples.length;
    let status = "INSUFFICIENT_SAMPLES";
    if (sampleCount >= 2 && intervals.length >= 1) {
      status = truncated ||
        clockDriftP95AbsMs > config.maxClockDriftMs ||
        frameIntervalP95Ms > config.maxFrameIntervalMs
        ? "REQUIRES_REVIEW"
        : "WITHIN_CONFIGURED_THRESHOLDS";
    }
    return {
      sampleCount,
      totalSamples,
      durationWallMs: intervals.length ? samples[samples.length-1].wallTimeMs-samples[0].wallTimeMs : 0,
      meanFps: mean(intervals) ? 1000/mean(intervals) : null,
      meanFrameIntervalMs: mean(intervals),
      frameIntervalP50Ms: percentile(intervals,0.50),
      frameIntervalP95Ms,
      frameIntervalMaxMs: intervals.length ? Math.max(...intervals) : null,
      meanSignedClockDriftMs: mean(signedDrift),
      meanAbsoluteClockDriftMs: mean(drift),
      clockDriftP95AbsMs,
      clockDriftMaxAbsMs: drift.length ? Math.max(...drift) : null,
      estimatedDroppedFrames,
      discontinuityCount,
      truncated,
      thresholds: {
        targetFrameRate: config.targetFrameRate,
        expectedFrameIntervalMs: config.expectedFrameIntervalMs,
        maxFrameIntervalMs: config.maxFrameIntervalMs,
        maxClockDriftMs: config.maxClockDriftMs
      },
      status
    };
  }

  function exportReport({
    sourceAudioSha256,
    exportedGlbSha256,
    modelSourceGitBlobSha1 = null,
    recordedAt = new Date().toISOString()
  } = {}) {
    if (!SHA256.test(sourceAudioSha256 ?? "")) fail("DH82_SOURCE_AUDIO_SHA256_REQUIRED");
    if (!SHA256.test(exportedGlbSha256 ?? "")) fail("DH82_EXPORTED_GLB_SHA256_REQUIRED");
    if (modelSourceGitBlobSha1 !== null && !SHA1.test(modelSourceGitBlobSha1))
      fail("DH82_MODEL_SOURCE_GIT_BLOB_SHA1_INVALID");
    if (typeof recordedAt !== "string" || !Number.isFinite(Date.parse(recordedAt)))
      fail("DH82_RECORDED_AT_INVALID");
    return {
      schema: "aivault.dh82.playback-clock-profile.v1",
      sourceAudioSha256: sourceAudioSha256.toLowerCase(),
      exportedGlbSha256: exportedGlbSha256.toLowerCase(),
      modelSourceGitBlobSha1: modelSourceGitBlobSha1?.toLowerCase() ?? null,
      recordedAt,
      config: { ...config },
      summary: summary(),
      samples: samples.map(sample=>({ ...sample })),
      limitations: [
        "Clock timing and frame cadence only; no phoneme recognition or natural lip-sync accuracy is measured.",
        "Dropped-frame counts are estimates derived from wall-clock gaps and the configured target frame rate.",
        "WITHIN_CONFIGURED_THRESHOLDS is not a device-performance guarantee or a production certification."
      ],
      uploaded: false,
      persisted: false
    };
  }

  return Object.freeze({
    record,
    markDiscontinuity,
    reset,
    summary,
    exportReport
  });
}
