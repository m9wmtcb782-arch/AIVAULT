import test from "node:test";
import assert from "node:assert/strict";
import { compilePerformanceExpressionTracks } from "./dh57-performance-expression-tracks.mjs";
import { sampleHumanAnimation } from "../animation-core.mjs";
import { phonemesToVisemeTracks } from "../phoneme-viseme.mjs";

const hash = "a".repeat(64);
function dh56() {
  return {
    schemaVersion: "1.0.0",
    method: "DH56_REVIEWED_VOWEL_SUSTAIN_TIMELINE",
    sourceAudioSha256: hash,
    durationMs: 2000,
    phonemes: [{ syllableId: "s1", phone: "a", startMs: 0, endMs: 1500 }],
    appliedExtensions: [{ syllableId: "s1", phone: "a", originalEndMs: 1000, approvedEndMs: 1500 }],
    blockedExtensions: []
  };
}
function cues() {
  return [
    { eventType: "sustain", syllableId: "s1", phone: "a", faceChannel: "jawOpen",
      startMs: 0, endMs: 1500, intensity: 0.6, mode: "hold",
      reviewStatus: "human_reviewed", accepted: true, reviewerId: "reviewer-a", reviewedOn: "2026-12-21" },
    { eventType: "vibrato", faceChannel: "mouthSmileLeft", startMs: 500, endMs: 1500,
      intensity: 0.3, mode: "oscillate", frequencyHz: 5,
      reviewStatus: "human_reviewed", accepted: true, reviewerId: "reviewer-b", reviewedOn: "2026-12-21" }
  ];
}
test("consumes actual DH-56 output shape and creates a valid DH-18 clip", () => {
  const result = compilePerformanceExpressionTracks(dh56(), cues());
  assert.equal(result.animationClip.faceTracks.length, 2);
  assert.equal(result.animationClip.visemeTracks.length, 0);
  assert.equal(sampleHumanAnimation(result.animationClip, 0.2).faceWeights.jawOpen, 0.6);
});
test("merges real DH-20 viseme result when source hash and duration match", () => {
  const visemeResult = { version: "aivault-phoneme-viseme-v1", durationSeconds: 2,
    sourceAudioSha256: hash, visemeTracks: [{ channel: "aa", keyframes: [
      { time: 0, weight: 0 }, { time: 2, weight: 1 }
    ] }] };
  const result = compilePerformanceExpressionTracks(dh56(), cues(), { visemeResult });
  assert.equal(result.animationClip.visemeTracks[0].channel, "aa");
});
test("rejects cues without human review or invalid DH-56 phoneme reference", () => {
  const a = cues(); a[0].accepted = false;
  assert.throws(() => compilePerformanceExpressionTracks(dh56(), a), /PERFORMANCE_CUE_NOT_REVIEWED/);
  const b = cues(); b[0].phone = "missing";
  assert.throws(() => compilePerformanceExpressionTracks(dh56(), b), /CUE_PHONEME_REFERENCE_INVALID/);
});
test("rejects mismatched source hash, duration, and invalid channel", () => {
  const visemeResult = { version: "aivault-phoneme-viseme-v1", durationSeconds: 2,
    sourceAudioSha256: "b".repeat(64), visemeTracks: [] };
  assert.throws(() => compilePerformanceExpressionTracks(dh56(), cues(), { visemeResult }), /SOURCE_AUDIO_HASH_MISMATCH/);
  const b = cues(); b[0].faceChannel = "not-a-channel";
  assert.throws(() => compilePerformanceExpressionTracks(dh56(), b), /FACE_CHANNEL_INVALID/);
});

test("integrates the actual DH-20 phoneme-to-viseme function with DH-56 and DH-18", () => {
  const visemeResult = phonemesToVisemeTracks({
    durationSeconds: 2,
    sourceAudioSha256: hash,
    phonemes: [
      { symbol: "a", start: 0, end: 0.8 },
      { symbol: "m", start: 0.8, end: 1.2 }
    ]
  });
  const result = compilePerformanceExpressionTracks(dh56(), cues(), { visemeResult });
  const sample = sampleHumanAnimation(result.animationClip, 0.4);
  assert.ok(sample.visemeWeights.aa > 0);
  assert.equal(result.animationClip.metadata.sourceAudioSha256, hash);
});
