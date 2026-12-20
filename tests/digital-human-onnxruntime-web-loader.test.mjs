import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadPinnedOrtCpuRuntime, ONNX_RUNTIME_WEB_VERSION, ONNX_RUNTIME_WEB_MODULE_URL,
  ONNX_RUNTIME_WEB_WASM_BASE_URL,
} from '../digital-human/onnxruntime-web-loader.mjs';

test('pins ONNX Runtime Web to a fixed release and WASM assets directory', () => {
  assert.equal(ONNX_RUNTIME_WEB_VERSION, '1.31.1');
  assert.match(ONNX_RUNTIME_WEB_MODULE_URL, /onnxruntime-web@1\.31\.1/);
  assert.match(ONNX_RUNTIME_WEB_WASM_BASE_URL, /onnxruntime-web@1\.31\.1\/dist\/$/);
});
test('configures only a single-thread CPU WASM runtime', async () => {
  const ort = { InferenceSession: { create() {} }, Tensor: class {}, env: { wasm: {} } };
  const loaded = await loadPinnedOrtCpuRuntime({ importRuntime: async () => ort });
  assert.equal(loaded, ort);
  assert.equal(ort.env.wasm.wasmPaths, ONNX_RUNTIME_WEB_WASM_BASE_URL);
  assert.equal(ort.env.wasm.numThreads, 1);
});
test('rejects an incompatible module and invalid loader', async () => {
  await assert.rejects(() => loadPinnedOrtCpuRuntime({ importRuntime: async () => ({}) }), /相容的 ONNX Runtime/);
  await assert.rejects(() => loadPinnedOrtCpuRuntime({ importRuntime: null }), /必須是函式/);
});
