import { adaptMoveNetKeypoints, MOVENET_SINGLEPOSE_LIGHTNING } from './pose-contract.mjs';

export const MOVENET_MODEL_URL = MOVENET_SINGLEPOSE_LIGHTNING.artifactUrl;
const MAX_MODEL_BYTES = 12 * 1024 * 1024;
const INPUT_SIZE = 192;

function fail(message) { throw new TypeError(message); }
function bytesOf(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  fail('MoveNet 模型必須是 ArrayBuffer 或 Uint8Array');
}
export async function sha256Hex(bytes, subtle = globalThis.crypto?.subtle) {
  if (!subtle || typeof subtle.digest !== 'function') fail('目前環境不支援 Web Crypto SHA-256');
  const digest = await subtle.digest('SHA-256', bytesOf(bytes));
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}
export async function downloadPinnedMoveNetModel({
  fetchImpl = globalThis.fetch, signal, digest = sha256Hex,
} = {}) {
  if (typeof fetchImpl !== 'function') fail('目前環境不支援 fetch');
  if (signal?.aborted) throw new DOMException('作業已取消', 'AbortError');
  const response = await fetchImpl(MOVENET_MODEL_URL, { method: 'GET', signal, credentials: 'omit' });
  if (!response?.ok) throw new Error(`MoveNet 模型下載失敗：HTTP ${response?.status ?? 'unknown'}`);
  const declaredLength = Number(response.headers?.get?.('content-length') ?? 0);
  if (declaredLength > MAX_MODEL_BYTES) fail('MoveNet 模型大小超出限制');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_MODEL_BYTES) fail('MoveNet 模型大小不合法');
  if (await digest(bytes) !== MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256) fail('MoveNet 模型 SHA-256 驗證失敗');
  if (signal?.aborted) throw new DOMException('作業已取消', 'AbortError');
  return bytes;
}

/**
 * The pinned artifact is a candidate ONNX export. We deliberately require one input
 * and one output and validate the output at inference time instead of guessing names.
 * Input contract follows the upstream MoveNet SinglePose specification:
 * int32 NHWC RGB [1,192,192,3], values 0..255.
 */
export async function createMoveNetCpuSession({ ort, modelBytes, digest = sha256Hex } = {}) {
  if (!ort?.InferenceSession?.create || typeof ort.Tensor !== 'function') fail('必須提供 ONNX Runtime Web');
  const bytes = bytesOf(modelBytes);
  if (!bytes.length || bytes.length > MAX_MODEL_BYTES) fail('MoveNet 模型大小不合法');
  if (await digest(bytes) !== MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256) fail('MoveNet 模型 SHA-256 驗證失敗');
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  const inputMeta = session?.inputMetadata?.[0];
  const outputMeta = session?.outputMetadata?.[0];
  const validShape = (actual, expected) =>
    Array.isArray(actual) && actual.length === expected.length &&
    actual.every((dimension, index) => dimension === expected[index]);
  if (!Array.isArray(session?.inputNames) || session.inputNames.length !== 1 ||
      !Array.isArray(session?.outputNames) || session.outputNames.length !== 1 ||
      !inputMeta?.isTensor || !outputMeta?.isTensor ||
      inputMeta.type !== 'int32' || !validShape(inputMeta.shape, [1, 192, 192, 3]) ||
      outputMeta.type !== 'float32' || !validShape(outputMeta.shape, [1, 1, 17, 3])) {
    await session?.release?.();
    fail('MoveNet ONNX 圖形中繼資料不符合 int32 [1,192,192,3] 輸入及 float32 [1,1,17,3] 輸出；拒絕執行');
  }
  return session;
}

export function prepareMoveNetInput(rgba, width, height) {
  if (!(rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array) ||
      rgba.length !== width * height * 4 || !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) || width < 1 || height < 1) fail('照片像素資料或尺寸不合法');
  const input = new Int32Array(INPUT_SIZE * INPUT_SIZE * 3);
  const scale = Math.min(INPUT_SIZE / width, INPUT_SIZE / height);
  const drawWidth = Math.max(1, Math.round(width * scale));
  const drawHeight = Math.max(1, Math.round(height * scale));
  const offsetX = Math.floor((INPUT_SIZE - drawWidth) / 2);
  const offsetY = Math.floor((INPUT_SIZE - drawHeight) / 2);
  // The canvas is black-padded by the caller; copy its RGB bytes to int32 NHWC.
  for (let y = 0; y < INPUT_SIZE; y++) {
    for (let x = 0; x < INPUT_SIZE; x++) {
      const source = (y * INPUT_SIZE + x) * 4;
      const target = (y * INPUT_SIZE + x) * 3;
      input[target] = rgba[source];
      input[target + 1] = rgba[source + 1];
      input[target + 2] = rgba[source + 2];
    }
  }
  return Object.freeze({
    input,
    dims: [1, INPUT_SIZE, INPUT_SIZE, 3],
    letterbox: Object.freeze({ scale, drawWidth, drawHeight, offsetX, offsetY }),
  });
}

