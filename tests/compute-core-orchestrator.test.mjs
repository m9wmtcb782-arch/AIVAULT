import test from 'node:test';
import assert from 'node:assert/strict';
import { createCpuRuntime } from '../compute-core/cpu-runtime.mjs';
import { createBackendRegistry, createCpuBackend } from '../compute-core/backend-registry.mjs';
import { createTransferManager, registerCpuHostTransfer } from '../compute-core/transfer-manager.mjs';
import { createComputeOrchestrator } from '../compute-core/orchestrator.mjs';

function setup(maxEstimatedPeakBytes = 1024) {
  const runtime = createCpuRuntime();
  const registry = createBackendRegistry();
  registry.register(createCpuBackend(runtime));
  const transferManager = createTransferManager();
  registerCpuHostTransfer(transferManager);
  return { runtime, transferManager, orchestrator: createComputeOrchestrator({ runtime, registry, transferManager, maxEstimatedPeakBytes }) };
}
const graph = {
  ir_version: 'aaca.ir.v1', graph_id: 'orchestrator-test',
  inputs: [{ name: 'x', dtype: 'float32', shape: [3] }],
  nodes: [{ id: 'y', op: 'relu', inputs: ['x'] }, { id: 'z', op: 'sum', inputs: ['y'] }],
  outputs: ['z'],
};

test('runs full validated CPU pipeline and reports each stage', () => {
  const { runtime, transferManager, orchestrator } = setup();
  const result = orchestrator.run(graph, { x: runtime.tensor([-2, 3, -4], [3]) });
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.backend, 'aivault-cpu');
  assert.equal(result.outputs.z.data[0], 3);
  assert.deepEqual(result.orchestration.pipeline, ['IR_VALIDATION', 'MEMORY_PREFLIGHT', 'HOST_INPUT_COPY', 'BACKEND_DISPATCH', 'GRAPH_EXECUTION']);
  assert.equal(result.orchestration.transfers.length, 1);
  assert.equal(transferManager.stats().transfer_count, 1);
});

test('rejects a graph whose estimated peak exceeds policy before copying inputs', () => {
  const { runtime, transferManager, orchestrator } = setup(4);
  assert.throws(() => orchestrator.run(graph, { x: runtime.tensor([1, 2, 3], [3]) }), /峰值超過/);
  assert.equal(transferManager.stats().transfer_count, 0);
});

test('rejects input shape mismatch before backend execution', () => {
  const { runtime, orchestrator } = setup();
  assert.throws(() => orchestrator.run(graph, { x: runtime.tensor([1, 2], [2]) }), /規格不符/);
});

test('rejects unsupported graph operator during IR validation', () => {
  const { runtime, orchestrator } = setup();
  const invalid = { ...graph, nodes: [{ id: 'y', op: 'unknown-op', inputs: ['x'] }] };
  assert.throws(() => orchestrator.run(invalid, { x: runtime.tensor([1, 2, 3], [3]) }), /不支援的算子/);
});

test('rejects missing transfer manager during construction', () => {
  const runtime = createCpuRuntime();
  const registry = createBackendRegistry();
  assert.throws(() => createComputeOrchestrator({ runtime, registry }), /transfer manager/);
});