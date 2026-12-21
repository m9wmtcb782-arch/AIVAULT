import test from 'node:test';
import assert from 'node:assert/strict';
import { createCpuRuntime } from '../compute-core/cpu-runtime.mjs';
import { createBackendRegistry, createCpuBackend, executeWithBackend } from '../compute-core/backend-registry.mjs';

const graph = {
  ir_version: 'aaca.ir.v1',
  graph_id: 'backend-dispatch-test',
  inputs: [{ name: 'x', dtype: 'float32', shape: [2] }],
  nodes: [{ id: 'y', op: 'relu', inputs: ['x'] }],
  outputs: ['y'],
};

test('registers and lists the CPU backend through a stable contract', () => {
  const runtime = createCpuRuntime();
  const registry = createBackendRegistry();
  registry.register(createCpuBackend(runtime));
  assert.equal(registry.list()[0].id, 'aivault-cpu');
  assert.ok(registry.list()[0].capabilities.includes('relu'));
});

test('dispatches graph to a backend satisfying required operators', () => {
  const runtime = createCpuRuntime();
  const registry = createBackendRegistry();
  registry.register(createCpuBackend(runtime));
  const backend = registry.select(['relu']);
  const result = executeWithBackend(graph, registry, {
    x: runtime.tensor([-2, 3], [2]),
  });
  assert.equal(result.backend, 'aivault-cpu');
  assert.deepEqual(Array.from(result.outputs.y.data), [0, 3]);
  assert.equal(result.status, 'COMPLETED');
  assert.equal(backend.id, 'aivault-cpu');
});

test('rejects duplicate IDs, malformed backends and missing capabilities', () => {
  const runtime = createCpuRuntime();
  const registry = createBackendRegistry();
  registry.register(createCpuBackend(runtime));
  assert.throws(() => registry.register(createCpuBackend(runtime)), /已註冊/);
  assert.throws(() => registry.register({ id: 'broken', version: '1', capabilities: [] }), /缺少方法/);
  const limited = createBackendRegistry();
  limited.register({
    id: 'minimal',
    version: '1',
    capabilities: ['add'],
    runGraph: () => { throw new Error('should not execute'); },
  });
  assert.throws(() => executeWithBackend(graph, limited, {
    x: runtime.tensor([-2, 3], [2]),
  }), /缺少算子能力/);
});

test('explicit backend selection rejects unknown IDs', () => {
  const runtime = createCpuRuntime();
  const registry = createBackendRegistry();
  registry.register(createCpuBackend(runtime));
  assert.throws(() => executeWithBackend(graph, registry, {
    x: runtime.tensor([-2, 3], [2]),
  }, { backendId: 'missing-device' }), /找不到 backend/);
});
