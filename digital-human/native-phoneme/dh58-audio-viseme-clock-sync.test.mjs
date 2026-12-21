import test from "node:test";
import assert from "node:assert/strict";
import {
  createDH58Clock, anchorDH58Clock, pauseDH58Clock, resumeDH58Clock,
  seekDH58Clock, sampleDH58Clock, getDH58VisemeFrame
} from "./dh58-audio-viseme-clock-sync.mjs";

const timeline = {
  schema: "aivault.dh48.native-viseme-timeline.v1",
  durationSeconds: 4,
  sourceAudioSha256: "a".repeat(64),
  visemeTracks: [{
    channel: "PP",
    keyframes: [{ time: 0, weight: 0 }, { time: 1, weight: 1 }, { time: 2, weight: 0 }]
  }]
};
const sample = (audioTimeSeconds, monotonicTimeMs) => ({ audioTimeSeconds, monotonicTimeMs });

test("anchors clock and calculates output-latency-adjusted presentation time", () => {
  const clock = anchorDH58Clock(createDH58Clock({ outputLatencySeconds: 0.08 }), sample(1, 1000));
  const result = sampleDH58Clock(clock, sample(1.5, 1500), timeline);
  assert.equal(result.state, "IN_SYNC");
  assert.equal(result.presentationTimeSeconds, 1.42);
});

test("reanchors when audio and monotonic clocks drift beyond configured limit", () => {
  const clock = anchorDH58Clock(createDH58Clock({ maxDriftMs: 30 }), sample(1, 1000));
  const result = sampleDH58Clock(clock, sample(1.1, 1050), timeline);
  assert.equal(result.state, "REANCHORED_AFTER_DRIFT");
  assert.equal(result.discontinuityCount, 1);
});

test("pause and resume require fresh clock anchor", () => {
  const initial = anchorDH58Clock(createDH58Clock(), sample(1, 1000));
  const paused = pauseDH58Clock(initial, sample(1.4, 1400));
  assert.equal(paused.state, "PAUSED");
  const resumed = resumeDH58Clock(paused, sample(2, 3000));
  assert.equal(resumed.state, "PLAYING");
  assert.equal(resumed.anchorAudioTimeSeconds, 2);
});

test("seek increments discontinuity count and reanchors", () => {
  const initial = anchorDH58Clock(createDH58Clock(), sample(1, 1000));
  const sought = seekDH58Clock(initial, sample(3, 5000));
  assert.equal(sought.anchorAudioTimeSeconds, 3);
  assert.equal(sought.discontinuityCount, 1);
});

test("rejects stale or unanchored clock samples", () => {
  assert.throws(() => sampleDH58Clock(createDH58Clock(), sample(1, 1000), timeline), {
    code: "DH58_CLOCK_NOT_ANCHORED"
  });
});

test("rejects reversed monotonic time", () => {
  const clock = anchorDH58Clock(createDH58Clock(), sample(1, 1000));
  assert.throws(() => sampleDH58Clock(clock, sample(1.1, 900), timeline), {
    code: "DH58_MONOTONIC_CLOCK_REVERSED"
  });
});

test("interpolates viseme weights at presentation time", () => {
  const frame = getDH58VisemeFrame(timeline, 0.5);
  assert.equal(frame.channels.PP, 0.5);
});

test("clamps presentation time at timeline duration", () => {
  const clock = anchorDH58Clock(createDH58Clock(), sample(10, 1000));
  const result = sampleDH58Clock(clock, sample(20, 11000), timeline);
  assert.equal(result.presentationTimeSeconds, 4);
});

test("does not mutate the source timeline", () => {
  const before = JSON.stringify(timeline);
  getDH58VisemeFrame(timeline, 1.25);
  assert.equal(JSON.stringify(timeline), before);
});
