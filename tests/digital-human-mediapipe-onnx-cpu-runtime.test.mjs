import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createMediaPipeCpuSession, downloadPinnedMediaPipeModel, segmentImageOnCpu, sha256Hex, MEDIAPIPE_MODEL_URL,
} from '../digital-human/mediapipe-onnx-cpu-runtime.mjs';
import { MEDIAPIPE_MULTICLASS_MODEL } from '../digital-human/mediapipe-multiclass-adapter.mjs';

const pinned = MEDIAPIPE_MULTICLASS_MODEL.artifactSha256;
const digestStub = async () => pinned;
test('SHA-256 helper hashes bytes correctly', async () => {
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), createHash('sha256').update('abc').digest('hex'));
});
test('downloads only the pinned model and verifies its artifact hash', async () => {
  let requested;
  const bytes = new Uint8Array([1, 2, 3]);
  const result = await downloadPinnedMediaPipeModel({
    fetchImpl: async url => { requested = url; return { ok: true, headers: { get: () => '3' }, arrayBuffer: async () => bytes.buffer }; },
    digest: digestStub,
  });
  assert.equal(requested, MEDIAPIPE_MODEL_URL);
  assert.deepEqual([...result], [1, 2, 3]);
});
test('rejects bad model checksum, oversized model, and failed download', async () => {
  await assert.rejects(() => downloadPinnedMediaPipeModel({
    fetchImpl: async () => ({ ok: true, headers: { get: () => null }, arrayBuffer: async () => new Uint8Array([1]).buffer }),
    digest: async () => '0'.repeat(64),
  }), /SHA-256/);
  await assert.rejects(() => downloadPinnedMediaPipeModel({
    fetchImpl: async () => ({ ok: true, headers: { get: () => String(21 * 1024 * 1024) } }),
  }), /大小超出/);
  await assert.rejects(() => downloadPinnedMediaPipeModel({ fetchImpl: async () => ({ ok: false, status: 503 }) }), /HTTP 503/);
});
test('creates an ONNX Runtime session with the CPU WASM provider only', async () => {
  let options;
  const session = { inputNames: ['input_29'], outputNames: ['Identity'], run: async () => ({}) };
  const ort = { InferenceSession: { create: async (_bytes, opts) => { options = opts; return session; } } };
  const created = await createMediaPipeCpuSession({ ort, modelBytes: new Uint8Array([9]), digest: digestStub });
  assert.equal(created, session);
  assert.deepEqual(options.executionProviders, ['wasm']);
});
test('rejects wrong ONNX input/output node names', async () => {
  const ort = { InferenceSession: { create: async () => ({ inputNames: ['wrong'], outputNames: ['wrong'], release: async () => {} }) } };
  await assert.rejects(() => createMediaPipeCpuSession({ ort, modelBytes: new Uint8Array([9]), digest: digestStub }), /節點/);
});
test('runs browser-local CPU inference, maps output and closes the bitmap', async () => {
  const imageBlob = new Blob([new Uint8Array([7, 8, 9])], { type: 'image/jpeg' });
  const rgba = new Uint8ClampedArray(256 * 256 * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 20; rgba[i + 1] = 80; rgba[i + 2] = 120; rgba[i + 3] = 255; }
  let tensorShape, providerInput, closed = false;
  const ort = { Tensor: class { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; tensorShape = dims; } } };
  const session = { async run(feeds) {
    providerInput = Object.keys(feeds);
    const logits = new Float32Array(256 * 256 * 6);
    for (let i = 0; i < 256 * 256; i++) logits[i * 6 + 2] = 10;
    return { Identity: { data: logits, dims: [1, 256, 256, 6] } };
  } };
  const result = await segmentImageOnCpu({
    ort, session, imageBlob, createBitmap: async () => ({ width: 2, height: 1, close: () => { closed = true; } }),
    canvasFactory: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: rgba }) }) }),
  });
  assert.deepEqual(tensorShape, [1, 256, 256, 3]);
  assert.deepEqual(providerInput, ['input_29']);
  assert.deepEqual([...result.mask], [1, 1]);
  assert.equal(result.runtime, 'onnxruntime-web-wasm-cpu');
  assert.equal(result.imageBytesUploaded, false);
  assert.equal(closed, true);
});
test('honors abort before decoding and rejects invalid runtime inputs', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(() => segmentImageOnCpu({ signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(() => segmentImageOnCpu({ ort: {}, session: {}, imageBlob: new Blob(['x']), canvasFactory() {} }), /Tensor/);
});
