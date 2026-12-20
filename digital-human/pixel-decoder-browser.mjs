const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
function fail(message) { throw new TypeError(message); }
function defaultCanvasFactory(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; return canvas;
  }
  fail('目前環境沒有可用的 Canvas；請在支援 Canvas 的瀏覽器執行解碼');
}
function assertAbort(signal) {
  if (signal?.aborted) { const error = new Error('影像解碼已取消'); error.name = 'AbortError'; throw error; }
}
async function verifyBlobSignature(blob) {
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const is = (...bytes) => bytes.every((value, index) => header[index] === value);
  let detected;
  if (is(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a)) detected = 'image/png';
  else if (is(0xff,0xd8,0xff)) detected = 'image/jpeg';
  else if (header.length >= 12 && String.fromCharCode(...header.slice(0,4)) === 'RIFF' && String.fromCharCode(...header.slice(8,12)) === 'WEBP') detected = 'image/webp';
  else fail('實際檔案簽章不符合 JPEG、PNG 或 WebP');
  if (detected !== blob.type) fail('Blob MIME 類型與實際檔案簽章不一致');
  return detected;
}
export async function decodeImagePixels(blob, {
  maxBytes = 20 * 1024 * 1024, maxDimension = 12000, maxPixels = 40_000_000,
  createBitmap = globalThis.createImageBitmap, canvasFactory = defaultCanvasFactory, signal,
} = {}) {
  if (!blob || typeof blob.size !== 'number' || typeof blob.type !== 'string' || typeof blob.arrayBuffer !== 'function' || typeof blob.slice !== 'function') fail('輸入必須是 Blob 或 File');
  if (!ALLOWED_MIME.has(blob.type)) fail('只接受 JPEG、PNG、WebP Blob');
  if (!Number.isSafeInteger(blob.size) || blob.size <= 0 || blob.size > maxBytes) fail('影像檔案大小超出限制');
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || !Number.isSafeInteger(maxDimension) || maxDimension <= 0 || !Number.isSafeInteger(maxPixels) || maxPixels <= 0) fail('解碼限制參數錯誤');
  if (typeof createBitmap !== 'function') fail('此環境不支援 createImageBitmap 原生解碼');
  if (typeof canvasFactory !== 'function') fail('canvasFactory 必須是函式');
  assertAbort(signal);
  await verifyBlobSignature(blob);
  assertAbort(signal);
  let bitmap;
  try {
    bitmap = await createBitmap(blob, { imageOrientation: 'from-image', premultiplyAlpha: 'default', colorSpaceConversion: 'default' });
    assertAbort(signal);
    const width = bitmap.width, height = bitmap.height;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > maxDimension || height > maxDimension || width * height > maxPixels) fail('解碼後影像尺寸或總像素數超出限制');
    const canvas = canvasFactory(width, height);
    if (!canvas || typeof canvas.getContext !== 'function') fail('無法建立 2D Canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context || typeof context.drawImage !== 'function' || typeof context.getImageData !== 'function') fail('Canvas 不支援讀取像素');
    context.drawImage(bitmap, 0, 0, width, height); assertAbort(signal);
    const imageData = context.getImageData(0, 0, width, height), pixels = imageData?.data;
    if (!pixels || pixels.length !== width * height * 4) fail('解碼後 RGBA 像素長度不正確');
    let red = 0, green = 0, blue = 0, opaquePixels = 0, nonTransparentPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3];
      if (alpha > 0) { nonTransparentPixels++; red += pixels[i]; green += pixels[i + 1]; blue += pixels[i + 2]; }
      if (alpha === 255) opaquePixels++;
    }
    const count = nonTransparentPixels || 1;
    return Object.freeze({ mimeType: blob.type, byteLength: blob.size, width, height, pixelCount: width * height,
      nonTransparentPixels, opaquePixels,
      meanRgb: Object.freeze({ red: Number((red / count).toFixed(3)), green: Number((green / count).toFixed(3)), blue: Number((blue / count).toFixed(3)) }),
      decodeStatus: 'PIXELS_DECODED_AND_INSPECTED', rawPixelsReturned: false, persisted: false });
  } catch (error) {
    if (error instanceof TypeError || error?.name === 'AbortError') throw error;
    const wrapped = new Error('瀏覽器原生影像解碼或像素讀取失敗'); wrapped.cause = error; throw wrapped;
  } finally { if (bitmap && typeof bitmap.close === 'function') bitmap.close(); }
}
