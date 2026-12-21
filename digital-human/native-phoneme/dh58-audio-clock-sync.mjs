/**
 * DH-58 — audio playback clock to facial-frame synchronizer.
 * Reads an HTMLMediaElement-compatible clock but never starts/stops media.
 */
const finite = Number.isFinite;
const MAX_FRAMES = 36000;
const MAX_DURATION_MS = 600000;
function fail(code, Type = TypeError) { throw new Type(code); }

function validate({ audioClock, timeline, applyFrame, expectedSourceAudioSha256 }) {
  if (!audioClock || typeof audioClock !== "object") fail("DH58_AUDIO_CLOCK_REQUIRED");
  if (!timeline || !Array.isArray(timeline.frames) || !timeline.frames.length ||
      timeline.frames.length > MAX_FRAMES || timeline.frameCount !== timeline.frames.length) {
    fail("DH58_TIMELINE_FRAMES_INVALID");
  }
  if (!finite(timeline.durationMs) || timeline.durationMs <= 0 || timeline.durationMs > MAX_DURATION_MS) {
    fail("DH58_DURATION_INVALID", RangeError);
  }
  if (typeof timeline.sourceAudioSha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(timeline.sourceAudioSha256)) fail("DH58_TIMELINE_HASH_REQUIRED");
  if (typeof expectedSourceAudioSha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(expectedSourceAudioSha256)) fail("DH58_EXPECTED_HASH_REQUIRED");
  if (timeline.sourceAudioSha256.toLowerCase() !== expectedSourceAudioSha256.toLowerCase()) {
    fail("DH58_SOURCE_AUDIO_HASH_MISMATCH");
  }
  if (typeof applyFrame !== "function") fail("DH58_APPLY_CALLBACK_REQUIRED");
  let previousTime = -Infinity;
  for (let i = 0; i < timeline.frames.length; i++) {
    const frame = timeline.frames[i];
    if (!frame || frame.frameIndex !== i || !finite(frame.timeMs) ||
        frame.timeMs < 0 || frame.timeMs >= timeline.durationMs || frame.timeMs <= previousTime ||
        !frame.controls || typeof frame.controls !== "object" || Array.isArray(frame.controls)) {
      fail("DH58_FRAME_INVALID", RangeError);
    }
    previousTime = frame.timeMs;
  }
  return { audioClock, timeline, applyFrame };
}

function upperBound(frames, timeMs) {
  let low = 0, high = frames.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (frames[mid].timeMs <= timeMs) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}

export function createDH58AudioClockSync(input) {
  const { audioClock, timeline, applyFrame } = validate(input ?? {});
  let disposed = false;
  let lastFrameIndex = null;
  let appliedFrames = 0;

  function assertLive() { if (disposed) fail("DH58_SYNC_DISPOSED"); }

  function sample({ force = false } = {}) {
    assertLive();
    if (typeof force !== "boolean") fail("DH58_FORCE_FLAG_INVALID");
    const currentTimeSeconds = audioClock.currentTime;
    if (!finite(currentTimeSeconds) || currentTimeSeconds < 0) {
      fail("DH58_AUDIO_CLOCK_TIME_INVALID", RangeError);
    }
    const playbackRate = audioClock.playbackRate ?? 1;
    if (!finite(playbackRate) || playbackRate <= 0) fail("DH58_PLAYBACK_RATE_INVALID", RangeError);
    const paused = Boolean(audioClock.paused);
    const ended = Boolean(audioClock.ended);
    const rawTimeMs = currentTimeSeconds * 1000;
    const timeMs = Math.min(timeline.durationMs, rawTimeMs);
    const frameIndex = upperBound(timeline.frames, timeMs);
    const frame = timeline.frames[frameIndex];
    const shouldApply = force || frameIndex !== lastFrameIndex;
    let application = null;
    if (shouldApply) {
      application = applyFrame(frame);
      // Update only after the renderer callback succeeds.
      lastFrameIndex = frameIndex;
      appliedFrames += 1;
    }
    return {
      timeMs: Number(timeMs.toFixed(3)),
      rawTimeMs: Number(rawTimeMs.toFixed(3)),
      frameIndex,
      frameTimeMs: frame.timeMs,
      driftMs: Number((timeMs - frame.timeMs).toFixed(3)),
      playbackRate,
      paused,
      ended,
      atTimelineEnd: rawTimeMs >= timeline.durationMs,
      applied: shouldApply,
      application,
      frame
    };
  }

  function reset() {
    assertLive();
    lastFrameIndex = null;
    return { reset: true };
  }

  function dispose() {
    if (disposed) return { disposed: true, alreadyDisposed: true };
    disposed = true;
    return { disposed: true };
  }

  return {
    sample,
    reset,
    dispose,
    getStatus: () => ({ disposed, lastFrameIndex, appliedFrames,
      frameCount: timeline.frames.length, sourceAudioSha256: timeline.sourceAudioSha256 })
  };
}
