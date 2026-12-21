import test from 'node:test';
import assert from 'node:assert/strict';
import { createCpuRuntime } from '../compute-core/cpu-runtime.mjs';
import { AACA_IR_VERSION, validateGraphIR, executeGraphIR } from '../compute-core/ir.mjs';

const valid = {
  ir_version: AACA_IR_VERSION,
  graph_id: 'two-layer-basic',
  inputs: [
    { name: 'left', dtype: 'float32', shape: [2, 2] },
    { name: 'right', dtype: 'float32', shape: [2, 2] },
  ],
  nodes: [
    { id: 'product', op: 'matmul', inputs: ['left', 'right'] },
    { id: 'activated', op: 'relu', inputs: ['product'] },
    { id: 'total', op: 'sum', inputs: ['activated'] },
  ],
  outputs: ['activated', 'total'],
};

test('validates versioned graph and infers output shapes', () => {
  const graph = validateGraphIR(valid);
  assert.deepEqual(graph.value_shapes.product, [2, 2]);
  assert.deepEqual(graph.value_shapes.total, [1]);
  assert.equal(Object.isFrozen(graph.nodes), true);
});

test('executes IR using caller-provided CPU tensors', () => {
  const cpu = createCpuRuntime();
  const result = executeGraphIR(valid, cpu, {
    left: cpu.tensor([1, 2, 3, 4], [2, 2]),
    right: cpu.tensor([5, 6, 7, 8], [2, 2]),
  });
  assert.deepEqual(Array.from(result.outputs.activated.data), [19, 22, 43, 50]);
  assert.deepEqual(Array.from(result.outputs.total.data), [134]);
  assert.equal(result.ir_version, AACA_IR_VERSION);
});

test('rejects unknown operators, future references and unknown fields', () => {
  assert.throws(() => validateGraphIR({ ...valid, nodes: [{ id: 'x', op: 'custom', inputs: ['left'] }] }));
  assert.throws(() => validateGraphIR({ ...valid, nodes: [{ id: 'x', op: 'relu', inputs: ['later'] }] }));
  assert.throws(() => validateGraphIR({ ...valid, extra: true }));
});

test('rejects incompatible shapes, dtypes and missing or extra tensors', () => {
  assert.throws(() => validateGraphIR({
    ...valid, nodes: [{ id: 'bad', op: 'matmul', inputs: ['left', 'right'] }],
    inputs: [{ name: 'left', dtype: 'float32', shape: [2, 3] },
      { name: 'right', dtype: 'float32', shape: [2, 2] }], outputs: ['bad'],
  }));
  const cpu = createCpuRuntime();
  assert.throws(() => executeGraphIR(valid, cpu, {
    left: cpu.tensor([1, 2, 3, 4], [2, 2]),
  }));
  assert.throws(() => executeGraphIR(valid, cpu, {
    left: cpu.tensor([1, 2, 3, 4], [2, 2]),
    right: cpu.tensor([1, 2, 3, 4], [4, 1]),
  }));
});

test('rejects resource-limit violations and duplicate names', () => {
  assert.throws(() => validateGraphIR(valid, { maxNodes: 1 }));
  assert.throws(() => validateGraphIR({
    ...valid, inputs: [...valid.inputs, { name: 'left', dtype: 'float32', shape: [1] }],
  }));
});
