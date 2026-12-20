import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSegmentationResult, HUMAN_SEGMENTATION_LABELS } from '../digital-human/segmentation-contract.mjs';
const sha = 'a'.repeat(64);
function valid(overrides = {}) {
  return { width: 2, height: 2, labels: new Uint8Array([0, 1, 2, 3]), sourceImageSha256: sha,
    model: { id: 'example-human-parser', version: '1.0.0', status: 'MODEL_INFERENCE' }, ...overrides };
}
test('validates a model-produced mask and reports class counts', () => {
  const result = validateSegmentationResult(valid(), { expectedWidth: 2, expectedHeight: 2, expectedSourceSha256: sha });
  assert.equal(result.contractVersion, 'aivault-human-segmentation-v1');
  assert.equal(result.foregroundPixels, 3);
  assert.equal(result.labelCounts.skin, 1);
  assert.equal(result.labelCounts.hair, 1);
  assert.equal(result.inferencePerformedByValidator, false);
});
test('exports the stable semantic label vocabulary', () => {
  assert.equal(HUMAN_SEGMENTATION_LABELS[0], 'background');
  assert.equal(HUMAN_SEGMENTATION_LABELS[7], 'uncertain_foreground');
});
test('rejects invalid dimensions and pixel budget overflow', () => {
  assert.throws(() => validateSegmentationResult(valid({ width: 0 })), /尺寸/);
  assert.throws(() => validateSegmentationResult(valid(), { maxPixels: 3 }), /超出限制/);
});
test('rejects mask length mismatch and unsupported label IDs', () => {
  assert.throws(() => validateSegmentationResult(valid({ labels: new Uint8Array(3) })), /長度/);
  assert.throws(() => validateSegmentationResult(valid({ labels: new Uint8Array([0, 1, 2, 99]) })), /未定義標籤/);
});
test('binds the result to the exact source image hash', () => {
  assert.throws(() => validateSegmentationResult(valid(), { expectedSourceSha256: 'b'.repeat(64) }), /不一致/);
  assert.throws(() => validateSegmentationResult(valid({ sourceImageSha256: 'not-a-hash' })), /SHA-256/);
});
test('requires provenance identifying a model inference', () => {
  assert.throws(() => validateSegmentationResult(valid({ model: { id: 'x', version: '1', status: 'DEMO' } })), /實際模型推論/);
  assert.throws(() => validateSegmentationResult(valid({ model: null })), /模型 ID/);
});
test('validates optional per-pixel confidence values', () => {
  const result = validateSegmentationResult(valid({ confidence: new Float32Array([0, 0.5, 0.9, 1]) }), { requireConfidence: true });
  assert.equal(result.confidenceProvided, true);
  assert.throws(() => validateSegmentationResult(valid({ confidence: new Float32Array([0, 0.5, 1.2, 1]) })), /信心值不在/);
  assert.throws(() => validateSegmentationResult(valid(), { requireConfidence: true }), /要求逐像素/);
});
test('rejects confidence maps with the wrong shape or type', () => {
  assert.throws(() => validateSegmentationResult(valid({ confidence: [0, 0, 0, 0] })), /Float32Array/);
  assert.throws(() => validateSegmentationResult(valid({ confidence: new Float32Array(3) })), /等長/);
});
