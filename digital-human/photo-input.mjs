const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_VIEWS = new Set(['front', 'left', 'right', 'back', 'three-quarter-left', 'three-quarter-right', 'unknown']);
const SHA256 = /^[a-f0-9]{64}$/i;

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

/**
 * Validate a photo-set manifest before any image bytes are processed.
 * This function does not upload, store, inspect, or reconstruct photographs.
 */
export function validatePhotoSet(manifest, {
  maxPhotos = 24,
  maxBytesPerPhoto = 20 * 1024 * 1024,
  maxTotalBytes = 120 * 1024 * 1024,
  minDimension = 256,
  maxDimension = 12000,
} = {}) {
  assert(manifest && typeof manifest === 'object' && !Array.isArray(manifest), 'manifest 必須是物件');
  assert(manifest.schemaVersion === 'aivault.photo-set.v1', '不支援的照片集版本');
  assert(manifest.consent && manifest.consent.subjectConsent === true, '必須確認人物本人同意');
  assert(manifest.consent && manifest.consent.reconstructionConsent === true, '必須確認三維重建用途已獲同意');
  assert(manifest.consent && manifest.consent.usageRightsConfirmed === true, '必須確認照片使用權');
  assert(Array.isArray(manifest.photos) && manifest.photos.length >= 1, '至少需要一張照片');
  assert(Number.isSafeInteger(maxPhotos) && maxPhotos >= 1, 'maxPhotos 設定錯誤');

  if (manifest.photos.length > maxPhotos) throw new RangeError('照片數量超過限制');
  const seen = new Set();
  let totalBytes = 0;
  const photos = manifest.photos.map((photo, index) => {
    assert(photo && typeof photo === 'object' && !Array.isArray(photo), `第 ${index + 1} 張照片格式錯誤`);
    assert(typeof photo.assetId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(photo.assetId), 'assetId 格式錯誤');
    assert(!seen.has(photo.assetId), 'assetId 不可重複');
    seen.add(photo.assetId);
    assert(ALLOWED_MIME.has(photo.mimeType), '只接受 JPEG、PNG、WebP');
    assert(Number.isSafeInteger(photo.byteLength) && photo.byteLength > 0 && photo.byteLength <= maxBytesPerPhoto, '照片大小不符合限制');
    assert(Number.isSafeInteger(photo.width) && photo.width >= minDimension && photo.width <= maxDimension, '照片寬度不符合限制');
    assert(Number.isSafeInteger(photo.height) && photo.height >= minDimension && photo.height <= maxDimension, '照片高度不符合限制');
    assert(typeof photo.sha256 === 'string' && SHA256.test(photo.sha256), '必須提供 SHA-256 檔案摘要');
    assert(ALLOWED_VIEWS.has(photo.view), '照片角度標記不合法');
    totalBytes += photo.byteLength;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > maxTotalBytes) throw new RangeError('照片總容量超過限制');
    return Object.freeze({
      assetId: photo.assetId,
      mimeType: photo.mimeType,
      byteLength: photo.byteLength,
      width: photo.width,
      height: photo.height,
      sha256: photo.sha256.toLowerCase(),
      view: photo.view,
    });
  });

  return Object.freeze({
    schemaVersion: 'aivault.photo-set.v1',
    photoCount: photos.length,
    totalBytes,
    views: Object.freeze([...new Set(photos.map(photo => photo.view))]),
    photos: Object.freeze(photos),
    status: 'VALIDATED_METADATA_ONLY',
    imageContentInspected: false,
    reconstructionPerformed: false,
  });
}

export const PHOTO_SET_LIMITS = Object.freeze({
  maxPhotos: 24,
  maxBytesPerPhoto: 20 * 1024 * 1024,
  maxTotalBytes: 120 * 1024 * 1024,
  minDimension: 256,
  maxDimension: 12000,
});
