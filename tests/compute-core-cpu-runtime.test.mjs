import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCpuRuntime, CPU_BACKEND, CPU_RUNTIME_VERSION } from '../compute-core/cpu-runtime.mjs';

const runtime = (options) => createCpuRuntime(options);

test('runtime identifies itself as first-party CPU FP32 and exposes bounded capabilities', () => {
  const cpu = runtime();
  assert.equal(cpu.backend, CPU_BACKEND);
  assert.equal(cpu.version, CPU_RUNTIME_VERSION);
  assert.ok(cpu.capabilities.includes('matmul'));
  assert.ok(cpu.capabilities.includes('static-graph'));
  assert.equal(cpu.capabilities.includes('model-inference'), false);
});

test('tensor validates shape, length, finite values and copies caller memory', () => {
  const cpu = runtime();
  const source = new Float32Array([1, 2, 3, 4]);
  const tensor = cpu.tensor(source, [2, 2]);
  source[0] = 99;
  assert.deepEqual(tensor.shape, [2, 2]);
  assert.deepEqual(Array.from(tensor.data), [1, 2, 3, 4]);
  assert.throws(() => cpu.tensor([1, 2], [2, 2]), /長度/);
  assert.throws(() => cpu.tensor([1, NaN], [2]), /有限數值/);
  assert.throws(() => cpu.tensor([1], [0]), /正整數/);
});

test('blocked CPU matmul returns the correct FP32 matrix', () => {
  const cpu = runtime();
  const a = cpu.tensor([1, 2, 3, 4, 5, 6], [2, 3]);
  const b = cpu.tensor([7, 8, 9, 10, 11, 12], [3, 2]);
  const result = cpu.execute('matmul', [a, b]);
  assert.deepEqual(result.shape, [2, 2]);
  assert.deepEqual(Array.from(result.output.data), [58, 64, 139, 154]);
  assert.equal(result.backend, 'aivault-cpu');
  assert.equal(result.dtype, 'float32');
});

test('add, ReLU, stable softmax and sum execute as real CPU operations', () => {
  const cpu = runtime();
  const a = cpu.tensor([-2, 0, 2], [3]);
  const b = cpu.tensor([1, 1, 1], [3]);
  assert.deepEqual(Array.from(cpu.execute('add', [a, b]).output.data), [-1, 1, 3]);
  assert.deepEqual(Array.from(cpu.execute('relu', [a]).output.data), [0, 0, 2]);
  const probs = cpu.execute('softmax', [cpu.tensor([1000, 1001, 1002], [3])]).output.data;
  assert.ok(probs.every(Number.isFinite));
  assert.ok(Math.abs(probs.reduce((s, v) => s + v, 0) - 1) < 1e-6);
  assert.equal(cpu.execute('sum', [b]).output.data[0], 3);
});

test('static graph composes matmul and ReLU without dynamic code', () => {
  const cpu = runtime();
  const graph = cpu.runGraph({
    inputs: {
      left: cpu.tensor([1, -2, 3, -4], [2, 2]),
      right: cpu.tensor([1, 0, 0, 1], [2, 2]),
    },
    nodes: [
      { id: 'product', op: 'matmul', inputs: ['left', 'right'] },
      { id: 'activation', op: 'relu', inputs: ['product'] },
    ],
    outputs: ['activation'],
  });
  assert.equal(graph.status, 'COMPLETED');
  assert.deepEqual(Array.from(graph.outputs.activation.data), [1, 0, 3, 0]);
  assert.equal(graph.model_inference, 'NOT_IMPLEMENTED');
  assert.equal(graph.nodes.length, 2);
});

test('graph rejects unknown references, duplicate IDs, unsupported ops and oversized graphs', () => {
  const cpu = runtime({ maxGraphNodes: 1 });
  const input = cpu.tensor([1], [1]);
  assert.throws(() => cpu.runGraph({ inputs: { x: input }, nodes: [{ id: 'y', op: 'relu', inputs: ['missing'] }], outputs: ['y'] }), /不存在/);
  assert.throws(() => cpu.runGraph({ inputs: { x: input }, nodes: [{ id: 'x', op: 'relu', inputs: ['x'] }], outputs: ['x'] }), /重複/);
  assert.throws(() => cpu.runGraph({ inputs: { x: input }, nodes: [{ id: 'y', op: 'remote-code', inputs: ['x'] }], outputs: ['y'] }), /不支援/);
  assert.throws(() => cpu.runGraph({ inputs: { x: input }, nodes: [{ id: 'a', op: 'relu', inputs: ['x'] }, { id: 'b', op: 'relu', inputs: ['a'] }], outputs: ['b'] }), /不得超過/);
});

test('runtime rejects implicit broadcasting, incompatible matmul and memory-limit violations', () => {
  const cpu = runtime({ maxElements: 4, maxTensorBytes: 16 });
  const a = cpu.tensor([1, 2], [2]);
  const b = cpu.tensor([1, 2, 3, 4], [2, 2]);
  assert.throws(() => cpu.execute('add', [a, b]), /相同 shape/);
  const incompatible = cpu.tensor([1, 2, 3], [3, 1]);
  assert.throws(() => cpu.execute('matmul', [b, incompatible]), /相容/);
  assert.throws(() => cpu.tensor([1, 2, 3, 4, 5], [5]), /上限/);
  assert.throws(() => createCpuRuntime({ maxElements: 0 }), /正安全整數/);
});
