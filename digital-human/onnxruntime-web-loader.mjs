export const ONNX_RUNTIME_WEB_VERSION = '1.31.1';
export const ONNX_RUNTIME_WEB_MODULE_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs';
export const ONNX_RUNTIME_WEB_WASM_BASE_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';

function fail(message) { throw new TypeError(message); }

/**
 * Load a version-pinned ONNX Runtime Web module for CPU/WASM inference.
 * The caller may inject importRuntime for tests or a self-hosted deployment.
 */
export async function loadPinnedOrtCpuRuntime({
  importRuntime = () => import(ONNX_RUNTIME_WEB_MODULE_URL),
} = {}) {
  if (typeof importRuntime !== 'function') fail('ONNX Runtime 載入器必須是函式');
  const ort = await importRuntime();
  if (!ort?.InferenceSession?.create || typeof ort.Tensor !== 'function' || !ort.env?.wasm) {
    fail('載入的模組不是相容的 ONNX Runtime Web');
  }
  ort.env.wasm.wasmPaths = ONNX_RUNTIME_WEB_WASM_BASE_URL;
  // iOS Safari and ordinary browsers can run the single-threaded WASM path
  // without requiring cross-origin isolation headers.
  ort.env.wasm.numThreads = 1;
  return ort;
}
