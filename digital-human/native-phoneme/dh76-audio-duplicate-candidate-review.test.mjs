import test from "node:test";
import assert from "node:assert/strict";
import { reviewDh76AudioDuplicateCandidate } from "./dh76-audio-duplicate-candidate-review.mjs";

const hash = character => character.repeat(64);
function makeSample(sampleId, speakerId, sourceAudioSha256, transform = value => value) {
  const frames = Array.from({ length: 24 }, (_, t) => {
    const values = [
      Math.sin(t * 0.21) + 0.03 * t,
      Math.cos(t * 0.13) + 0.002 * t * t,
      Math.sin(t * 0.071 + 0.5) + Math.cos(t * 0.037),
      Math.cos(t * 0.17 + 0.2) - 0.01 * t
    ];
    return { features: values.map((value, d) =>
      transform(value, d)) };
  });
  return {
    sampleId, speakerId, sourceAudioSha256,
    featureSpec: { type: "LOG_MEL", dimension: 4 },
    frames
  };
}

test("flags gain/offset transformed copies as human-review candidates", () => {
  const left = makeSample("left", "s1", hash("a"));
  const right = makeSample("right", "s2", hash("b"),
    (value, d) => value * (d + 2) + (d * 7));
  const result = reviewDh76AudioDuplicateCandidate({
    left, right, maxNormalizedDistance: 1e-8
  });
  assert.equal(result.status, "POTENTIAL_DUPLICATE_REQUIRES_HUMAN_REVIEW");
  assert.equal(result.reviewRequired, true);
  assert.equal(result.automaticRejection, false);
  assert.ok(result.distance <= 1e-8);
});

test("does not call a reversed feature sequence a candidate at a strict threshold", () => {
  const left = makeSample("left", "s1", hash("a"));
  const reversed = makeSample("reversed", "s2", hash("c"));
  reversed.frames.reverse();
  const result = reviewDh76AudioDuplicateCandidate({
    left, right: reversed, maxNormalizedDistance: 0.01
  });
  assert.equal(result.status, "NO_CANDIDATE_AT_SUPPLIED_THRESHOLD");
  assert.equal(result.reviewRequired, false);
});

test("reports byte-identical source hashes as an exact-hash review item", () => {
  const left = makeSample("left", "s1", hash("a"));
  const right = makeSample("right", "s1", hash("a"));
  const result = reviewDh76AudioDuplicateCandidate({
    left, right, maxNormalizedDistance: 0.2
  });
  assert.equal(result.status, "EXACT_SOURCE_HASH_MATCH");
  assert.equal(result.reviewRequired, true);
  assert.equal(result.automaticRejection, false);
});

test("does not mutate input feature sequences", () => {
  const left = makeSample("left", "s1", hash("a"));
  const right = makeSample("right", "s2", hash("b"));
  const before = JSON.stringify([left, right]);
  reviewDh76AudioDuplicateCandidate({
    left, right, maxNormalizedDistance: 0.1
  });
  assert.equal(JSON.stringify([left, right]), before);
});

test("requires an explicit finite review threshold", () => {
  const left = makeSample("left", "s1", hash("a"));
  const right = makeSample("right", "s2", hash("b"));
  assert.throws(() => reviewDh76AudioDuplicateCandidate({
    left, right
  }), /REVIEW_THRESHOLD_REQUIRED/);
  assert.throws(() => reviewDh76AudioDuplicateCandidate({
    left, right, maxNormalizedDistance: -1
  }), /REVIEW_THRESHOLD_REQUIRED/);
});

test("rejects incompatible feature dimensions and malformed hashes", () => {
  const left = makeSample("left", "s1", hash("a"));
  const right = makeSample("right", "s2", hash("b"));
  right.featureSpec.dimension = 3;
  assert.throws(() => reviewDh76AudioDuplicateCandidate({
    left, right, maxNormalizedDistance: 0.1
  }), /FEATURE_DIMENSION_MISMATCH/);
  right.featureSpec.dimension = 4;
  right.sourceAudioSha256 = "bad";
  assert.throws(() => reviewDh76AudioDuplicateCandidate({
    left, right, maxNormalizedDistance: 0.1
  }), /SOURCE_AUDIO_HASH_INVALID/);
});

test("rejects feature extraction metadata mismatch even when dimensions match", () => {
  const left = makeSample("left", "s1", hash("a"));
  const right = makeSample("right", "s2", hash("b"));
  right.featureSpec.melBins = 80;
  assert.throws(() => reviewDh76AudioDuplicateCandidate({
    left, right, maxNormalizedDistance: 0.1
  }), /FEATURE_CONTRACT_MISMATCH/);
});

test("rejects same sample identity and excessive pairwise compute", () => {
  const left = makeSample("same", "s1", hash("a"));
  const right = makeSample("same", "s2", hash("b"));
  assert.throws(() => reviewDh76AudioDuplicateCandidate({
    left, right, maxNormalizedDistance: 0.1
  }), /DISTINCT_SAMPLES_REQUIRED/);
  right.sampleId = "other";
  left.frames = Array.from({ length: 4000 }, () =>
    ({ features: Array(512).fill(0) }));
  right.frames = Array.from({ length: 4000 }, () =>
    ({ features: Array(512).fill(0) }));
  left.featureSpec.dimension = 512;
  right.featureSpec.dimension = 512;
  assert.throws(() => reviewDh76AudioDuplicateCandidate({
    left, right, maxNormalizedDistance: 0.1
  }), /PAIRWISE_COMPUTE_BUDGET_EXCEEDED/);
});
