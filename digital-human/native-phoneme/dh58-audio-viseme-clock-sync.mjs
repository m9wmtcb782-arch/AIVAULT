/**
 * DH-58 — Audio presentation clock to viseme timeline synchronizer.
 * Pure CPU clock math. The browser adapter supplies audio/performance clock
 * readings; this module never creates AudioContext, timers or animation loops.
 */
export const DH58_SCHEMA = "aivault.dh58.audio-viseme-clock.v1";
const fail = code => { const e = new TypeError(code); e.code = code; throw e; };
const finite = Number.isFinite;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function validateTimeline(timeline) {
  if (!timeline || timeline.schema !== "aivault.dh48.native-viseme-timeline.v1" ||
      !finite(timeline.durationSeconds) || timeline.durationSeconds <= 0 ||
      !Array.isArray(timeline.visemeTracks)) fail("DH58_TIMELINE_INVALID");
}

function validateSample(sample) {
  if (!sample || !finite(sample.audioTimeSeconds) || sample.audioTimeSeconds < 0 ||
      !finite(sample.monotonicTimeMs) || sample.monotonicTimeMs < 0) {
    fail("DH58_CLOCK_SAMPLE_INVALID");
  }
}

/** Create a session; the first valid sample establishes the monotonic anchor. */
export function createDH58Clock(options = {}) {
  const playbackRate = options.playbackRate ?? 1;
  const outputLatencySeconds = options.outputLatencySeconds ?? 0;
  const maxDriftMs = options.maxDriftMs ?? 35;
  if (!finite(playbackRate) || playbackRate < 0.25 || playbackRate > 4 ||
      !finite(outputLatencySeconds) || outputLatencySeconds < 0 || outputLatencySeconds > 2 ||
      !finite(maxDriftMs) || maxDriftMs < 1 || maxDriftMs > 500) {
    fail("DH58_CLOCK_OPTIONS_INVALID");
  }
  return Object.freeze({
    schema: DH58_SCHEMA,
    state: "UNANCHORED",
    playbackRate,
    outputLatencySeconds,
    maxDriftMs,
    anchorAudioTimeSeconds: null,
    anchorMonotonicTimeMs: null,
    pausedAtSeconds: null,
    lastAudioTimeSeconds: null,
    lastMonotonicTimeMs: null,
    discontinuityCount: 0
  });
}

/** Anchor/re-anchor after play, seek, device route change or interruption. */
export function anchorDH58Clock(clock, sample, options = {}) {
  if (clock?.schema !== DH58_SCHEMA) fail("DH58_CLOCK_REQUIRED");
  validateSample(sample);
  const playbackRate = options.playbackRate ?? clock.playbackRate;
  const outputLatencySeconds = options.outputLatencySeconds ?? clock.outputLatencySeconds;
  if (!finite(playbackRate) || playbackRate < 0.25 || playbackRate > 4 ||
      !finite(outputLatencySeconds) || outputLatencySeconds < 0 || outputLatencySeconds > 2) {
    fail("DH58_ANCHOR_OPTIONS_INVALID");
  }
  return Object.freeze({
    ...clock,
    state: "PLAYING",
    playbackRate,
    outputLatencySeconds,
    anchorAudioTimeSeconds: sample.audioTimeSeconds,
    anchorMonotonicTimeMs: sample.monotonicTimeMs,
    pausedAtSeconds: null,
    lastAudioTimeSeconds: sample.audioTimeSeconds,
    lastMonotonicTimeMs: sample.monotonicTimeMs
  });
}

/** Pause freezes presentation at the latest observed output audio time. */
export function pauseDH58Clock(clock, sample) {
  if (clock?.schema !== DH58_SCHEMA || clock.state !== "PLAYING") fail("DH58_CLOCK_NOT_PLAYING");
  validateSample(sample);
  return Object.freeze({
    ...clock,
    state: "PAUSED",
    pausedAtSeconds: Math.max(0, sample.audioTimeSeconds - clock.outputLatencySeconds),
    lastAudioTimeSeconds: sample.audioTimeSeconds,
    lastMonotonicTimeMs: sample.monotonicTimeMs
  });
}

