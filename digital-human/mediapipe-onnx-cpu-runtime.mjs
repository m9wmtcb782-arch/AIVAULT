import { adaptMediaPipeMulticlassLogits, MEDIAPIPE_MULTICLASS_MODEL } from './mediapipe-multiclass-adapter.mjs';

export const MEDIAPIPE_MODEL_URL = 'https://huggingface.co/senty-au/selfie_multiclass_256x256-ONNX/resolve/main/onnx/model.onnx';
const MAX_MODEL_BYTES = 20 * 1024 * 1024;
function fail(message) { throw new TypeError(message); }
function assertNotAborted(signal) {
  if (signal?.aborted) { const error = new Error('人體分割作業已取消'); error.name = 'AbortError'; throw error; }
}
function toBytes(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Uint8Array) return value;
  fail('模型檔案必須是 ArrayBuffer 或 Uint8Array');
}
export async function sha256Hex(bytes, subtle = globalThis.crypto?.subtle) {
  if (!subtle || typeof subtle.digest !== 'function') fail('目前環境不支援 Web Crypto SHA-256');
  const digest = await subtle.digest('SHA-256', toBytes(bytes));
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}
async function verifyModelBytes(modelBytes, digest = sha256Hex) {
  const bytes = toBytes(modelBytes);
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_MODEL_BYTES) fail('ONNX 模型檔案大小超出限制');
  const actual = await digest(bytes);
  if (actual !== MEDIAPIPE_MULTICLASS_MODEL.artifactSha256) fail('ONNX 模型檔案 SHA-256 驗證失敗');
  return bytes;
}

/** Download only the pinned public model artifact. User photographs are never sent to this URL. */
export async function downloadPinnedMediaPipeModel({
  fetchImpl = globalThis.fetch, signal, digest = sha256Hex,
} = {}) {
  if (typeof fetchImpl !== 'function') fail('目前環境不支援 fetch');
  assertNotAborted(signal);
  const response = await fetchImpl(MEDIAPIPE_MODEL_URL, { method: 'GET', signal, credentials: 'omit' });
  if (!response?.ok) throw new Error(`模型下載失敗：HTTP ${response?.status ?? 'unknown'}`);
  const length = Number(response.headers?.get?.('content-length') ?? 0);
  if (length > MAX_MODEL_BYTES) fail('ONNX 模型回應大小超出限制');
  const bytes = new Uint8Array(await response.arrayBuffer());
  await verifyModelBytes(bytes, digest);
  assertNotAborted(signal);
  return bytes;
}

/** Create an explicitly CPU/WASM ONNX Runtime Web session from checksum-verified model bytes. */
export async function createMediaPipeCpuSession({ ort, modelBytes, digest = sha256Hex } = {}) {
  if (!ort?.InferenceSession || typeof ort.InferenceSession.create !== 'function') fail('必須提供 ONNX Runtime Web InferenceSession');
  const bytes = await verifyModelBytes(modelBytes, digest);
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  if (!session || !Array.isArray(session.inputNames) || !session.inputNames.includes('input_29') ||
      !Array.isArray(session.outputNames) || !session.outputNames.includes('Identity')) {
    await session?.release?.();
    fail('ONNX 模型輸入或輸出節點與已審核規格不符');
  }
  return session;
}

/**
 * Run a local CPU inference from a browser Blob/File.
 * Requires a real ONNX Runtime Web session; injected dependencies exist for testing only.
 */
export async function segmentImageOnCpu({
  ort, session, imageBlob, createBitmap = globalThis.createImageBitmap,
  canvasFactory, signal, maxOutputPixels = 4_000_000,
} = {}) {
  assertNotAborted(signal);
  if (!ort?.Tensor || typeof ort.Tensor !== 'function') fail('必須提供 ONNX Runtime Web Tensor');
  if (!session || typeof session.run !== 'function') fail('必須提供已建立的 ONNX CPU session');
  if (!imageBlob || typeof imageBlob.arrayBuffer !== 'function' || typeof imageBlob.size !== 'number') fail('輸入必須是 Blob 或 File');
  if (imageBlob.size <= 0 || imageBlob.size > 20 * 1024 * 1024) fail('來源照片大小超出限制');
  if (typeof createBitmap !== 'function') fail('此環境不支援 createImageBitmap');
  if (typeof canvasFactory !== 'function') fail('必須提供瀏覽器 Canvas 工廠');
  assertNotAborted(signal);
  const sourceBytes = new Uint8Array(await imageBlob.arrayBuffer());
  const sourceImageSha256 = await sha256Hex(sourceBytes);
  let bitmap;
  try {
    bitmap = await createBitmap(imageBlob, { imageOrientation: 'from-image' });
    assertNotAborted(signal);
    const width = bitmap.width, height = bitmap.height;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > 40_000_000) fail('來源照片解碼尺寸超出限制');
    if (!Number.isSafeInteger(maxOutputPixels) || maxOutputPixels < 1 || maxOutputPixels > 40_000_000) fail('遮罩輸出像素上限不合法');
    const outputScale = Math.min(1, Math.sqrt(maxOutputPixels / (width * height)));
    const outputWidth = Math.max(1, Math.floor(width * outputScale));
    const outputHeight = Math.max(1, Math.floor(height * outputScale));
    const canvas = canvasFactory(256, 256);
    if (!canvas || typeof canvas.getContext !== 'function') fail('無法建立模型輸入 Canvas');
    canvas.width = 256; canvas.height = 256;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context || typeof context.drawImage !== 'function' || typeof context.getImageData !== 'function') fail('Canvas 不支援影像前處理');
    context.drawImage(bitmap, 0, 0, 256, 256);
    const rgba = context.getImageData(0, 0, 256, 256)?.data;
    if (!rgba || rgba.length !== 256 * 256 * 4) fail('模型輸入 RGBA 像素長度不正確');
    const input = new Float32Array(256 * 256 * 3);
    for (let pixel = 0, target = 0; pixel < rgba.length; pixel += 4) {
      input[target++] = rgba[pixel] / 255;
      input[target++] = rgba[pixel + 1] / 255;
      input[target++] = rgba[pixel + 2] / 255;
    }
    assertNotAborted(signal);
    const tensor = new ort.Tensor('float32', input, [1, 256, 256, 3]);
    const outputs = await session.run({ input_29: tensor });
    assertNotAborted(signal);
    const output = outputs?.Identity;
    if (!output || !(output.data instanceof Float32Array) ||
        !Array.isArray(output.dims) || output.dims.join(',') !== '1,256,256,6') fail('ONNX 模型輸出不符合 [1,256,256,6] 規格');
    const segmentation = adaptMediaPipeMulticlassLogits(output.data, {
      sourceWidth: outputWidth, sourceHeight: outputHeight, sourceImageSha256,
      modelArtifactSha256: MEDIAPIPE_MULTICLASS_MODEL.artifactSha256,
    });
    return Object.freeze({ ...segmentation, sourceWidth: width, sourceHeight: height, runtime: 'onnxruntime-web-wasm-cpu', imageBytesUploaded: false });
  } finally {
    if (bitmap && typeof bitmap.close === 'function') bitmap.close();
  }
}
