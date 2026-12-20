import test from 'node:test';
import assert from 'node:assert/strict';
import { createCpuRuntime } from '../compute-core/cpu-runtime.mjs';
import { createTensorMemoryManager } from '../compute-core/tensor-memory.mjs';
import { createManagedGraphExecutor } from '../compute-core/managed-graph-executor.mjs';

const graph = {
  ir_version: 'aaca.ir.v1', graph_id: 'managed_lifecycle',
  inputs: [{ name: 'a', dtype: 'float32', shape: [2, 2] }],
  nodes: [{ id: 'b', op: 'relu', inputs: ['a'] }, { id: 'c', op: 'sum', inputs: ['b'] }],
  outputs: ['c'],
};

test('managed graph releases intermediate node tensors at last use', () => {
  const manager = createTensorMemoryManager({ maxBytes: 1024, maxCachedBytes: 1024 });
  const runtime = createCpuRuntime({ memoryManager: manager });
  const input = createCpuRuntime().tensor([-1, 2, 3, -4], [2, 2]);
  const result = createManagedGraphExecutor({ runtime, memoryManager: manager }).run(graph, { a: input });
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.outputs.c.data[0], 5);
  assert.equal(result.memory.released_tensor_count, 1);
  assert.equal(result.memory.active_bytes_after, 4);
  assert.equal(manager.stats().active_bytes, 4);
  assert.equal(result.releaseOutputs(), true);
  assert.equal(manager.stats().active_bytes, 0);
  assert.equal(result.releaseOutputs(), false);
});

test('managed graph preflight rejects a peak larger than its memory budget', () => {
  const manager = createTensorMemoryManager({ maxBytes: 16, maxCachedBytes: 0 });
  const runtime = createCpuRuntime({ memoryManager: manager });
  const input = createCpuRuntime().tensor([1, 2, 3, 4], [2, 2]);
  const executor = createManagedGraphExecutor({ runtime, memoryManager: manager });
  assert.throws(() => executor.run(graph, { a: input }), /記憶體額度/);
  assert.equal(manager.stats().active_bytes, 0);
});

test('runtime allocator enforces its byte cap', () => {
  const manager = createTensorMemoryManager({ maxBytes: 16, maxCachedBytes: 0 });
  const runtime = createCpuRuntime({ memoryManager: manager });
  assert.throws(() => runtime.tensor([1, 2, 3, 4, 5], [5]), /記憶體額度/);
  assert.equal(manager.stats().active_bytes, 0);
});

test('executor preserves caller-owned inputs even when they use the same manager', () => {
  const manager = createTensorMemoryManager({ maxBytes: 1024 });
  const runtime = createCpuRuntime({ memoryManager: manager });
  const input = runtime.tensor([-1, 2, 3, -4], [2, 2]);
  const executor = createManagedGraphExecutor({ runtime, memoryManager: manager });
  const result = executor.run(graph, { a: input });
  assert.equal(manager.stats().active_bytes, 20);
  result.releaseOutputs();
  assert.equal(manager.stats().active_bytes, 16);
  assert.equal(runtime.releaseTensor(input), true);
  assert.equal(manager.stats().active_bytes, 0);
});

test('executor rejects runtime not connected to the supplied manager', () => {
  const manager = createTensorMemoryManager({ maxBytes: 1024 });
  assert.throws(() => createManagedGraphExecutor({ runtime: createCpuRuntime(), memoryManager: manager }), /managed memory/);
});

test('execution failure releases already allocated intermediate tensors', () => {
  const manager = createTensorMemoryManager({ maxBytes: 1024 });
  const runtime = createCpuRuntime({ memoryManager: manager });
  const input = createCpuRuntime().tensor([-1, 2, 3, -4], [2, 2]);
  const failingGraph = {
    ...graph,
    nodes: [{ id: 'b', op: 'relu', inputs: ['a'] }, { id: 'c', op: 'matmul', inputs: ['b', 'b'] }],
    outputs: ['c'],
  };
  const executor = createManagedGraphExecutor({ runtime, memoryManager: manager });
  const overflowingInput = createCpuRuntime().tensor([1e30, 1e30, 1e30, 1e30], [2, 2]);
  assert.throws(() => executor.run(failingGraph, { a: overflowingInput }), /非有限數值/);
  assert.equal(manager.stats().active_bytes, 0);
});