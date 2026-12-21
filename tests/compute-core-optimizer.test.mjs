import test from 'node:test';
import assert from 'node:assert/strict';
import { createCpuRuntime } from '../compute-core/cpu-runtime.mjs';
import { optimizeGraphIR } from '../compute-core/optimizer.mjs';
import { executeGraphIR } from '../compute-core/ir.mjs';

const graph = {
  ir_version: 'aaca.ir.v1',
  graph_id: 'optimizer-example',
  inputs: [
    { name: 'a', dtype: 'float32', shape: [2, 2] },
    { name: 'b', dtype: 'float32', shape: [2, 2] },
    { name: 'unused_input', dtype: 'float32', shape: [1] },
  ],
  nodes: [
    { id: 'live_product', op: 'matmul', inputs: ['a', 'b'] },
    { id: 'dead_relu', op: 'relu', inputs: ['a'] },
    { id: 'live_activation', op: 'relu', inputs: ['live_product'] },
    { id: 'dead_sum', op: 'sum', inputs: ['dead_relu'] },
  ],
  outputs: ['live_activation'],
};

test('removes only nodes outside the output dependency closure', () => {
  const result = optimizeGraphIR(graph);
  assert.deepEqual(result.graph.nodes.map(node => node.id), ['live_product', 'live_activation']);
  assert.deepEqual(result.graph.inputs.map(input => input.name), ['a', 'b']);
  assert.equal(result.report.removed_node_count, 2);
  assert.equal(result.report.removed_input_count, 1);
  assert.equal(result.report.semantic_rewrite, false);
});

test('optimized and original graphs produce identical output', () => {
  const cpu = createCpuRuntime();
  const tensors = {
    a: cpu.tensor([1, 2, 3, 4], [2, 2]),
    b: cpu.tensor([5, 6, 7, 8], [2, 2]),
    unused_input: cpu.tensor([99], [1]),
  };
  const optimized = optimizeGraphIR(graph).graph;
  const originalResult = executeGraphIR(graph, cpu, tensors);
  const optimizedResult = executeGraphIR(optimized, cpu, {
    a: tensors.a,
    b: tensors.b,
  });
  assert.deepEqual(
    Array.from(optimizedResult.outputs.live_activation.data),
    Array.from(originalResult.outputs.live_activation.data),
  );
});

test('keeps all dependencies when multiple outputs are declared', () => {
  const multiOutput = {
    ...graph,
    outputs: ['live_activation', 'dead_sum'],
  };
  const result = optimizeGraphIR(multiOutput);
  assert.deepEqual(result.graph.outputs, ['live_activation', 'dead_sum']);
  assert.equal(result.graph.nodes.length, 4);
  assert.equal(result.report.removed_node_count, 0);
});

test('rejects invalid IR instead of optimizing malformed graphs', () => {
  assert.throws(() => optimizeGraphIR({ ...graph, ir_version: 'future' }));
});
