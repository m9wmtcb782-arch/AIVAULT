import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adaptMoveNetKeypoints, MOVENET_KEYPOINT_NAMES, HUMAN_SKELETON_EDGES,
  MOVENET_SINGLEPOSE_LIGHTNING,
} from '../digital-human/pose-contract.mjs';

const sha = 'a'.repeat(64);
function output() {
  const values = new Float32Array(17 * 3);
  for (let i = 0; i < 17; i++) {
    values[i * 3] = 0.25 + i * 0.01;     // y
    values[i * 3 + 1] = 0.1 + i * 0.02; // x
    values[i * 3 + 2] = 0.9;            // confidence
  }
  return values;
}
function adapt(values = output(), overrides = {}) {
  return adaptMoveNetKeypoints(values, {
    sourceWidth: 1000, sourceHeight: 800, sourceImageSha256: sha, ...overrides,
  });
}

test('exports the stable 17-point MoveNet vocabulary and skeleton topology', () => {
  assert.equal(MOVENET_KEYPOINT_NAMES.length, 17);
  assert.equal(MOVENET_KEYPOINT_NAMES[5], 'left_shoulder');
  assert.equal(MOVENET_KEYPOINT_NAMES[16], 'right_ankle');
  assert.ok(HUMAN_SKELETON_EDGES.some(([a, b]) => a === 5 && b === 7));
});

test('adapts [y,x,confidence] into normalized x/y and source pixel coordinates', () => {
  const result = adapt();
  assert.equal(result.contractVersion, 'aivault-human-pose-v1');
  assert.equal(result.keypoints.length, 17);
  assert.ok(Math.abs(result.keypoints[0].x - 0.1) < 1e-6);
  assert.ok(Math.abs(result.keypoints[0].y - 0.25) < 1e-6);
  assert.ok(Math.abs(result.keypoints[0].pixelX - 100) < 1e-4);
  assert.ok(Math.abs(result.keypoints[0].pixelY - 200) < 1e-4);
  assert.equal(result.detectedKeypointCount, 17);
  assert.equal(result.inferencePerformedByAdapter, false);
});

test('marks low-confidence joints without deleting their coordinates', () => {
  const values = output();
  values[2] = 0.1;
  const result = adapt(values);
  assert.equal(result.keypoints[0].visible, false);
  assert.deepEqual(result.lowConfidence, ['nose']);
  assert.equal(result.keypoints.length, 17);
  assert.equal(result.detectedKeypointCount, 16);
});

test('rejects wrong output tensor shape and length', () => {
  assert.throws(() => adapt(output(), { outputDims: [1, 17, 3] }), /維度/);
  assert.throws(() => adaptMoveNetKeypoints(new Float32Array(50), {
    sourceWidth: 100, sourceHeight: 100, sourceImageSha256: sha,
  }), /長度/);
});

test('rejects non-finite and out-of-range keypoint data', () => {
  const nan = output(); nan[0] = Number.NaN;
  assert.throws(() => adapt(nan), /非有限/);
  const outside = output(); outside[1] = 1.2;
  assert.throws(() => adapt(outside), /座標超出/);
  const confidence = output(); confidence[2] = -0.1;
  assert.throws(() => adapt(confidence), /信心值/);
});

test('rejects invalid source metadata and model artifact hash', () => {
  assert.throws(() => adapt(output(), { sourceWidth: 0 }), /尺寸/);
  assert.throws(() => adapt(output(), { sourceImageSha256: 'bad' }), /SHA-256/);
  assert.throws(() => adapt(output(), { modelArtifactSha256: 'b'.repeat(64) }), /模型 SHA-256/);
});

test('rejects invalid confidence thresholds', () => {
  assert.throws(() => adapt(output(), { confidenceThreshold: 1.1 }), /門檻/);
});

test('pins a known Apache-2.0 ONNX candidate without claiming runtime verification', () => {
  assert.equal(MOVENET_SINGLEPOSE_LIGHTNING.license, 'Apache-2.0');
  assert.equal(MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256, '1ad4f8d6c2f776a9967db3993c9ca740bc350104f9d37c151dc183fc29a464ad');
  assert.equal(MOVENET_SINGLEPOSE_LIGHTNING.status, 'CANDIDATE_NOT_RUNTIME_VERIFIED');
});
