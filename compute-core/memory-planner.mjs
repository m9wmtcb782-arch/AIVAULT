import { validateGraphIR } from './ir.mjs';

/** Estimate intermediate FP32 tensor lifetimes; this is a plan, not execution. */
export function planGraphMemory(ir, options = {}) {
  const graph = validateGraphIR(ir, options);
  const nodeIndex = new Map(graph.nodes.map((node, index) => [node.id, index]));
  const graphOutputs = new Set(graph.outputs);
  const lastUse = new Map();
  for (const input of graph.inputs) lastUse.set(input.name, -1);
  for (let index = 0; index < graph.nodes.length; index += 1) lastUse.set(graph.nodes[index].id, index);
  for (let index = 0; index < graph.nodes.length; index += 1) {
    for (const name of graph.nodes[index].inputs) lastUse.set(name, index);
  }
  for (const name of graph.outputs) lastUse.set(name, graph.nodes.length);

  const allocations = graph.nodes.map((node, index) => {
    const shape = node.output_shape;
    const elements = shape.reduce((total, dim) => total * dim, 1);
    return {
      value: node.id, allocate_at: index, release_after: lastUse.get(node.id),
      shape: [...shape], elements, bytes: elements * Float32Array.BYTES_PER_ELEMENT,
      retained_as_output: graphOutputs.has(node.id),
    };
  });
  let liveBytes = 0;
  let peakLiveBytes = 0;
  const timeline = graph.nodes.map((node, index) => {
    const allocation = allocations[index];
    liveBytes += allocation.bytes;
    peakLiveBytes = Math.max(peakLiveBytes, liveBytes);
    const released = allocations.filter(item => item.release_after === index && !item.retained_as_output);
    const releasedBytes = released.reduce((sum, item) => sum + item.bytes, 0);
    liveBytes -= releasedBytes;
    return Object.freeze({
      node: node.id, allocate_bytes: allocation.bytes,
      release_values: Object.freeze(released.map(item => item.value)),
      release_bytes: releasedBytes, live_bytes_after: liveBytes,
    });
  });
  const totalIntermediateBytes = allocations.reduce((sum, item) => sum + item.bytes, 0);
  return Object.freeze({
    graph_id: graph.graph_id, dtype: 'float32', allocations: Object.freeze(allocations.map(item => Object.freeze(item))),
    timeline: Object.freeze(timeline), total_intermediate_bytes: totalIntermediateBytes,
    estimated_peak_live_bytes: peakLiveBytes,
    externally_owned_inputs: Object.freeze(graph.inputs.map(input => input.name)),
    output_values_retained: Object.freeze([...graph.outputs]),
    status: 'PLAN_ONLY_NOT_EXECUTED',
  });
}