import test from "node:test";
import assert from "node:assert/strict";
import { compilePerformanceExpressionTracks } from "./dh57-performance-expression-tracks.mjs";
import { sampleHumanAnimation } from "../animation-core.mjs";

function input() {
  return {
    schemaVersion: "1.0.0",
    method: "DH56_REVIEWED_VOWEL_SUSTAIN_TIMELINE",
    sourceAudioSha256: "a".repeat(64),
    durationMs: 2000,
    performanceCues: [
      { eventType: "breath", faceChannel: "browInnerUp", startMs: 0, endMs: 400,
        intensity: 0.25, mode: "pulse", reviewStatus: "human_reviewed", accepted: true,
        reviewerId: "reviewer-a", reviewedOn: "2026-12-21" },
      { eventType: "vibrato", faceChannel: "mouthSmileLeft", startMs: 500, endMs: 1500,
        intensity: 0.3, mode: "oscillate", frequencyHz: 5, reviewStatus: "human_reviewed",
        accepted: true, reviewerId: "reviewer-b", reviewedOn: "2026-12-21" }
    ]
  };
}
test("compiles reviewed breath and vibrato cues into valid DH-18 face tracks", () => {
  const result = compilePerformanceExpressionTracks(input());
  assert.equal(result.animationClip.faceTracks.length, 2);
  assert.equal(result.animationClip.visemeTracks.length, 0);
  assert.equal(result.method, "DH57_REVIEWED_PERFORMANCE_EXPRESSION_TRACKS");
});
test("vibrato expression cue produces bounded oscillating weights", () => {
  const result = compilePerformanceExpressionTracks(input());
  const track = result.animationClip.faceTracks.find(x => x.channel === "mouthSmileLeft");
  const weights = track.keyframes.map(x => x.weight);
  assert.ok(weights.every(x => x >= 0 && x <= 1));
  assert.ok(new Set(weights).size > 2);
});
test("merges face tracks with an existing viseme animation clip", () => {
  const data = input();
  data.baseClip = {
    version: "aivault-human-animation-v1", durationSeconds: 2, loop: false,
    jointTracks: [], faceTracks: [], visemeTracks: [
      { channel: "aa", keyframes: [{ time: 0, weight: 0 }, { time: 2, weight: 1 }] }
    ],
    metadata: { sourceAudioSha256: data.sourceAudioSha256 }
  };
  const result = compilePerformanceExpressionTracks(data);
  assert.equal(result.animationClip.visemeTracks.length, 1);
  assert.equal(result.animationClip.faceTracks.length, 2);
});
test("rejects unreviewed cues, invalid face channels, and invalid intervals", () => {
  const a = input(); a.performanceCues[0].accepted = false;
  assert.throws(() => compilePerformanceExpressionTracks(a), /PERFORMANCE_CUE_NOT_REVIEWED/);
  const b = input(); b.performanceCues[0].faceChannel = "unknown";
  assert.throws(() => compilePerformanceExpressionTracks(b), /FACE_CHANNEL_INVALID/);
  const c = input(); c.performanceCues[0].endMs = 0;
  assert.throws(() => compilePerformanceExpressionTracks(c), /CUE_INTERVAL_INVALID/);
});
test("rejects base clip audio hash mismatch and conflicting face channels", () => {
  const a = input();
  a.baseClip = { version: "aivault-human-animation-v1", durationSeconds: 2,
    jointTracks: [], faceTracks: [], visemeTracks: [],
    metadata: { sourceAudioSha256: "b".repeat(64) } };
  assert.throws(() => compilePerformanceExpressionTracks(a), /BASE_CLIP_AUDIO_HASH_MISMATCH/);
  const b = input();
  b.baseClip = { version: "aivault-human-animation-v1", durationSeconds: 2,
    jointTracks: [], faceTracks: [{ channel: "browInnerUp", keyframes: [{ time: 0, weight: 0 }] }],
    visemeTracks: [], metadata: { sourceAudioSha256: b.sourceAudioSha256 } };
  assert.throws(() => compilePerformanceExpressionTracks(b), /BASE_FACE_CHANNEL_CONFLICT/);
});

test("hold mode remains steady and rejects invalid per-cue envelopes", () => {
  const data = input();
  data.performanceCues = [{
    eventType: "sustain", faceChannel: "browInnerUp", startMs: 100, endMs: 500,
    intensity: 0.4, mode: "hold", attackMs: 0, releaseMs: 0,
    reviewStatus: "human_reviewed", accepted: true, reviewerId: "reviewer-c",
    reviewedOn: "2026-12-21"
  }];
  const result = compilePerformanceExpressionTracks(data);
  const track = result.animationClip.faceTracks[0];
  const inside = track.keyframes.filter(k => k.time >= 0.1 && k.time <= 0.5);
  assert.ok(inside.every(k => k.weight === 0.4));
  data.performanceCues[0].attackMs = 501;
  assert.throws(() => compilePerformanceExpressionTracks(data), /CUE_ENVELOPE_INVALID/);
});

test("DH-18 sampler exposes the generated facial expression weights", () => {
  const result = compilePerformanceExpressionTracks(input());
  const sample = sampleHumanAnimation(result.animationClip, 0.2);
  assert.ok(sample.faceWeights.browInnerUp > 0);
  assert.equal(sample.poseStatus, "ANIMATION_SAMPLE_ONLY_NOT_PHYSICS_SOLVED");
});
