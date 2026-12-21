import test from "node:test";
import assert from "node:assert/strict";
import { createDH58AudioClockSync } from "./dh58-audio-clock-sync.mjs";
import { createDH57MorphTargetBinding } from "./dh57-morph-target-binding.mjs";

const sha = "f".repeat(64);
function setup() {
  const audioClock = { currentTime: 0, playbackRate: 1, paused: true, ended: false };
  const timeline = {
    durationMs: 1000, frameCount: 4, sourceAudioSha256: sha,
    frames: [
      { frameIndex: 0, timeMs: 0, controls: { jawOpen: 0 } },
      { frameIndex: 1, timeMs: 250, controls: { jawOpen: 0.25 } },
      { frameIndex: 2, timeMs: 500, controls: { jawOpen: 0.5 } },
      { frameIndex: 3, timeMs: 750, controls: { jawOpen: 0.75 } }
    ]
  };
  const applied = [];
  const sync = createDH58AudioClockSync({
    audioClock, timeline, expectedSourceAudioSha256: sha,
    applyFrame: frame => { applied.push(frame.frameIndex); return { accepted: frame.frameIndex }; }
  });
  return { audioClock, timeline, applied, sync };
}

test("selects frame zero and applies only when frame changes", () => {
  const { sync, applied } = setup();
  const first = sync.sample();
  assert.equal(first.frameIndex, 0);
  assert.equal(first.applied, true);
  assert.equal(sync.sample().applied, false);
  assert.deepEqual(applied, [0]);
});

test("maps media currentTime to latest due facial frame", () => {
  const { audioClock, sync } = setup();
  audioClock.currentTime = 0.61;
  const sample = sync.sample();
  assert.equal(sample.frameIndex, 2);
  assert.equal(sample.frameTimeMs, 500);
  assert.equal(sample.driftMs, 110);
});

test("supports seeking backward and forward without monotonic-clock assumptions", () => {
  const { audioClock, sync, applied } = setup();
  audioClock.currentTime = 0.8; sync.sample();
  audioClock.currentTime = 0.3; sync.sample();
  audioClock.currentTime = 0.55; sync.sample();
  assert.deepEqual(applied, [0, 3, 1, 2]);
});

test("does not reapply unchanged frame while playback clock advances", () => {
  const { audioClock, sync, applied } = setup();
  audioClock.currentTime = 0.02; sync.sample();
  audioClock.currentTime = 0.1; sync.sample();
  audioClock.currentTime = 0.24; sync.sample();
  assert.deepEqual(applied, [0]);
});

test("force option reapplies current frame for renderer recovery", () => {
  const { sync, applied } = setup();
  sync.sample();
  const result = sync.sample({ force: true });
  assert.equal(result.applied, true);
  assert.deepEqual(applied, [0, 0]);
});

test("clamps beyond-end playback clock to final timeline frame", () => {
  const { audioClock, sync } = setup();
  audioClock.currentTime = 3;
  const result = sync.sample();
  assert.equal(result.frameIndex, 3);
  assert.equal(result.atTimelineEnd, true);
  assert.equal(result.timeMs, 1000);
});

test("reports paused, ended and playback-rate state without controlling media", () => {
  const { audioClock, sync } = setup();
  audioClock.paused = false;
  audioClock.playbackRate = 1.5;
  const result = sync.sample();
  assert.equal(result.paused, false);
  assert.equal(result.playbackRate, 1.5);
  audioClock.ended = true;
  assert.equal(sync.sample().ended, true);
});

test("rejects mismatched source audio provenance", () => {
  const cfg = setup();
  assert.throws(() => createDH58AudioClockSync({
    audioClock: cfg.audioClock, timeline: cfg.timeline,
    expectedSourceAudioSha256: "a".repeat(64), applyFrame() {}
  }), /SOURCE_AUDIO_HASH_MISMATCH/);
});

test("rejects invalid audio clock and malformed frame timeline", () => {
  const cfg = setup();
  cfg.audioClock.currentTime = NaN;
  assert.throws(() => cfg.sync.sample(), /AUDIO_CLOCK_TIME_INVALID/);
  const malformed = setup();
  malformed.timeline.frames[1].frameIndex = 8;
  assert.throws(() => createDH58AudioClockSync({
    audioClock: malformed.audioClock, timeline: malformed.timeline,
    expectedSourceAudioSha256: sha, applyFrame() {}
  }), /FRAME_INVALID/);
});

test("validates playback rate and supports reset", () => {
  const { audioClock, sync, applied } = setup();
  sync.sample();
  audioClock.playbackRate = 0;
  assert.throws(() => sync.sample(), /PLAYBACK_RATE_INVALID/);
  audioClock.playbackRate = 1;
  sync.reset();
  sync.sample();
  assert.deepEqual(applied, [0, 0]);
});

test("propagates renderer failure without marking frame as applied", () => {
  const audioClock = { currentTime: 0, playbackRate: 1 };
  const timeline = setup().timeline;
  const sync = createDH58AudioClockSync({ audioClock, timeline,
    expectedSourceAudioSha256: sha, applyFrame() { throw new Error("renderer failed"); } });
  assert.throws(() => sync.sample(), /renderer failed/);
  assert.equal(sync.getStatus().lastFrameIndex, null);
  assert.equal(sync.getStatus().appliedFrames, 0);
});

test("integrates audio clock frames with DH-57 morph target writes", () => {
  const { audioClock, timeline } = setup();
  const face = { morphTargetDictionary: { jawOpen: 0 }, morphTargetInfluences: [0] };
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "face", mesh: face,
    controls: { jawOpen: "jawOpen" } }] });
  const sync = createDH58AudioClockSync({
    audioClock, timeline, expectedSourceAudioSha256: sha,
    applyFrame: frame => binding.apply(frame)
  });
  audioClock.currentTime = 0.52;
  const result = sync.sample();
  assert.equal(result.frameIndex, 2);
  assert.equal(face.morphTargetInfluences[0], 0.5);
  assert.equal(result.application.appliedMorphs, 1);
});

test("disposes without mutating the media element", () => {
  const { audioClock, sync } = setup();
  const before = { ...audioClock };
  sync.dispose();
  assert.deepEqual(audioClock, before);
  assert.throws(() => sync.sample(), /SYNC_DISPOSED/);
});
