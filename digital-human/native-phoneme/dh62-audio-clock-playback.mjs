import { createHumanAnimationClip, sampleHumanAnimation } from "../animation-core.mjs";
import { applyDarkStarAnimationSample } from "./dh60-dark-star-morph-map.mjs";

const fail = code => { throw new TypeError(code); };
const SHA256 = /^[a-f0-9]{64}$/i;

/**
 * Builds a playback session from a DH-20 aligned viseme timeline and optional
 * DH-18 face animation. Audio timestamps are relative to the scheduled audio
 * buffer start, not Date.now() or wall-clock time.
 */
export function createDarkStarAudioPlaybackSession({
  visemeTimeline,
  faceClip = null,
  sourceAudioSha256 = null
} = {}) {
  if (visemeTimeline?.version !== "aivault-phoneme-viseme-v1") {
    fail("DH20_VISEME_TIMELINE_REQUIRED");
  }
  if (!Number.isFinite(visemeTimeline.durationSeconds) ||
      visemeTimeline.durationSeconds <= 0 ||
      !Array.isArray(visemeTimeline.visemeTracks)) {
    fail("DH20_VISEME_TIMELINE_INVALID");
  }
  const timelineHash = visemeTimeline.sourceAudioSha256 ?? null;
  if (timelineHash !== null && !SHA256.test(timelineHash)) {
    fail("DH20_SOURCE_AUDIO_HASH_INVALID");
  }
  if (sourceAudioSha256 !== null && !SHA256.test(sourceAudioSha256)) {
    fail("SOURCE_AUDIO_HASH_INVALID");
  }
  if (timelineHash && sourceAudioSha256 &&
      timelineHash.toLowerCase() !== sourceAudioSha256.toLowerCase()) {
    fail("SOURCE_AUDIO_HASH_MISMATCH");
  }
  if (faceClip && faceClip.version !== "aivault-human-animation-v1") {
    fail("DH18_FACE_CLIP_INVALID");
  }
  const faceAudioHash = faceClip?.metadata?.sourceAudioSha256 ?? null;
  if (faceAudioHash && !SHA256.test(faceAudioHash)) {
    fail("DH18_SOURCE_AUDIO_HASH_INVALID");
  }
  const expectedAudioHash = sourceAudioSha256 ?? timelineHash;
  if (faceAudioHash && expectedAudioHash &&
      faceAudioHash.toLowerCase() !== expectedAudioHash.toLowerCase()) {
    fail("DH18_DH20_SOURCE_AUDIO_HASH_MISMATCH");
  }
  if (faceClip && Math.abs(faceClip.durationSeconds -
      visemeTimeline.durationSeconds) > 0.001) {
    fail("DH18_DH20_DURATION_MISMATCH");
  }
  const durationSeconds = visemeTimeline.durationSeconds;
  const clip = createHumanAnimationClip({
    version: "aivault-human-animation-v1",
    durationSeconds,
    loop: false,
    faceTracks: faceClip?.faceTracks ?? [],
    jointTracks: faceClip?.jointTracks ?? [],
    visemeTracks: visemeTimeline.visemeTracks,
    sourceAudioSha256: sourceAudioSha256 ?? timelineHash,
    sourceMotion: "DH62_AUDIO_CLOCKED_DH20_VISEME_PLAYBACK"
  });
  return Object.freeze({
    version: "aivault-dark-star-audio-playback-v1",
    durationSeconds,
    sourceAudioSha256: sourceAudioSha256 ?? timelineHash,
    clip,
    clock: "WEB_AUDIO_CONTEXT_CURRENT_TIME",
    alignmentStatus: visemeTimeline.alignmentStatus ?? "NOT_DECLARED",
    limitations: Object.freeze([
      "NO_ASR_OR_FORCED_ALIGNMENT_PERFORMED_HERE",
      "VISEME_TIMELINE_MUST_BE_PREALIGNED",
      "VISUAL_RENDER_RATE_LIMITED_BY_REQUEST_ANIMATION_FRAME",
      "MORPH_SEMANTICS_REQUIRE_HUMAN_REVIEW"
    ])
  });
}

export function sampleDarkStarAudioPlayback(session, audioTimeSeconds) {
  if (session?.version !== "aivault-dark-star-audio-playback-v1") {
    fail("DH62_PLAYBACK_SESSION_REQUIRED");
  }
  if (!Number.isFinite(audioTimeSeconds)) fail("AUDIO_TIME_INVALID");
  const timeSeconds = Math.max(0, Math.min(session.durationSeconds, audioTimeSeconds));
  const sample = sampleHumanAnimation(session.clip, timeSeconds, { loop: false });
  return Object.freeze({
    ...sample,
    playbackTimeSeconds: timeSeconds,
    playbackComplete: audioTimeSeconds >= session.durationSeconds,
    sourceAudioSha256: session.sourceAudioSha256
  });
}

export function applyDarkStarAudioPlaybackFrame(headMesh, teethMesh, session, audioTimeSeconds) {
  const sample = sampleDarkStarAudioPlayback(session, audioTimeSeconds);
  const result = applyDarkStarAnimationSample(headMesh, teethMesh, sample);
  return Object.freeze({
    sample,
    morphResult: result,
    playbackComplete: sample.playbackComplete,
    audioTimeSeconds: sample.playbackTimeSeconds
  });
}

/** Convert the Web Audio context clock to timeline-relative seconds. */
export function readAudioTimelineTime(audioContext, scheduledStartTime, offsetSeconds = 0) {
  if (!audioContext || !Number.isFinite(audioContext.currentTime) ||
      !Number.isFinite(scheduledStartTime) || !Number.isFinite(offsetSeconds)) {
    fail("WEB_AUDIO_CLOCK_INVALID");
  }
  return Math.max(0, audioContext.currentTime - scheduledStartTime + offsetSeconds);
}
