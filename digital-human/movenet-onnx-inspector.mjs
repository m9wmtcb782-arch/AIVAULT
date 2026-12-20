import { MOVENET_SINGLEPOSE_LIGHTNING } from './pose-contract.mjs';

function fail(message) { throw new TypeError(message); }

function summarizeMetadata(metadata, names) {
  if (!metadata) return null;
  return names.map(name => {
    const entry = Array.isArray(metadata)
      ? metadata[names.indexOf(name)]
      : metadata[name];
    if (!entry) return { name, available: false };
    const dims = Array.isArray(entry.dims) ? entry.dims
      : Array.isArray(entry.shape) ? entry.shape : null;
    return {
      name,
      available: true,
      type: typeof entry.type === 'string' ? entry.type : null,
      dims: dims ? dims.map(value => typeof value === 'bigint' ? value.toString() : value) : null,
    };
  });
}

/**
 * Downloads no data itself. Verifies the pinned model bytes, creates an ONNX
 * Runtime Web session, and reports graph interface metadata when exposed by
 * the installed runtime. It does not assume input names, types, or dimensions.
 */
export async function inspectMoveNetOnnx({
  ort,
  modelBytes,
  digest = async bytes => {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle?.digest) fail('目前環境不支援 Web Crypto SHA-256');
    const hash = await subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
  },
} = {}) {
  if (!ort?.InferenceSession || typeof ort.InferenceSession.create !== 'function') {
    fail('必須提供 ONNX Runtime Web InferenceSession');
  }
  if (!(modelBytes instanceof Uint8Array) && !(modelBytes instanceof ArrayBuffer)) {
    fail('模型資料必須是 ArrayBuffer 或 Uint8Array');
  }
  const bytes = modelBytes instanceof Uint8Array ? modelBytes : new Uint8Array(modelBytes);
  if (!bytes.byteLength || bytes.byteLength > 20 * 1024 * 1024) fail('模型檔案大小超出限制');
  const actualSha256 = await digest(bytes);
  if (actualSha256 !== MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256) {
    fail('MoveNet 模型 SHA-256 驗證失敗');
  }
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  if (!session || !Array.isArray(session.inputNames) || !Array.isArray(session.outputNames)) {
    await session?.release?.();
    fail('ONNX Runtime 未回傳可辨識的輸入／輸出節點清單');
  }
  const inputs = summarizeMetadata(session.inputMetadata, session.inputNames);
  const outputs = summarizeMetadata(session.outputMetadata, session.outputNames);
  return Object.freeze({
    modelId: MOVENET_SINGLEPOSE_LIGHTNING.id,
    modelRevision: MOVENET_SINGLEPOSE_LIGHTNING.revision,
    artifactSha256: actualSha256,
    runtime: 'onnxruntime-web-wasm-cpu',
    inputs: Object.freeze(session.inputNames.map((name, index) => Object.freeze({
      name, ...(inputs?.[index] ?? { available: false }),
    }))),
    outputs: Object.freeze(session.outputNames.map((name, index) => Object.freeze({
      name, ...(outputs?.[index] ?? { available: false }),
    }))),
    metadataExposedByRuntime: Boolean(inputs || outputs),
    inferenceExecuted: false,
    session,
  });
}
