import test from 'node:test';
import assert from 'node:assert/strict';
import { createTensorMemoryManager } from '../compute-core/tensor-memory.mjs';
import { planGraphMemory } from '../compute-core/memory-planner.mjs';

test('allocates bounded FP32 buffers and reports accounting', () => {
  const manager = createTensorMemoryManager({ maxBytes: 64, maxCachedBytes: 32 });
  const lease = manager.allocate(8, { label: 'activation' });
  assert.equal(lease.byteLength, 32);
  assert.equal(manager.stats().active_bytes, 32);
  assert.equal(lease.release(), true);
  assert.equal(lease.release(), false);
  assert.equal(manager.stats().cached_bytes, 32);
});

test('reuses exact-size buffers and zeroes stale values', () => {
  const manager = createTensorMemoryManager({ maxBytes: 64, maxCachedBytes: 64 });
  const first = manager.allocate(4);
  first.data[0] = 99;
  const oldBuffer = first.data.buffer;
  first.release();
  const second = manager.allocate(4);
  assert.equal(second.data.buffer, oldBuffer);
  assert.equal(second.data[0], 0);
  second.release();
});

test('enforces allocation budget and can clear idle cache', () => {
  const manager = createTensorMemoryManager({ maxBytes: 16, maxCachedBytes: 16 });
  const lease = manager.allocate(4);
  assert.throws(() => manager.allocate(1), /額度不足/);
  lease.release();
  assert.equal(manager.clearCache(), 16);
  assert.equal(manager.stats().allocated_bytes, 0);
});

test('does not cache buffers above cache budget and validates input', () => {
  const manager = createTensorMemoryManager({ maxBytes: 32, maxCachedBytes: 8 });
  const lease = manager.allocate(4);
  lease.release();
  assert.equal(manager.stats().allocated_bytes, 0);
  assert.throws(() => manager.allocate(0), /正安全整數/);
});

test('plans internal tensor lifetimes and retains graph outputs', () => {
  const ir = {
    ir_version: 'aaca.ir.v1', graph_id: 'memory-plan-test',
    inputs: [{ name: 'x', dtype: 'float32', shape: [2] }],
    nodes: [
      { id: 'a', op: 'relu', inputs: ['x'] },
      { id: 'b', op: 'softmax', inputs: ['a'] },
      { id: 'c', op: 'sum', inputs: ['b'] },
    ],
    outputs: ['c'],
  };
  const plan = planGraphMemory(ir);
  assert.equal(plan.status, 'PLAN_ONLY_NOT_EXECUTED');
  assert.equal(plan.allocations.length, 3);
  assert.deepEqual(plan.timeline[1].release_values, ['a']);
  assert.deepEqual(plan.output_values_retained, ['c']);
  assert.equal(plan.estimated_peak_live_bytes, 16);
  assert.ok(plan.timeline[0].live_bytes_after > 0);
});

test('rejects invalid IR rather than planning unknown operations', () => {
  assert.throws(() => planGraphMemory({}), /不支援的 AACA IR 版本/);
});