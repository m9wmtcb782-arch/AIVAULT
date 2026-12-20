import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptMediaPipeMulticlassLogits, MEDIAPIPE_MULTICLASS_MODEL } from '../digital-human/mediapipe-multiclass-adapter.mjs';

const sha = 'a'.repeat(64);
const modelSha = MEDIAPIPE_MULTICLASS_MODEL.artifactSha256;
function logitsFor(classes) {
  const values = new Float32Array(classes.length * 6);
  classes.forEach((cls, pixel) => { values[pixel * 6 + cls] = 10; });
  return values;
}
test('maps all six model classes into AIVAULT semantic labels', () => {
  const result = adaptMediaPipeMulticlassLogits(logitsFor([0, 1, 2, 3, 4, 5]), {
    sourceWidth: 6, sourceHeight: 1, sourceImageSha256: sha, modelArtifactSha256: modelSha,
    inputWidth: 6, inputHeight: 1,
  });
  assert.deepEqual([...result.mask], [0, 2, 1, 1, 8, 6]);
  assert.equal(result.labelCounts.clothing_unclassified, 1);
  assert.equal(result.labelCounts.skin, 2);
  assert.equal(result.labelCounts.hair, 1);
  assert.equal(result.model.id, MEDIAPIPE_MULTICLASS_MODEL.id);
});
test('upsamples the low-resolution semantic map to source dimensions', () => {
  const result = adaptMediaPipeMulticlassLogits(logitsFor([1, 4]), {
    sourceWidth: 4, sourceHeight: 2, sourceImageSha256: sha, modelArtifactSha256: modelSha,
    inputWidth: 2, inputHeight: 1,
  });
  assert.deepEqual([...result.mask], [2, 2, 8, 8, 2, 2, 8, 8]);
  assert.equal(result.confidence.length, 8);
});
test('produces normalized per-pixel confidence values', () => {
  const result = adaptMediaPipeMulticlassLogits(logitsFor([2]), {
    sourceWidth: 1, sourceHeight: 1, sourceImageSha256: sha, modelArtifactSha256: modelSha,
    inputWidth: 1, inputHeight: 1,
  });
  assert.ok(result.confidence[0] > 0.99 && result.confidence[0] <= 1);
});
test('rejects wrong tensor type, tensor shape, and non-finite logits', () => {
  assert.throws(() => adaptMediaPipeMulticlassLogits([1, 2, 3], { sourceWidth: 1, sourceHeight: 1, sourceImageSha256: sha, modelArtifactSha256: modelSha, inputWidth: 1, inputHeight: 1 }), /Float32Array/);
  assert.throws(() => adaptMediaPipeMulticlassLogits(new Float32Array(5), { sourceWidth: 1, sourceHeight: 1, sourceImageSha256: sha, modelArtifactSha256: modelSha, inputWidth: 1, inputHeight: 1 }), /H×W×6/);
  const invalid = new Float32Array(6); invalid[2] = Number.NaN;
  assert.throws(() => adaptMediaPipeMulticlassLogits(invalid, { sourceWidth: 1, sourceHeight: 1, sourceImageSha256: sha, modelArtifactSha256: modelSha, inputWidth: 1, inputHeight: 1 }), /非有限值/);
});
test('rejects model checksum mismatch and malformed source metadata', () => {
  assert.throws(() => adaptMediaPipeMulticlassLogits(new Float32Array(6), { sourceWidth: 1, sourceHeight: 1, sourceImageSha256: sha, modelArtifactSha256: 'b'.repeat(64), inputWidth: 1, inputHeight: 1 }), /已審核版本/);
  assert.throws(() => adaptMediaPipeMulticlassLogits(new Float32Array(6), { sourceWidth: 1, sourceHeight: 1, sourceImageSha256: 'bad', modelArtifactSha256: modelSha, inputWidth: 1, inputHeight: 1 }), /來源影像 SHA-256/);
});
test('rejects invalid dimensions and oversized source canvas', () => {
  assert.throws(() => adaptMediaPipeMulticlassLogits(new Float32Array(6), { sourceWidth: 0, sourceHeight: 1, sourceImageSha256: sha, modelArtifactSha256: modelSha, inputWidth: 1, inputHeight: 1 }), /來源影像尺寸/);
  assert.throws(() => adaptMediaPipeMulticlassLogits(new Float32Array(6), { sourceWidth: 10000, sourceHeight: 10000, sourceImageSha256: sha, modelArtifactSha256: modelSha, inputWidth: 1, inputHeight: 1 }), /來源影像尺寸/);
});