/** Resume always takes a fresh anchor; stale pre-interruption anchors are not reused. */
export function resumeDH58Clock(clock, sample) {
  if (clock?.schema !== DH58_SCHEMA || clock.state !== "PAUSED") fail("DH58_CLOCK_NOT_PAUSED");
  return anchorDH58Clock(clock, sample);
}

/** Seek or media-element discontinuity requires a new clock anchor. */
export function seekDH58Clock(clock, sample) {
  if (clock?.schema !== DH58_SCHEMA) fail("DH58_CLOCK_REQUIRED");
  return anchorDH58Clock({ ...clock, discontinuityCount: clock.discontinuityCount + 1 }, sample);
}

/**
 * Predict output clock from monotonic time and compare it with supplied audio
 * clock. Large discontinuity re-anchors; small drift is reported, never hidden.
 */
export function sampleDH58Clock(clock, sample, timeline) {
  if (clock?.schema !== DH58_SCHEMA) fail("DH58_CLOCK_REQUIRED");
  validateSample(sample);
  validateTimeline(timeline);
  if (clock.state !== "PLAYING" || !finite(clock.anchorAudioTimeSeconds) ||
      !finite(clock.anchorMonotonicTimeMs)) fail("DH58_CLOCK_NOT_ANCHORED");

  const elapsedSeconds = (sample.monotonicTimeMs - clock.anchorMonotonicTimeMs) / 1000;
  if (elapsedSeconds < 0) fail("DH58_MONOTONIC_CLOCK_REVERSED");
  const predictedAudioTime = clock.anchorAudioTimeSeconds + elapsedSeconds * clock.playbackRate;
  const driftMs = (sample.audioTimeSeconds - predictedAudioTime) * 1000;
  const discontinuity = Math.abs(driftMs) > clock.maxDriftMs;
  const nextClock = discontinuity
    ? Object.freeze({
        ...clock,
        anchorAudioTimeSeconds: sample.audioTimeSeconds,
        anchorMonotonicTimeMs: sample.monotonicTimeMs,
        lastAudioTimeSeconds: sample.audioTimeSeconds,
        lastMonotonicTimeMs: sample.monotonicTimeMs,
        discontinuityCount: clock.discontinuityCount + 1
      })
    : Object.freeze({
        ...clock,
        lastAudioTimeSeconds: sample.audioTimeSeconds,
        lastMonotonicTimeMs: sample.monotonicTimeMs
      });

  const presentationTimeSeconds = clamp(
    sample.audioTimeSeconds - clock.outputLatencySeconds,
    0,
    timeline.durationSeconds
  );
  return Object.freeze({
    clock: nextClock,
    state: discontinuity ? "REANCHORED_AFTER_DRIFT" : "IN_SYNC",
    driftMs,
    driftLimitMs: clock.maxDriftMs,
    presentationTimeSeconds,
    normalizedProgress: presentationTimeSeconds / timeline.durationSeconds,
    discontinuityCount: nextClock.discontinuityCount,
    sourceAudioSha256: timeline.sourceAudioSha256 ?? null
  });
}

/** Evaluate keyframe weights at the presentation time; no interpolation policy is invented. */
export function getDH58VisemeFrame(timeline, presentationTimeSeconds) {
  validateTimeline(timeline);
  if (!finite(presentationTimeSeconds) || presentationTimeSeconds < 0 ||
      presentationTimeSeconds > timeline.durationSeconds) fail("DH58_PRESENTATION_TIME_INVALID");
  const channels = {};
  for (const track of timeline.visemeTracks) {
    if (!track || typeof track.channel !== "string" || !Array.isArray(track.keyframes)) {
      fail("DH58_TRACK_INVALID");
    }
    const frames = track.keyframes;
    let lo = 0, hi = frames.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (frames[mid].time < presentationTimeSeconds) lo = mid + 1;
      else hi = mid;
    }
    const right = frames[lo];
    const left = frames[lo - 1];
    if (!left && right) channels[track.channel] = right.weight;
    else if (left && !right) channels[track.channel] = left.weight;
    else if (left && right) {
      const span = right.time - left.time;
      const t = span > 0 ? (presentationTimeSeconds - left.time) / span : 0;
      channels[track.channel] = left.weight + (right.weight - left.weight) * t;
    } else channels[track.channel] = 0;
  }
  return Object.freeze({
    presentationTimeSeconds,
    channels: Object.freeze(channels)
  });
}
