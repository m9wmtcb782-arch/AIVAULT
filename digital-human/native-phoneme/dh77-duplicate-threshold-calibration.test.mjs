import test from "node:test";
import assert from "node:assert/strict";
import { calibrateDh77DuplicateThreshold } from "./dh77-duplicate-threshold-calibration.mjs";

const calibrationPairs = [
  { pairId: "c-pos-1", duplicate: true, distance: 0.05, sourceGroupIds: ["perf-c1"] },
  { pairId: "c-pos-2", duplicate: true, distance: 0.10, sourceGroupIds: ["perf-c2"] },
  { pairId: "c-neg-1", duplicate: false, distance: 0.80, sourceGroupIds: ["perf-c3", "perf-c4"] },
  { pairId: "c-neg-2", duplicate: false, distance: 0.90, sourceGroupIds: ["perf-c5", "perf-c6"] }
];
const holdoutPairs = [
  { pairId: "h-pos-1", duplicate: true, distance: 0.08, sourceGroupIds: ["perf-h1"] },
  { pairId: "h-neg-1", duplicate: false, distance: 0.70, sourceGroupIds: ["perf-h2", "perf-h3"] }
];

test("selects threshold on calibration only and reports untouched holdout metrics", () => {
  const result = calibrateDh77DuplicateThreshold({
    calibrationPairs, holdoutPairs, minimumPrecision: 1
  });
  assert.equal(result.selectedThreshold, 0.1);
  assert.equal(result.calibration.metrics.truePositive, 2);
  assert.equal(result.calibration.metrics.falsePositive, 0);
  assert.equal(result.holdout.metrics.truePositive, 1);
  assert.equal(result.holdout.metrics.trueNegative, 1);
  assert.equal(result.holdout.metrics.falsePositive, 0);
  assert.equal(result.holdout.metrics.falseNegative, 0);
});

test("rejects overlapping source groups across calibration and holdout", () => {
  const holdout = structuredClone(holdoutPairs);
  holdout[0].sourceGroupIds = ["perf-c1"];
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs, holdoutPairs: holdout
  }), /SOURCE_GROUP_LEAKAGE/);
});

test("rejects pair IDs reused across splits", () => {
  const holdout = structuredClone(holdoutPairs);
  holdout[0].pairId = "c-pos-1";
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs, holdoutPairs: holdout
  }), /PAIR_ID_CROSSES_SPLITS/);
});

test("requires both positive and negative pairs in both splits", () => {
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs: calibrationPairs.filter(pair => !pair.duplicate),
    holdoutPairs
  }), /CALIBRATION_REQUIRES_BOTH_CLASSES/);
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs,
    holdoutPairs: holdoutPairs.filter(pair => pair.duplicate)
  }), /HOLDOUT_REQUIRES_BOTH_CLASSES/);
});

test("does not select a threshold that violates minimum precision", () => {
  const mixed = [
    { pairId: "p1", duplicate: true, distance: 0.1, sourceGroupIds: ["p1"] },
    { pairId: "p2", duplicate: true, distance: 0.2, sourceGroupIds: ["p2"] },
    { pairId: "n1", duplicate: false, distance: 0.05, sourceGroupIds: ["n1a", "n1b"] },
    { pairId: "n2", duplicate: false, distance: 0.3, sourceGroupIds: ["n2a", "n2b"] }
  ];
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs: mixed,
    holdoutPairs,
    minimumPrecision: 1
  }), /NO_THRESHOLD_MEETS_MINIMUM_PRECISION/);
});

test("rejects malformed labels, distances, and source-group structure", () => {
  const badLabel = structuredClone(calibrationPairs);
  badLabel[0].duplicate = "yes";
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs: badLabel, holdoutPairs
  }), /PAIR_LABEL_INVALID/);
  const badDistance = structuredClone(calibrationPairs);
  badDistance[0].distance = Number.NaN;
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs: badDistance, holdoutPairs
  }), /PAIR_DISTANCE_INVALID/);
  const badGroups = structuredClone(calibrationPairs);
  badGroups[0].sourceGroupIds = ["p", "q"];
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs: badGroups, holdoutPairs
  }), /SOURCE_GROUPS_INVALID/);
});

test("requires valid precision and unique pair IDs", () => {
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs, holdoutPairs, minimumPrecision: 0
  }), /MINIMUM_PRECISION_INVALID/);
  const duplicateIds = structuredClone(calibrationPairs);
  duplicateIds[1].pairId = duplicateIds[0].pairId;
  assert.throws(() => calibrateDh77DuplicateThreshold({
    calibrationPairs: duplicateIds, holdoutPairs
  }), /PAIR_ID_DUPLICATE/);
});

test("rejects exact SHA-256 review cases from DTW threshold calibration",()=>{
 const calibration=structuredClone(calibrationPairs);
 calibration[0]={...calibration[0],candidateKind:"EXACT_SOURCE_HASH_MATCH"};
 assert.throws(()=>calibrateDh77DuplicateThreshold({calibrationPairs:calibration,holdoutPairs}),/EXACT_HASH_PAIR_EXCLUDED_FROM_DTW_CALIBRATION/);
});
