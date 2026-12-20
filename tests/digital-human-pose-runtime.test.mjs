import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareMoveNetInput, createMoveNetCpuSession, estimatePoseOnCpu,
} from '../digital-human/pose-runtime.mjs';

const HASH = '1ad4f8d6c2f776a9967db3993c9ca740bc350104f9d37c151dc183fc29a464ad';

test('prepareMoveNetInput creates int32 NHWC RGB tensor with expected dimensions', () => {
  const rgba = new Uint8ClampedArray(192 * 192 * 4);
  rgba[0] = 10; rgba[1] = 20; rgba[2] = 30; rgba[3] = 255;
  const result = prepareMoveNetInput(rgba, 192, 192);
  assert.deepEqual(result.dims, [1, 192, 192, 3]);
  assert.equal(result.input.constructor, Int32Array);
  assert.deepEqual([...result.input.slice(0, 3)], [10, 20, 30]);
});

test('prepareMoveNetInput rejects inconsistent pixel buffers', () => {
  assert.throws(() => prepareMoveNetInput(new Uint8Array(4), 2, 2), /像素資料/);
});

test('createMoveNetCpuSession requires one input and one output', async () => {
  const ort = { Tensor: function Tensor(){}, InferenceSession: { create: async () => ({
    inputNames: ['input'], outputNames: ['output'],
    inputMetadata: [{ isTensor: true, type: 'int32', shape: [1, 192, 192, 3] }],
    outputMetadata: [{ isTensor: true, type: 'float32', shape: [1, 1, 17, 3] }],
  }) } };
  const session = await createMoveNetCpuSession({ ort, modelBytes: new Uint8Array([1]), digest: async () => HASH });
  assert.deepEqual(session.inputNames, ['input']);
  assert.deepEqual(session.outputNames, ['output']);
});

test('createMoveNetCpuSession rejects unexpected multi-input graph and releases it', async () => {
  let released = false;
  const ort = { Tensor: function Tensor(){}, InferenceSession: { create: async () => ({
    inputNames: ['a', 'b'], outputNames: ['out'],
    inputMetadata: [{ isTensor: true, type: 'int32', shape: [1, 192, 192, 3] }],
    outputMetadata: [{ isTensor: true, type: 'float32', shape: [1, 1, 17, 3] }],
    release: async () => { released = true; },
  }) } };
  await assert.rejects(createMoveNetCpuSession({ ort, modelBytes: new Uint8Array([1]), digest: async () => HASH }), /單一輸入/);
  assert.equal(released, true);
});

test('estimatePoseOnCpu validates output tensor shape and closes bitmap', async () => {
  let closed = false;
  const bitmap = { width: 100, height: 200, close(){ closed = true; } };
  const context = {
    fillRect(){}, drawImage(){},
    getImageData(){ return { data: new Uint8ClampedArray(192 * 192 * 4) }; },
  };
  const session = {
    inputNames: ['input'], outputNames: ['output'],
    async run(){ return { output: { data: new Float32Array(51), dims: [1, 17, 3] } }; },
  };
  const ort = { Tensor: class Tensor { constructor(type,data,dims){ this.type=type;this.data=data;this.dims=dims; } } };
  const blob = { size: 4, async arrayBuffer(){ return new Uint8Array([1,2,3,4]).buffer; } };
  await assert.rejects(estimatePoseOnCpu({
    ort, session, imageBlob: blob, createBitmap: async () => bitmap,
    canvasFactory: () => ({ width: 0, height: 0, getContext: () => context }),
    digest: async () => 'a'.repeat(64),
  }), /Float32 \[1,1,17,3\]/);
  assert.equal(closed, true);
});

test('estimatePoseOnCpu adapts a valid 17-keypoint tensor and closes bitmap', async () => {
  let closed = false;
  const bitmap = { width: 100, height: 200, close(){ closed = true; } };
  const context = {
    fillRect(){}, drawImage(){},
    getImageData(){ return { data: new Uint8ClampedArray(192 * 192 * 4) }; },
  };
  const values = new Float32Array(51);
  for (let i = 0; i < 17; i++) {
    values[i * 3] = 0.5;
    values[i * 3 + 1] = 0.5;
    values[i * 3 + 2] = 0.9;
  }
  const session = {
    inputNames: ['input'], outputNames: ['output'],
    async run(feeds) {
      assert.equal(feeds.input.type, 'int32');
      assert.deepEqual(feeds.input.dims, [1, 192, 192, 3]);
      return { output: { data: values, dims: [1, 1, 17, 3] } };
    },
  };
  const ort = { Tensor: class Tensor { constructor(type,data,dims){ this.type=type;this.data=data;this.dims=dims; } } };
  const blob = { size: 4, async arrayBuffer(){ return new Uint8Array([1,2,3,4]).buffer; } };
  const result = await estimatePoseOnCpu({
    ort, session, imageBlob: blob, createBitmap: async () => bitmap,
    canvasFactory: () => ({ width: 0, height: 0, getContext: () => context }),
    digest: async () => 'a'.repeat(64),
  });
  assert.equal(result.keypoints.length, 17);
  assert.equal(result.detectedKeypointCount, 17);
  assert.equal(result.imageBytesUploaded, false);
  assert.equal(closed, true);
});

test('createMoveNetCpuSession rejects wrong ONNX input dtype and shape', async () => {
  let released = false;
  const ort = { Tensor: function Tensor(){}, InferenceSession: { create: async () => ({
    inputNames: ['images'], outputNames: ['output_0'],
    inputMetadata: [{ isTensor: true, type: 'float32', shape: [1, 3, 192, 192] }],
    outputMetadata: [{ isTensor: true, type: 'float32', shape: [1, 1, 17, 3] }],
    release: async () => { released = true; },
  }) } };
  await assert.rejects(createMoveNetCpuSession({
    ort, modelBytes: new Uint8Array([1]), digest: async () => HASH,
  }), /中繼資料/);
  assert.equal(released, true);
});
