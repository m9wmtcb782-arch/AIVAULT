import test from "node:test";
import assert from "node:assert/strict";
import { smoothVisemeAnimationClip } from "./dh58-viseme-smoothing.mjs";
import { createHumanAnimationClip } from "../animation-core.mjs";

function clip() {
  return {
    version: "aivault-human-animation-v1",
    durationSeconds: 1,
    loop: false,
    jointTracks: [],
    faceTracks: [{ channel: "browInnerUp", keyframes: [
      { time: 0, weight: 0 }, { time: 1, weight: 0.2 }
    ] }],
    visemeTracks: [{ channel: "aa", keyframes: [
      { time: 0, weight: 0 },
      { time: 0.1, weight: 0.5 },
      { time: 0.2, weight: 0.9 },
      { time: 0.3, weight: 0.2 },
      { time: 0.4, weight: 0.9 },
      { time: 0.5, weight: 0.5 },
      { time: 1, weight: 0 }
    ] }],
    sourceAudioSha256: "a".repeat(64)
  };
}
test("reduces interior positive-weight jitter and keeps output DH-18 compatible", () => {
  const result = smoothVisemeAnimationClip(clip(), { sampleRateHz: 30 });
  assert.ok(result.diagnostics.changedFrames > 0);
  assert.equal(result.animationClip.visemeTracks[0].channel, "aa");
  assert.equal(result.animationClip.faceTracks[0].channel, "browInnerUp");
});
test("preserves silence and the original viseme onset/offset boundaries", () => {
  const result = smoothVisemeAnimationClip(clip(), { sampleRateHz: 30 });
  const keys = result.animationClip.visemeTracks[0].keyframes;
  assert.equal(keys.find(k => k.time === 0).weight, 0);
  assert.equal(keys.find(k => k.time === 1).weight, 0);
  assert.ok(keys.some(k => Math.abs(k.time - (1 / 30)) < 1e-5 && k.weight > 0));
});
test("protected articulation intervals prevent local smoothing", () => {
  const source = clip();
  const result = smoothVisemeAnimationClip(source, {
    sampleRateHz: 30,
    protectedIntervals: [{ startMs: 180, endMs: 420, reason: "plosive articulation" }]
  });
  const before = smoothVisemeAnimationClip(source, { sampleRateHz: 30 });
  const time = 0.2;
  const protectedWeight = result.animationClip.visemeTracks[0].keyframes.find(k => k.time === time).weight;
  const smoothedWeight = before.animationClip.visemeTracks[0].keyframes.find(k => k.time === time).weight;
  assert.notEqual(protectedWeight, smoothedWeight);
});
test("does not mutate source clip and keeps weights within bounds", () => {
  const source = clip();
  const original = source.visemeTracks[0].keyframes[3].weight;
  const result = smoothVisemeAnimationClip(source);
  assert.equal(source.visemeTracks[0].keyframes[3].weight, original);
  assert.ok(result.animationClip.visemeTracks[0].keyframes.every(k => k.weight >= 0 && k.weight <= 1));
});
test("rejects invalid clip, protected interval, and unsafe filter settings", () => {
  assert.throws(() => smoothVisemeAnimationClip({}), /DH18_ANIMATION_CLIP_REQUIRED/);
  assert.throws(() => smoothVisemeAnimationClip(clip(), {
    protectedIntervals: [{ startMs: 500, endMs: 400, reason: "bad" }]
  }), /PROTECTED_INTERVAL_INVALID/);
  assert.throws(() => smoothVisemeAnimationClip(clip(), { smoothingStrength: 0.8 }), /SMOOTHING_STRENGTH_INVALID/);
});

test("preserves source audio hash when consuming an already-built DH-18 clip", () => {
  const built = createHumanAnimationClip(clip());
  const result = smoothVisemeAnimationClip(built);
  assert.equal(result.animationClip.metadata.sourceAudioSha256, "a".repeat(64));
});
