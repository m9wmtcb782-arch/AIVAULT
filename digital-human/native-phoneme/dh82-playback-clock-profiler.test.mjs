import test from "node:test";
import assert from "node:assert/strict";
import { createDH82PlaybackClockProfiler } from "./dh82-playback-clock-profiler.mjs";

const AUDIO = "a".repeat(64);
const GLB = "b".repeat(64);
const MODEL = "c".repeat(40);

test("reports audio-animation drift and frame cadence within configured thresholds", () => {
  const profiler = createDH82PlaybackClockProfiler({
    targetFrameRate: 60, maxClockDriftMs: 10, maxFrameIntervalMs: 20
  });
  profiler.record({ audioTimeSeconds: 0, animationTimeSeconds: 0, wallTimeMs: 0 });
  profiler.record({ audioTimeSeconds: 0.0167, animationTimeSeconds: 0.016, wallTimeMs: 16.7 });
  profiler.record({ audioTimeSeconds: 0.0334, animationTimeSeconds: 0.032, wallTimeMs: 33.4 });
  const summary = profiler.summary();
  assert.equal(summary.sampleCount, 3);
  assert.equal(summary.status, "WITHIN_CONFIGURED_THRESHOLDS");
  assert.ok(summary.clockDriftP95AbsMs <= 10);
  assert.ok(Math.abs(summary.meanFps - 60) < 1);
  assert.equal(summary.estimatedDroppedFrames, 0);
});

test("flags long frame gaps and estimates dropped frames without claiming exact GPU drops", () => {
  const profiler = createDH82PlaybackClockProfiler({
    targetFrameRate: 60, maxClockDriftMs: 40, maxFrameIntervalMs: 25
  });
  profiler.record({ audioTimeSeconds: 0, animationTimeSeconds: 0, wallTimeMs: 0 });
  profiler.record({ audioTimeSeconds: 0.016, animationTimeSeconds: 0.016, wallTimeMs: 16.7 });
  profiler.record({ audioTimeSeconds: 0.1, animationTimeSeconds: 0.1, wallTimeMs: 100 });
  const summary = profiler.summary();
  assert.equal(summary.status, "REQUIRES_REVIEW");
  assert.equal(summary.estimatedDroppedFrames, 4);
  assert.ok(summary.frameIntervalP95Ms > 25);
});

test("markDiscontinuity resets frame interval across an intentional seek", () => {
  const profiler = createDH82PlaybackClockProfiler();
  profiler.record({ audioTimeSeconds: 1, animationTimeSeconds: 1, wallTimeMs: 100 });
  assert.equal(profiler.markDiscontinuity(), 1);
  profiler.record({ audioTimeSeconds: 0.25, animationTimeSeconds: 0.25, wallTimeMs: 500 });
  profiler.record({ audioTimeSeconds: 0.266, animationTimeSeconds: 0.266, wallTimeMs: 516.7 });
  const summary = profiler.summary();
  assert.equal(summary.discontinuityCount, 1);
  assert.equal(summary.sampleCount, 3);
  assert.ok(Math.abs(summary.frameIntervalP50Ms - 16.7) < 1e-9);
});

test("rejects backward audio time unless the caller marks a seek discontinuity", () => {
  const profiler = createDH82PlaybackClockProfiler();
  profiler.record({ audioTimeSeconds: 0.5, animationTimeSeconds: 0.5, wallTimeMs: 100 });
  assert.throws(
    () => profiler.record({ audioTimeSeconds: 0.2, animationTimeSeconds: 0.2, wallTimeMs: 120 }),
    /DH82_AUDIO_TIME_WENT_BACKWARDS_USE_DISCONTINUITY/
  );
});

test("bounds sample memory and marks a truncated report for review", () => {
  const profiler = createDH82PlaybackClockProfiler({ maxSamples: 2 });
  profiler.record({ audioTimeSeconds: 0, animationTimeSeconds: 0, wallTimeMs: 0 });
  profiler.record({ audioTimeSeconds: 0.016, animationTimeSeconds: 0.016, wallTimeMs: 16 });
  profiler.record({ audioTimeSeconds: 0.032, animationTimeSeconds: 0.032, wallTimeMs: 32 });
  const summary = profiler.summary();
  assert.equal(summary.sampleCount, 2);
  assert.equal(summary.totalSamples, 3);
  assert.equal(summary.truncated, true);
  assert.equal(summary.status, "REQUIRES_REVIEW");
});

