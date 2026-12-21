import { validateGraphIR } from './ir.mjs';

/**
 * Conservative graph optimizer.
 * v1 only removes nodes and inputs that cannot contribute to declared outputs.
 * It preserves the relative order and semantics of all retained operations.
 */
export function optimizeGraphIR(ir, options = {}) {
  const validated = validateGraphIR(ir, options);
  const required = new Set(validated.outputs);
  const retainedNodes = new Set();

  for (let index = validated.nodes.length - 1; index >= 0; index -= 1) {
    const node = validated.nodes[index];
    if (!required.has(node.id)) continue;
    retainedNodes.add(node.id);
    for (const input of node.inputs) required.add(input);
  }

  const nodes = validated.nodes
    .filter(node => retainedNodes.has(node.id))
    .map(node => ({
      id: node.id,
      op: node.op,
      inputs: [...node.inputs],
    }));

  const inputs = validated.inputs
    .filter(input => required.has(input.name))
    .map(input => ({
      name: input.name,
      dtype: input.dtype,
      shape: [...input.shape],
    }));

  const optimized = {
    ir_version: validated.ir_version,
    graph_id: validated.graph_id,
    inputs,
    nodes,
    outputs: [...validated.outputs],
  };

  const normalized = validateGraphIR(optimized, options);
  return Object.freeze({
    graph: normalized,
    report: Object.freeze({
      pass: 'dead-code-elimination',
      original_node_count: validated.nodes.length,
      optimized_node_count: normalized.nodes.length,
      removed_node_count: validated.nodes.length - normalized.nodes.length,
      original_input_count: validated.inputs.length,
      optimized_input_count: normalized.inputs.length,
      removed_input_count: validated.inputs.length - normalized.inputs.length,
      semantic_rewrite: false,
      status: 'OPTIMIZED',
    }),
  });
}
