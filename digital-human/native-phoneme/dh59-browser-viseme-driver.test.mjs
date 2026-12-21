import test from "node:test";
import assert from "node:assert/strict";
import { createDH59BrowserVisemeDriver } from "./dh59-browser-viseme-driver.mjs";

const hash = "b".repeat(64);
const reviewed = () => ({
  schema: "aivault.dh56.reviewed-viseme-timeline.v1",
  timeline: {
    schema: "aivault.dh48.native-viseme-timeline.v1",
    durationSeconds: 2,
    sourceAudioSha256: hash,
    visemeTracks: [{
      channel: "PP",
      keyframes: [{ time: 0, weight: 0 }, { time: 0.5, weight: 1 }, { time: 1, weight: 0 }, { time: 2, weight: 0 }]
    }],
    phones: [{ phone: "m", viseme: "PP", startSeconds: 0.1, endSeconds: 1 }]
  },
  reviewedPhones: [{ phone: "m", startMs: 100, endMs: 1000 }],
  reviewProvenance: { sourceAudioSha256: hash, reviewBatchId: "review-59" }
});
const sample = (audioTimeSeconds, monotonicTimeMs) => ({ audioTimeSeconds, monotonicTimeMs });

test("drives renderer with audio-clock-aligned viseme channels", () => {
  const received = [];
  const driver = createDH59BrowserVisemeDriver(reviewed(), {
    applyVisemeChannels: (channels, metadata) => received.push({ channels, metadata })
  });
  driver.start(sample(0, 1000));
  const frame = driver.tick(sample(0.5, 1500));
  assert.equal(frame.state, "IN_SYNC");
  assert.equal(frame.channels.PP, 1);
  assert.equal(received[0].metadata.reviewBatchId, "review-59");
  assert.equal(received[0].metadata.frameNumber, 1);
});

test("reports clock discontinuity to renderer", () => {
  let discontinuities = 0;
  const driver = createDH59BrowserVisemeDriver(reviewed(), {
    applyVisemeChannels() {},
    onClockDiscontinuity() { discontinuities++; }
  }, { clockOptions: { maxDriftMs: 10 } });
  driver.start(sample(0, 1000));
  const result = driver.tick(sample(0.1, 1020));
  assert.equal(result.state, "REANCHORED_AFTER_DRIFT");
  assert.equal(discontinuities, 1);
});

test("pause blocks ticks and resume establishes a fresh anchor", () => {
  const driver = createDH59BrowserVisemeDriver(reviewed(), { applyVisemeChannels() {} });
  driver.start(sample(0, 1000));
  driver.pause(sample(0.4, 1400));
  assert.throws(() => driver.tick(sample(0.5, 1500)), { code: "DH59_DRIVER_NOT_PLAYING" });
  driver.start(sample(1, 3000));
  assert.equal(driver.tick(sample(1.1, 3100)).state, "IN_SYNC");
});

test("seek reanchors and playback resumes", () => {
  const driver = createDH59BrowserVisemeDriver(reviewed(), { applyVisemeChannels() {} });
  driver.start(sample(0, 1000));
  const seek = driver.seek(sample(1.2, 3000));
  assert.equal(seek.discontinuityCount, 1);
  assert.equal(driver.tick(sample(1.3, 3100)).state, "IN_SYNC");
});

test("dispose resets visemes and rejects future activity", () => {
  let reset;
  const driver = createDH59BrowserVisemeDriver(reviewed(), {
    applyVisemeChannels() {},
    resetVisemes(channels) { reset = channels; }
  });
  driver.start(sample(0, 1000));
  assert.equal(driver.dispose().state, "DISPOSED");
  assert.equal(reset.PP, 0);
  assert.throws(() => driver.tick(sample(0.1, 1100)), { code: "DH59_DRIVER_DISPOSED" });
});

test("rejects non-reviewed timeline provenance", () => {
  const input = reviewed();
  input.reviewProvenance.sourceAudioSha256 = "c".repeat(64);
  assert.throws(() => createDH59BrowserVisemeDriver(input, { applyVisemeChannels() {} }), {
    code: "DH59_REVIEWED_TIMELINE_REQUIRED"
  });
});

test("requires a renderer callback", () => {
  assert.throws(() => createDH59BrowserVisemeDriver(reviewed(), {}), {
    code: "DH59_RENDERER_ADAPTER_REQUIRED"
  });
});

test("does not mutate reviewed timeline", () => {
  const input = reviewed();
  const before = JSON.stringify(input);
  const driver = createDH59BrowserVisemeDriver(input, { applyVisemeChannels() {} });
  driver.start(sample(0, 1000));
  driver.tick(sample(0.2, 1200));
  assert.equal(JSON.stringify(input), before);
});
