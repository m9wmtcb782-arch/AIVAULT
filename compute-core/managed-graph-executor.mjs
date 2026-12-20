import { validateGraphIR } from './ir.mjs';
import { planGraphMemory } from './memory-planner.mjs';

export function createManagedGraphExecutor({ runtime, memoryManager, maxEstimatedPeakBytes } = {}) {
  if (!runtime || typeof runtime.execute !== 'function' || typeof runtime.releaseTensor !== 'function' || runtime.managedMemory !== true) {
    throw new TypeError('runtime 必須是啟用 managed memory 的 AIVAULT CPU Runtime');
  }
  if (!memoryManager || typeof memoryManager.stats !== 'function') throw new TypeError('需要 AACA TensorMemoryManager');
  if (runtime.memoryManager !== memoryManager) throw new TypeError('runtime 與 executor 必須使用同一個記憶體管理器');
  if (maxEstimatedPeakBytes !== undefined && (!Number.isSafeInteger(maxEstimatedPeakBytes) || maxEstimatedPeakBytes < 1)) {
    throw new RangeError('maxEstimatedPeakBytes 必須是正安全整數');
  }

  function run(ir, inputTensors, { irOptions = {} } = {}) {
    const started = performance.now();
    const graph = validateGraphIR(ir, irOptions);
    const plan = planGraphMemory(ir, irOptions);
    const before = memoryManager.stats();
    const budget = maxEstimatedPeakBytes ?? before.max_bytes;
    if (plan.estimated_peak_live_bytes > budget || before.active_bytes + plan.estimated_peak_live_bytes > before.max_bytes) {
      throw new RangeError('圖的估計峰值與現有活動配置超過記憶體額度');
    }
    if (!inputTensors || typeof inputTensors !== 'object' || Array.isArray(inputTensors)) throw new TypeError('inputTensors 必須是物件');
    const expected = graph.inputs.map(item => item.name);
    const actual = Object.keys(inputTensors);
    if (actual.length !== expected.length || expected.some(name => !Object.hasOwn(inputTensors, name))) {
      throw new TypeError('輸入 Tensor 名稱必須與 IR inputs 完全一致');
    }
    for (const spec of graph.inputs) {
      const tensor = inputTensors[spec.name];
      if (!tensor || tensor.dtype !== spec.dtype || !Array.isArray(tensor.shape) ||
          tensor.shape.length !== spec.shape.length || !spec.shape.every((dim, index) => tensor.shape[index] === dim) ||
          !(tensor.data instanceof Float32Array) || tensor.data.length !== spec.shape.reduce((a, b) => a * b, 1)) {
        throw new TypeError('輸入 Tensor 規格不符：' + spec.name);
      }
    }

    const values = new Map(Object.entries(inputTensors));
    const inputNames = new Set(expected);
    const createdSet = new WeakSet();
    const lastUse = new Map();
    for (const spec of graph.inputs) lastUse.set(spec.name, -1);
    graph.nodes.forEach((node, index) => lastUse.set(node.id, index));
    graph.nodes.forEach((node, index) => node.inputs.forEach(name => lastUse.set(name, index)));
    graph.outputs.forEach(name => lastUse.set(name, graph.nodes.length));
    const outputNames = new Set(graph.outputs);
    const created = [];
    const records = [];
    let releasedCount = 0;
    let releasedBytes = 0;

    try {
      for (let index = 0; index < graph.nodes.length; index += 1) {
        const node = graph.nodes[index];
        const result = runtime.execute(node.op, node.inputs.map(name => values.get(name)));
        values.set(node.id, result.output);
        created.push(result.output);
        createdSet.add(result.output);
        records.push(Object.freeze({ id: node.id, op: node.op, shape: Object.freeze([...result.shape]), elapsed_ms: result.elapsed_ms }));
        for (const inputName of node.inputs) {
          if (lastUse.get(inputName) === index && !outputNames.has(inputName) && !inputNames.has(inputName)) {
            const tensor = values.get(inputName);
            if (tensor && runtime.releaseTensor(tensor)) {
              releasedCount += 1;
              releasedBytes += tensor.byteLength;
            }
          }
        }
      }
      const outputs = Object.fromEntries(graph.outputs.map(name => [name, values.get(name)]));
      let outputsReleased = false;
      const after = memoryManager.stats();
      return Object.freeze({
        status: 'COMPLETED', backend: runtime.backend, precision: 'FP32', graph_id: graph.graph_id,
        outputs: Object.freeze(outputs), nodes: Object.freeze(records),
        memory: Object.freeze({
          manager_max_bytes: after.max_bytes, active_bytes_before: before.active_bytes,
          active_bytes_after: after.active_bytes, cached_bytes_after: after.cached_bytes,
          estimated_peak_live_bytes: plan.estimated_peak_live_bytes,
          total_intermediate_bytes: plan.total_intermediate_bytes,
          released_tensor_count: releasedCount, released_bytes: releasedBytes,
          allocation_enforced: true,
          estimate_scope: 'INTERMEDIATE_NODE_OUTPUTS_ONLY_INPUTS_EXTERNALLY_OWNED',
        }),
        elapsed_ms: Math.max(0, performance.now() - started),
        releaseOutputs() {
          if (outputsReleased) return false;
          outputsReleased = true;
          let count = 0;
          for (const tensor of Object.values(outputs)) if (createdSet.has(tensor) && runtime.releaseTensor(tensor)) count += 1;
          return count > 0;
        },
      });
    } catch (error) {
      for (const tensor of created) runtime.releaseTensor(tensor);
      throw error;
    }
  }
  return Object.freeze({ run });
}