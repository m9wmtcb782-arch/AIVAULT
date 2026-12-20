import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePhotoSet } from '../digital-human/photo-input.mjs';

const photo = (overrides = {}) => ({
  assetId: 'portrait_front',
  mimeType: 'image/jpeg',
  byteLength: 500000,
  width: 1600,
  height: 2000,
  sha256: 'a'.repeat(64),
  view: 'front',
  ...overrides,
});
const manifest = (overrides = {}) => ({
  schemaVersion: 'aivault.photo-set.v1',
  consent: { subjectConsent: true, reconstructionConsent: true, usageRightsConfirmed: true },
  photos: [photo()],
  ...overrides,
});

test('accepts a valid single-photo manifest as metadata only', () => {
  const result = validatePhotoSet(manifest());
  assert.equal(result.status, 'VALIDATED_METADATA_ONLY');
  assert.equal(result.photoCount, 1);
  assert.equal(result.imageContentInspected, false);
  assert.equal(result.reconstructionPerformed, false);
});

test('requires explicit subject, reconstruction, and usage consent', () => {
  for (const consent of [
    { subjectConsent: false, reconstructionConsent: true, usageRightsConfirmed: true },
    { subjectConsent: true, reconstructionConsent: false, usageRightsConfirmed: true },
    { subjectConsent: true, reconstructionConsent: true, usageRightsConfirmed: false },
  ]) assert.throws(() => validatePhotoSet(manifest({ consent })));
});

test('rejects unsupported formats and invalid dimensions', () => {
  assert.throws(() => validatePhotoSet(manifest({ photos: [photo({ mimeType: 'image/gif' })] })));
  assert.throws(() => validatePhotoSet(manifest({ photos: [photo({ width: 10 })] })));
});

test('rejects duplicate asset ids and malformed checksums', () => {
  assert.throws(() => validatePhotoSet(manifest({ photos: [photo(), photo({ view: 'left' })] })));
  assert.throws(() => validatePhotoSet(manifest({ photos: [photo({ sha256: 'not-a-hash' })] })));
});

test('enforces photo count, per-file and total byte budgets', () => {
  assert.throws(() => validatePhotoSet(manifest({ photos: [photo(), photo({ assetId: 'p2', sha256: 'b'.repeat(64) })] }), { maxPhotos: 1 }));
  assert.throws(() => validatePhotoSet(manifest(), { maxBytesPerPhoto: 100 }));
  assert.throws(() => validatePhotoSet(manifest({ photos: [photo({ byteLength: 900 })] }), { maxTotalBytes: 500 }));
});

test('does not return arbitrary source fields or claim reconstruction', () => {
  const result = validatePhotoSet(manifest({ photos: [photo({ originalPath: '/private/path.jpg', ownerEmail: 'x@example.com' })] }));
  assert.equal('originalPath' in result.photos[0], false);
  assert.equal('ownerEmail' in result.photos[0], false);
  assert.equal(result.reconstructionPerformed, false);
});

test('rejects invalid view labels and unsupported schema versions', () => {
  assert.throws(() => validatePhotoSet(manifest({ photos: [photo({ view: 'ceiling' })] })));
  assert.throws(() => validatePhotoSet(manifest({ schemaVersion: 'v0' })));
});
