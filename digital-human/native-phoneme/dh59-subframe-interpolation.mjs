/**
 * DH-59 — sub-frame facial control interpolation.
 * Samples a DH-56 control timeline against a media clock and linearly
 * interpolates numeric controls between adjacent frames.
 */
const finite = Number.isFinite;
const MAX_FRAMES = 36000;
const MAX_DURATION_MS = 600000;
const MAX_OFFSET_MS = 250;
function fail(code, Type = TypeError) { throw new Type(code); }

function validate({ audioClock, timeline, applyFrame, expectedSourceAudioSha256, presentationOffsetMs = 0 }) {
  if (!audioClock || typeof audioClock !== "object") fail("DH59_AUDIO_CLOCK_REQUIRED");
  if (!timeline || !Array.isArray(timeline.frames) || !timeline.frames.length ||
      timeline.frames.length > MAX_FRAMES || timeline.frameCount !== timeline.frames.length) {
    fail("DH59_TIMELINE_FRAMES_INVALID");
  }
  if (!finite(timeline.durationMs) || timeline.durationMs <= 0 || timeline.durationMs > MAX_DURATION_MS) {
    fail("DH59_DURATION_INVALID", RangeError);
  }
  if (typeof timeline.sourceAudioSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(timeline.sourceAudioSha256) ||
      typeof expectedSourceAudioSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(expectedSourceAudioSha256)) {
    fail("DH59_SOURCE_HASH_REQUIRED");
  }
  if (timeline.sourceAudioSha256.toLowerCase() !== expectedSourceAudioSha256.toLowerCase()) {
    fail("DH59_SOURCE_AUDIO_HASH_MISMATCH");
  }
  if (typeof applyFrame !== "function") fail("DH59_APPLY_CALLBACK_REQUIRED");
  if (!finite(presentationOffsetMs) || Math.abs(presentationOffsetMs) > MAX_OFFSET_MS) {
    fail("DH59_PRESENTATION_OFFSET_INVALID", RangeError);
  }
  let previousTime = -Infinity;
  let controlNames = null;
  for (let i = 0; i < timeline.frames.length; i++) {
    const frame = timeline.frames[i];
    if (!frame || frame.frameIndex !== i || !finite(frame.timeMs) ||
        frame.timeMs < 0 || frame.timeMs >= timeline.durationMs || frame.timeMs <= previousTime ||
        !frame.controls || typeof frame.controls !== "object" || Array.isArray(frame.controls)) {
      fail("DH59_FRAME_INVALID", RangeError);
    }
    const names = Object.keys(frame.controls).sort();
    if (controlNames === null) controlNames = names;
    else if (names.length !== controlNames.length || names.some((name, index) => name !== controlNames[index])) {
      fail("DH59_CONTROL_SCHEMA_MISMATCH");
    }
    for (const name of names) if (!finite(frame.controls[name])) fail("DH59_CONTROL_VALUE_INVALID", RangeError);
    previousTime = frame.timeMs;
  }
  return { audioClock, timeline, applyFrame, presentationOffsetMs, controlNames: controlNames ?? [] };
}

function upperBound(frames, timeMs) {
  let low = 0, high = frames.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (frames[mid].timeMs <= timeMs) low = mid + 1;
    else high = mid;
  }
  return low;
}

function interpolate(frames, timeMs, sourceAudioSha256) {
  if (timeMs <= frames[0].timeMs) {
    return { lower: frames[0], upper: frames[0], alpha: 0 };
  }
  const last = frames[frames.length - 1];
  if (timeMs >= last.timeMs) return { lower: last, upper: last, alpha: 0 };
  const upperIndex = upperBound(frames, timeMs);
  const lower = frames[upperIndex - 1], upper = frames[upperIndex];
  const alpha = (timeMs - lower.timeMs) / (upper.timeMs - lower.timeMs);
  return { lower, upper, alpha };
}

export function createDH59SubframeInterpolator(input) {
  const { audioClock, timeline, applyFrame, presentationOffsetMs, controlNames } = validate(input ?? {});
  let disposed = false;
  let samples = 0;
  function assertLive() { if (disposed) fail("DH59_INTERPOLATOR_DISPOSED"); }

  function sample() {
    assertLive();
    const currentTimeSeconds = audioClock.currentTime;
    if (!finite(currentTimeSeconds) || currentTimeSeconds < 0) fail("DH59_AUDIO_CLOCK_TIME_INVALID", RangeError);
    const playbackRate = audioClock.playbackRate ?? 1;
    if (!finite(playbackRate) || playbackRate <= 0) fail("DH59_PLAYBACK_RATE_INVALID", RangeError);
    const rawTimeMs = currentTimeSeconds * 1000;
    const requestedTimeMs = rawTimeMs + presentationOffsetMs;
    const timeMs = Math.min(timeline.durationMs, Math.max(0, requestedTimeMs));
    const { lower, upper, alpha } = interpolate(timeline.frames, timeMs, timeline.sourceAudioSha256);
    const controls = {};
    for (const name of controlNames) {
      controls[name] = Number((lower.controls[name] + (upper.controls[name] - lower.controls[name]) * alpha).toFixed(6));
    }
    const frame = {
      ...lower,
      controls,
      interpolation: {
        fromFrameIndex: lower.frameIndex,
        toFrameIndex: upper.frameIndex,
        alpha: Number(alpha.toFixed(6))
      },
      sampleTimeMs: Number(timeMs.toFixed(3)),
      sourceAudioSha256: timeline.sourceAudioSha256
    };
    // Called every host animation tick, even within one source frame.
    const application = applyFrame(frame);
    samples += 1;
    return {
      rawTimeMs: Number(rawTimeMs.toFixed(3)),
      requestedTimeMs: Number(requestedTimeMs.toFixed(3)),
      timeMs: Number(timeMs.toFixed(3)),
      presentationOffsetMs,
      playbackRate,
      paused: Boolean(audioClock.paused),
      ended: Boolean(audioClock.ended),
      frame,
      application
    };
  }

  function dispose() {
    if (disposed) return { disposed: true, alreadyDisposed: true };
    disposed = true;
    return { disposed: true };
  }

  return {
    sample,
    dispose,
    getStatus: () => ({ disposed, samples, frameCount: timeline.frames.length,
      sourceAudioSha256: timeline.sourceAudioSha256, presentationOffsetMs })
  };
}
