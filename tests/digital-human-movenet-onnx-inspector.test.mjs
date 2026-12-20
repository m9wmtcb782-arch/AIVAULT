import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectMoveNetOnnx } from '../digital-human/movenet-onnx-inspector.mjs';
import { MOVENET_SINGLEPOSE_LIGHTNING } from '../digital-human/pose-contract.mjs';

const bytes = new Uint8Array([1, 2, 3]);
const digest = async () => MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256;

function runtime(overrides = {}) {
  return {
    InferenceSession: {
      create: async () => ({
        inputNames: ['images'],
        outputNames: ['Identity'],
        inputMetadata: [{ type: 'int32', dims: [1, 192, 192, 3] }],
        outputMetadata: [{ type: 'float32', dims: [1, 1, 17, 3] }],
        release: async () => {},
        ...overrides,
      }),
    },
  };
}

test('verifies checksum and reports actual runtime graph interface', async () => {
  const result = await inspectMoveNetOnnx({ ort: runtime(), modelBytes: bytes, digest });
  assert.equal(result.inputs[0].name, 'images');
  assert.equal(result.inputs[0].type, 'int32');
  assert.deepEqual(result.inputs[0].dims, [1, 192, 192, 3]);
  assert.equal(result.outputs[0].name, 'Identity');
  assert.equal(result.outputs[0].type, 'float32');
  assert.deepEqual(result.outputs[0].dims, [1, 1, 17, 3]);
  assert.equal(result.inferenceExecuted, false);
});

test('does not invent metadata when runtime does not expose it', async () => {
  const result = await inspectMoveNetOnnx({
    ort: runtime({ inputMetadata: undefined, outputMetadata: undefined }),
    modelBytes: bytes, digest,
  });
  assert.equal(result.inputs[0].available, false);
  assert.equal(result.outputs[0].available, false);
  assert.equal(result.metadataExposedByRuntime, false);
});

test('rejects a model with an incorrect checksum', async () => {
  await assert.rejects(
    inspectMoveNetOnnx({ ort: runtime(), modelBytes: bytes, digest: async () => '0'.repeat(64) }),
    /SHA-256/,
  );
});

test('rejects invalid model bytes and oversized model data', async () => {
  await assert.rejects(inspectMoveNetOnnx({ ort: runtime(), modelBytes: [] , digest }), /模型資料/);
  await assert.rejects(inspectMoveNetOnnx({
    ort: runtime(), modelBytes: new Uint8Array(20 * 1024 * 1024 + 1), digest,
  }), /大小超出/);
});

test('rejects runtime sessions without graph node lists', async () => {
  await assert.rejects(inspectMoveNetOnnx({
    ort: { InferenceSession: { create: async () => ({ inputNames: null, outputNames: [] }) } },
    modelBytes: bytes, digest,
  }), /節點清單/);
});
