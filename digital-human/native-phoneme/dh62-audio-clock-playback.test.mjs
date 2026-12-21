import test from "node:test";
import assert from "node:assert/strict";
import {
  createDarkStarAudioPlaybackSession,
  sampleDarkStarAudioPlayback,
  applyDarkStarAudioPlaybackFrame,
  readAudioTimelineTime
} from "./dh62-audio-clock-playback.mjs";
import { createHumanAnimationClip } from "../animation-core.mjs";
import { DARK_STAR_HEAD_MORPH_MAPPING, DARK_STAR_TEETH_MORPH_MAPPING } from "./dh60-dark-star-morph-map.mjs";

const hash = "a".repeat(64);
function timeline() {
  return {
    version: "aivault-phoneme-viseme-v1",
    durationSeconds: 1,
    sourceAudioSha256: hash,
    alignmentStatus: "INPUT_ALIGNMENT_TRUSTED_NOT_RECOGNIZED",
    visemeTracks: [{
      channel: "aa",
      keyframes: [
        { time: 0, weight: 0 },
        { time: 0.2, weight: 1 },
        { time: 0.55, weight: 0 },
        { time: 1, weight: 0 }
      ]
    }]
  };
}
function mesh(mapping) {
  const names = [...new Set(Object.values(mapping).flatMap(group =>
    Object.values(group).flatMap(v => Array.isArray(v) ? v : [v])))];
  names.push("unrelated_keep");
  return {
    morphTargetDictionary: Object.fromEntries(names.map((n, i) => [n, i])),
    morphTargetInfluences: names.map((_, i) => i === names.length - 1 ? 0.77 : 0)
  };
}

test("creates an audio-clocked session from a DH-20 timeline", () => {
  const session = createDarkStarAudioPlaybackSession({ visemeTimeline: timeline(), sourceAudioSha256: hash });
  assert.equal(session.durationSeconds, 1);
  assert.equal(session.clock, "WEB_AUDIO_CONTEXT_CURRENT_TIME");
  assert.equal(session.sourceAudioSha256, hash);
});

test("samples viseme weights at timeline-relative audio time", () => {
  const session = createDarkStarAudioPlaybackSession({ visemeTimeline: timeline() });
  assert.equal(sampleDarkStarAudioPlayback(session, 0.2).visemeWeights.aa, 1);
  assert.equal(sampleDarkStarAudioPlayback(session, 0.55).visemeWeights.aa, 0);
  assert.equal(sampleDarkStarAudioPlayback(session, 2).playbackComplete, true);
});

test("rejects mismatched audio provenance hashes", () => {
  assert.throws(() => createDarkStarAudioPlaybackSession({
    visemeTimeline: timeline(), sourceAudioSha256: "b".repeat(64)
  }), /SOURCE_AUDIO_HASH_MISMATCH/);
});

test("rejects mismatched face and viseme clip durations", () => {
  const faceClip = createHumanAnimationClip({
    version: "aivault-human-animation-v1", durationSeconds: 0.8,
    faceTracks: [], visemeTracks: []
  });
  assert.throws(() => createDarkStarAudioPlaybackSession({
    visemeTimeline: timeline(), faceClip
  }), /DH18_DH20_DURATION_MISMATCH/);
});

test("maps a sampled frame into both model mesh dictionaries", () => {
  const session = createDarkStarAudioPlaybackSession({ visemeTimeline: timeline() });
  const head = mesh(DARK_STAR_HEAD_MORPH_MAPPING);
  const teeth = mesh(DARK_STAR_TEETH_MORPH_MAPPING);
  const result = applyDarkStarAudioPlaybackFrame(head, teeth, session, 0.2);
  const headIndex = head.morphTargetDictionary["h_expressions.AE_AA_h"];
  const teethIndex = teeth.morphTargetDictionary["t_AE_AA_h"];
  assert.equal(head.morphTargetInfluences[headIndex], 1);
  assert.equal(teeth.morphTargetInfluences[teethIndex], 1);
  assert.equal(head.morphTargetInfluences.at(-1), 0.77);
  assert.equal(teeth.morphTargetInfluences.at(-1), 0.77);
  assert.equal(result.playbackComplete, false);
});

test("converts Web Audio context time to timeline-relative seconds", () => {
  assert.equal(readAudioTimelineTime({ currentTime: 12.5 }, 10, 0.25), 2.75);
  assert.equal(readAudioTimelineTime({ currentTime: 9 }, 10, 0), 0);
  assert.throws(() => readAudioTimelineTime({}, 0), /WEB_AUDIO_CLOCK_INVALID/);
});

test("rejects face-expression clips tied to a different source audio file", () => {
  const faceClip = createHumanAnimationClip({
    version: "aivault-human-animation-v1",
    durationSeconds: 1,
    sourceAudioSha256: "b".repeat(64),
    faceTracks: [],
    visemeTracks: []
  });
  assert.throws(() => createDarkStarAudioPlaybackSession({
    visemeTimeline: timeline(), faceClip, sourceAudioSha256: hash
  }), /DH18_DH20_SOURCE_AUDIO_HASH_MISMATCH/);
});

test("keeps the stronger face or viseme layer on shared lip-closure morphs", () => {
  const visemeTimeline = {
    ...timeline(),
    visemeTracks: [{
      channel: "PP",
      keyframes: [{ time: 0, weight: 0.5 }, { time: 1, weight: 0.5 }]
    }]
  };
  const faceClip = createHumanAnimationClip({
    version: "aivault-human-animation-v1",
    durationSeconds: 1,
    sourceAudioSha256: hash,
    faceTracks: [{
      channel: "mouthClose",
      keyframes: [{ time: 0, weight: 0.8 }, { time: 1, weight: 0.8 }]
    }],
    visemeTracks: []
  });
  const session = createDarkStarAudioPlaybackSession({
    visemeTimeline, faceClip, sourceAudioSha256: hash
  });
  const head = mesh(DARK_STAR_HEAD_MORPH_MAPPING);
  const teeth = mesh(DARK_STAR_TEETH_MORPH_MAPPING);
  applyDarkStarAudioPlaybackFrame(head, teeth, session, 0.5);
  assert.equal(head.morphTargetInfluences[head.morphTargetDictionary["h_expressions.MPB_Up_h"]], 0.8);
  assert.equal(head.morphTargetInfluences[head.morphTargetDictionary["h_expressions.MPB_Down_h"]], 0.8);
});