/** Execute one local photo inference. The image bytes never leave this browser. */
export async function estimatePoseOnCpu({
  ort, session, imageBlob, createBitmap = globalThis.createImageBitmap,
  canvasFactory, signal, digest = sha256Hex,
} = {}) {
  if (signal?.aborted) throw new DOMException('作業已取消', 'AbortError');
  if (!ort?.Tensor || !session?.run || session.inputNames?.length !== 1 || session.outputNames?.length !== 1) fail('MoveNet CPU 工作階段尚未就緒');
  if (!imageBlob || typeof imageBlob.arrayBuffer !== 'function' || imageBlob.size <= 0 || imageBlob.size > 20 * 1024 * 1024) fail('照片必須是 20 MB 以下的 Blob 或 File');
  if (typeof createBitmap !== 'function' || typeof canvasFactory !== 'function') fail('瀏覽器缺少影像解碼或 Canvas 能力');
  const sourceBytes = new Uint8Array(await imageBlob.arrayBuffer());
  const sourceImageSha256 = await digest(sourceBytes);
  let bitmap;
  try {
    bitmap = await createBitmap(imageBlob, { imageOrientation: 'from-image' });
    if (!Number.isSafeInteger(bitmap.width) || !Number.isSafeInteger(bitmap.height) ||
        bitmap.width < 1 || bitmap.height < 1 || bitmap.width * bitmap.height > 40_000_000) fail('照片解碼尺寸超出限制');
    const canvas = canvasFactory(INPUT_SIZE, INPUT_SIZE);
    if (!canvas?.getContext) fail('無法建立 MoveNet 輸入 Canvas');
    canvas.width = INPUT_SIZE; canvas.height = INPUT_SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context?.drawImage || !context?.getImageData) fail('Canvas 不支援影像前處理');
    context.fillStyle = '#000';
    context.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
    const scale = Math.min(INPUT_SIZE / bitmap.width, INPUT_SIZE / bitmap.height);
    const drawWidth = Math.max(1, Math.round(bitmap.width * scale));
    const drawHeight = Math.max(1, Math.round(bitmap.height * scale));
    const offsetX = Math.floor((INPUT_SIZE - drawWidth) / 2);
    const offsetY = Math.floor((INPUT_SIZE - drawHeight) / 2);
    context.drawImage(bitmap, offsetX, offsetY, drawWidth, drawHeight);
    const rgba = context.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
    const prepared = prepareMoveNetInput(rgba, INPUT_SIZE, INPUT_SIZE);
    if (signal?.aborted) throw new DOMException('作業已取消', 'AbortError');
    const tensor = new ort.Tensor('int32', prepared.input, prepared.dims);
    const outputs = await session.run({ [session.inputNames[0]]: tensor });
    if (signal?.aborted) throw new DOMException('作業已取消', 'AbortError');
    const output = outputs?.[session.outputNames[0]];
    if (!output || !(output.data instanceof Float32Array) ||
        !Array.isArray(output.dims) || output.dims.join(',') !== '1,1,17,3') {
      fail('MoveNet ONNX 輸出必須是 Float32 [1,1,17,3]；候選匯出介面尚未相容');
    }
    const keypoints = new Float32Array(output.data);
    for (let i = 0; i < 17; i++) {
      const y = keypoints[i * 3], x = keypoints[i * 3 + 1];
      keypoints[i * 3] = Math.max(0, Math.min(1, (y * INPUT_SIZE - offsetY) / drawHeight));
      keypoints[i * 3 + 1] = Math.max(0, Math.min(1, (x * INPUT_SIZE - offsetX) / drawWidth));
    }
    const result = adaptMoveNetKeypoints(keypoints, {
      sourceWidth: bitmap.width,
      sourceHeight: bitmap.height,
      sourceImageSha256,
      modelArtifactSha256: MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256,
    });
    return Object.freeze({
      ...result,
      runtime: 'onnxruntime-web-wasm-cpu',
      inputContract: 'int32-nhwc-rgb-192x192',
      imageBytesUploaded: false,
    });
  } finally {
    bitmap?.close?.();
  }
}