test("requires enough frame intervals before reporting configured-threshold status", () => {
  const profiler = createDH82PlaybackClockProfiler();
  profiler.record({ audioTimeSeconds: 0, animationTimeSeconds: 0, wallTimeMs: 0 });
  profiler.markDiscontinuity();
  profiler.record({ audioTimeSeconds: 0.5, animationTimeSeconds: 0.5, wallTimeMs: 500 });
  assert.equal(profiler.summary().status, "INSUFFICIENT_SAMPLES");
});

test("exports provenance-bound timing report without upload or persistence", () => {
  const profiler = createDH82PlaybackClockProfiler();
  profiler.record({ audioTimeSeconds: 0, animationTimeSeconds: 0, wallTimeMs: 0 });
  profiler.record({ audioTimeSeconds: 0.016, animationTimeSeconds: 0.016, wallTimeMs: 16 });
  const report = profiler.exportReport({
    sourceAudioSha256: AUDIO,
    exportedGlbSha256: GLB,
    modelSourceGitBlobSha1: MODEL,
    recordedAt: "2026-12-21T04:00:00.000Z"
  });
  assert.equal(report.schema, "aivault.dh82.playback-clock-profile.v1");
  assert.equal(report.sourceAudioSha256, AUDIO);
  assert.equal(report.exportedGlbSha256, GLB);
  assert.equal(report.modelSourceGitBlobSha1, MODEL);
  assert.equal(report.summary.status, "WITHIN_CONFIGURED_THRESHOLDS");
  assert.equal(report.uploaded, false);
  assert.equal(report.persisted, false);
  assert.equal(report.samples.length, 2);
});

test("requires audio and exported GLB hashes when exporting a report", () => {
  const profiler = createDH82PlaybackClockProfiler();
  assert.throws(() => profiler.exportReport({ exportedGlbSha256: GLB }), /DH82_SOURCE_AUDIO_SHA256_REQUIRED/);
  assert.throws(() => profiler.exportReport({ sourceAudioSha256: AUDIO }), /DH82_EXPORTED_GLB_SHA256_REQUIRED/);
  assert.throws(() => profiler.exportReport({
    sourceAudioSha256: AUDIO, exportedGlbSha256: GLB, modelSourceGitBlobSha1: "bad"
  }), /DH82_MODEL_SOURCE_GIT_BLOB_SHA1_INVALID/);
});

test("reset clears samples, discontinuities, dropped-frame estimate and truncation", () => {
  const profiler = createDH82PlaybackClockProfiler({ maxSamples: 2 });
  profiler.record({ audioTimeSeconds: 0, animationTimeSeconds: 0, wallTimeMs: 0 });
  profiler.record({ audioTimeSeconds: 0.1, animationTimeSeconds: 0.1, wallTimeMs: 100 });
  profiler.markDiscontinuity();
  profiler.record({ audioTimeSeconds: 0.2, animationTimeSeconds: 0.2, wallTimeMs: 200 });
  profiler.reset();
  assert.equal(profiler.summary().sampleCount, 0);
  assert.equal(profiler.summary().totalSamples, 0);
  assert.equal(profiler.summary().discontinuityCount, 0);
  assert.equal(profiler.summary().truncated, false);
  assert.equal(profiler.summary().estimatedDroppedFrames, 0);
});

test("rejects invalid sample clocks and configuration", () => {
  assert.throws(() => createDH82PlaybackClockProfiler({ targetFrameRate: 0 }), /DH82_TARGET_FRAME_RATE_INVALID/);
  assert.throws(() => createDH82PlaybackClockProfiler({ maxSamples: 1 }), /DH82_MAX_SAMPLES_INVALID/);
  const profiler = createDH82PlaybackClockProfiler();
  assert.throws(() => profiler.record({ audioTimeSeconds: -1, animationTimeSeconds: 0, wallTimeMs: 0 }),
    /DH82_SAMPLE_TIME_INVALID/);
  profiler.record({ audioTimeSeconds: 0, animationTimeSeconds: 0, wallTimeMs: 1 });
  assert.throws(() => profiler.record({ audioTimeSeconds: 0.1, animationTimeSeconds: 0.1, wallTimeMs: 1 }),
    /DH82_WALL_CLOCK_NOT_MONOTONIC/);
});

test("does not expose mutable internal sample objects", () => {
  const profiler = createDH82PlaybackClockProfiler();
  const sample = profiler.record({ audioTimeSeconds: 0, animationTimeSeconds: 0, wallTimeMs: 0 });
  assert.equal(Object.isFrozen(sample), true);
  assert.throws(() => { sample.audioTimeSeconds = 999; }, TypeError);
  assert.equal(profiler.summary().sampleCount, 1);
});
