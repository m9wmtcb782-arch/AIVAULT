import test from "node:test";
import assert from "node:assert/strict";
import { decodeDH48Sequence } from "./dh48-phone-sequence-decoder.mjs";

const audioHash = "a".repeat(64);
function fixture(labels, confidences = [], centers = null) {
  const hopMs = 10;
  const frames = labels.map((_, i) => ({ centerMs: centers?.[i] ?? 5 + i * hopMs }));
  const predictions = labels.map((label, i) => ({
    frameIndex: i, centerMs: frames[i].centerMs, label,
    confidence: confidences[i] ?? 0.9
  }));
  return {
    inference: { schema: "aivault.dh46.acoustic-inference.v1", frames: predictions },
    acoustic: { durationMs: Math.max(20, (frames.at(-1)?.centerMs ?? 15) + 5), hopMs,
      sourceAudioSha256: audioHash, frames }
  };
}

test("collapses consecutive frame labels and derives boundaries from measured centers", () => {
  const f = fixture(["n", "n", "i3", "i3"]);
  const result = decodeDH48Sequence(f.inference, f.acoustic, { modelSha256: "b".repeat(64) });
  assert.deepEqual(result.segments.map(x => [x.label, x.startMs, x.endMs, x.frameCount]), [
    ["n", 0, 20, 2], ["i3", 20, 40, 2]
  ]);
  assert.equal(result.sourceAudioSha256, audioHash);
  assert.equal(result.modelSha256, "b".repeat(64));
});

test("preserves pauses and repeated phones as separate time-ordered runs", () => {
  const f = fixture(["a", "a", "sil", "sil", "a", "a"]);
  const result = decodeDH48Sequence(f.inference, f.acoustic);
  assert.deepEqual(result.segments.map(x => [x.type, x.label]), [
    ["phone", "a"], ["pause", "sil"], ["phone", "a"]
  ]);
  assert.equal(result.pauseCount, 1);
  assert.ok(result.segments[1].startMs < result.segments[2].startMs);
});

test("retains low-confidence frames as review segments instead of forcing labels", () => {
  const f = fixture(["n", "n", "i3"], [0.9, 0.2, 0.95]);
  const result = decodeDH48Sequence(f.inference, f.acoustic, { minConfidence: 0.5 });
  assert.equal(result.segments[1].label, "REQUIRES_REVIEW");
  assert.equal(result.segments[1].candidateLabel, "n");
  assert.equal(result.segments[1].status, "REQUIRES_REVIEW");
});

test("does not discard short isolated spikes; marks them for review", () => {
  const f = fixture(["a", "a", "x", "a", "a"]);
  const result = decodeDH48Sequence(f.inference, f.acoustic, { minSegmentMs: 15 });
  assert.equal(result.segments[1].label, "x");
  assert.equal(result.segments[1].status, "REQUIRES_REVIEW");
});

test("splits discontinuous frame timelines without filling the missing interval", () => {
  const f = fixture(["a", "a", "a"], [0.9, 0.9, 0.9], [5, 15, 45]);
  const result = decodeDH48Sequence(f.inference, f.acoustic);
  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[0].endMs, 20);
  assert.equal(result.segments[1].startMs, 40);
});

test("clips segment boundaries to the source audio duration", () => {
  const f = fixture(["a", "a"], [0.9, 0.9], [3, 9]);
  f.acoustic.durationMs = 10;
  const result = decodeDH48Sequence(f.inference, f.acoustic);
  assert.equal(result.segments[0].startMs, 0);
  assert.equal(result.segments[0].endMs, 10);
});

test("validates source hash, model hash, frame alignment and thresholds", () => {
  const f = fixture(["a"]);
  assert.throws(() => decodeDH48Sequence(f.inference, f.acoustic, { sourceAudioSha256: "bad" }), /SOURCE_AUDIO_SHA256_INVALID/);
  assert.throws(() => decodeDH48Sequence(f.inference, f.acoustic, { modelSha256: "bad" }), /MODEL_SHA256_INVALID/);
  assert.throws(() => decodeDH48Sequence(f.inference, f.acoustic, { minConfidence: 2 }), /MIN_CONFIDENCE_INVALID/);
  const mismatch = structuredClone(f.inference); mismatch.frames[0].centerMs++;
  assert.throws(() => decodeDH48Sequence(mismatch, f.acoustic), /PREDICTION_INVALID/);
});

test("returns a stable empty result for empty frame inference", () => {
  const result = decodeDH48Sequence({ schema: "aivault.dh46.acoustic-inference.v1", frames: [] },
    { durationMs: 100, hopMs: 10, frames: [] });
  assert.equal(result.status, "NO_FRAMES");
  assert.deepEqual(result.segments, []);
});
