import { createHumanAnimationClip } from "../animation-core.mjs";

const finite = Number.isFinite;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}
function sampleTrack(track, time) {
  const keys = track.keyframes;
  if (time <= keys[0].time) return keys[0].weight;
  const last = keys[keys.length - 1];
  if (time >= last.time) return last.weight;
  let low = 0;
  let high = keys.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (keys[middle].time <= time) low = middle;
    else high = middle;
  }
  const left = keys[low];
  const right = keys[high];
  const ratio = (time - left.time) / (right.time - left.time);
  return left.weight + (right.weight - left.weight) * ratio;
}
function isProtected(timeMs, intervals, guardMs) {
  return intervals.some(interval =>
    timeMs >= interval.startMs - guardMs && timeMs <= interval.endMs + guardMs);
}

/**
 * Smooths interior jitter in DH-18 viseme tracks while preserving silence,
 * nonzero-run boundaries, and caller-declared protected articulation intervals.
 */
export function smoothVisemeAnimationClip(clip, {
  sampleRateHz = 60,
  smoothingStrength = 0.35,
  protectedIntervals = [],
  guardMs = 20,
  maxFrames = 36000
} = {}) {
  assert(clip?.version === "aivault-human-animation-v1", "DH18_ANIMATION_CLIP_REQUIRED");
  assert(finite(clip.durationSeconds) && clip.durationSeconds > 0 &&
    clip.durationSeconds <= 600, "CLIP_DURATION_INVALID");
  assert(Array.isArray(clip.visemeTracks) && clip.visemeTracks.length > 0 &&
    clip.visemeTracks.length <= 15, "VISEME_TRACKS_REQUIRED");
  assert(Number.isInteger(sampleRateHz) && sampleRateHz >= 12 && sampleRateHz <= 60,
    "SAMPLE_RATE_HZ_INVALID");
  assert(finite(smoothingStrength) && smoothingStrength >= 0 && smoothingStrength <= 0.5,
    "SMOOTHING_STRENGTH_INVALID");
  assert(finite(guardMs) && guardMs >= 0 && guardMs <= 250, "GUARD_MS_INVALID");
  assert(Number.isInteger(maxFrames) && maxFrames >= 2 && maxFrames <= 36000,
    "MAX_FRAMES_INVALID");
  assert(Array.isArray(protectedIntervals), "PROTECTED_INTERVALS_INVALID");

  const sourceAudioSha256 = clip.metadata?.sourceAudioSha256 ?? clip.sourceAudioSha256 ?? null;
  assert(sourceAudioSha256 === null || /^[a-f0-9]{64}$/i.test(sourceAudioSha256),
    "SOURCE_AUDIO_SHA256_INVALID");
  const validated = createHumanAnimationClip({ ...clip, sourceAudioSha256 });
  const intervals = protectedIntervals.map((item, index) => {
    assert(item && finite(item.startMs) && finite(item.endMs) &&
      item.startMs >= 0 && item.endMs > item.startMs &&
      item.endMs <= clip.durationSeconds * 1000,
      "PROTECTED_INTERVAL_INVALID:" + index);
    assert(typeof item.reason === "string" && item.reason.trim(),
      "PROTECTED_INTERVAL_REASON_REQUIRED:" + index);
    return { startMs: item.startMs, endMs: item.endMs, reason: item.reason };
  });
  const frameCount = Math.ceil(clip.durationSeconds * sampleRateHz);
  assert(frameCount <= maxFrames, "FRAME_LIMIT_EXCEEDED");
  const times = new Set([0, clip.durationSeconds]);
  for (let frame = 0; frame <= frameCount; frame++) {
    times.add(Number(Math.min(clip.durationSeconds,
      frame / sampleRateHz).toFixed(6)));
  }
  for (const track of validated.visemeTracks) {
    for (const key of track.keyframes) times.add(key.time);
  }
  const orderedTimes = [...times].sort((a, b) => a - b);
  const source = validated.visemeTracks.map(track =>
    orderedTimes.map(time => sampleTrack(track, time)));
  let changedFrames = 0;
  let totalAbsDelta = 0;
  let totalValues = 0;

  const smoothedTracks = validated.visemeTracks.map((track, trackIndex) => {
    const original = source[trackIndex];
    const output = [...original];
    if (smoothingStrength > 0) {
      for (let index = 1; index < original.length - 1; index++) {
        const current = original[index];
        const previous = original[index - 1];
        const next = original[index + 1];
        if (current <= 0 || previous <= 0 || next <= 0) continue;
        const timeMs = orderedTimes[index] * 1000;
        if (isProtected(timeMs, intervals, guardMs)) continue;
        const localAverage = previous * 0.25 + current * 0.5 + next * 0.25;
        output[index] = clamp(current + (localAverage - current) * smoothingStrength, 0, 1);
      }
    }
    for (let index = 0; index < original.length; index++) {
      const delta = Math.abs(output[index] - original[index]);
      if (delta > 1e-9) changedFrames++;
      totalAbsDelta += delta;
      totalValues++;
    }
    return {
      channel: track.channel,
      keyframes: orderedTimes.map((time, index) => ({
        time,
        weight: Number(output[index].toFixed(6))
      }))
    };
  });

  const outputClip = createHumanAnimationClip({
    version: "aivault-human-animation-v1",
    durationSeconds: validated.durationSeconds,
    loop: validated.loop,
    jointTracks: validated.jointTracks,
    faceTracks: validated.faceTracks,
    visemeTracks: smoothedTracks,
    sourceAudioSha256,
    sourceMotion: "DH58_CPU_VISEME_JITTER_SMOOTHING"
  });

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH58_CPU_VISEME_JITTER_SMOOTHING",
    animationClip: outputClip,
    diagnostics: {
      inputVisemeTrackCount: validated.visemeTracks.length,
      outputVisemeTrackCount: outputClip.visemeTracks.length,
      sampleCount: orderedTimes.length,
      changedFrames,
      meanAbsoluteWeightChange: totalValues
        ? Number((totalAbsDelta / totalValues).toFixed(8)) : 0,
      protectedIntervalCount: intervals.length,
      smoothingStrength,
      sampleRateHz
    },
    sourceClipMutated: false,
    modelInference: false,
    uploaded: false,
    limitations: [
      "Only interior positive-weight samples are smoothed; silence and viseme onset/offset boundaries are preserved.",
      "Protected articulation intervals are supplied by the caller; they are not detected from audio.",
      "This is a three-tap temporal filter, not a learned coarticulation or facial biomechanics model.",
      "Real-time renderer and iPhone Safari performance remain untested."
    ]
  });
}
