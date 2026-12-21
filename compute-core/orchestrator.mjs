import { validateGraphIR } from './ir.mjs';
import { planGraphMemory } from './memory-planner.mjs';
import { executeWithBackend } from './backend-registry.mjs';

/**
 * Coordinates validation, memory preflight, host input copies, backend dispatch
 * and execution. Memory planning is advisory; it does not cap runtime allocations.
 */
export function createComputeOrchestrator({ runtime, registry, transferManager, maxEstimatedPeakBytes = 64 * 1024 * 1024 } = {}) {
  if (!runtime || typeof runtime.tensor !== 'function' || typeof runtime.runGraph !== 'function') {
    throw new TypeError('需要相容的 AIVAULT runtime');
  }
  if (!registry || typeof registry.get !== 'function' || typeof registry.select !== 'function') {
    throw new TypeError('需要 AACA backend registry');
  }
  if (!transferManager || typeof transferManager.transfer !== 'function') {
    throw new TypeError('需要 AACA transfer manager');
  }
  if (!Number.isSafeInteger(maxEstimatedPeakBytes) || maxEstimatedPeakBytes < 1) {
    throw new RangeError('maxEstimatedPeakBytes 必須是正安全整數');
  }

  function run(ir, inputTensors, { backendId, irOptions = {} } = {}) {
    const started = performance.now();
    const graph = validateGraphIR(ir, irOptions);
    const memoryPlan = planGraphMemory(ir, irOptions);
    if (memoryPlan.estimated_peak_live_bytes > maxEstimatedPeakBytes) {
      throw new RangeError('估計中間張量峰值超過執行政策上限');
    }
    const copiedInputs = Object.create(null);
    const transferRecords = [];
    for (const input of graph.inputs) {
      const tensor = inputTensors?.[input.name];
      if (!tensor || tensor.dtype !== input.dtype ||
          !Array.isArray(tensor.shape) || tensor.shape.length !== input.shape.length ||
          !input.shape.every((dimension, index) => tensor.shape[index] === dimension) ||
          !(tensor.data instanceof Float32Array)) {
        throw new TypeError('輸入 Tensor 規格不符：' + input.name);
      }
      const transfer = transferManager.transfer(tensor.data, { from: 'host', to: 'host', dtype: 'float32' });
      copiedInputs[input.name] = runtime.tensor(transfer.data, input.shape);
      transferRecords.push(Object.freeze({
        input: input.name, bytes: transfer.bytes, duration_ms: transfer.duration_ms, provider: transfer.provider,
      }));
    }
    const result = executeWithBackend(ir, registry, copiedInputs, { backendId, irOptions });
    return Object.freeze({
      ...result,
      orchestration: Object.freeze({
        pipeline: Object.freeze(['IR_VALIDATION', 'MEMORY_PREFLIGHT', 'HOST_INPUT_COPY', 'BACKEND_DISPATCH', 'GRAPH_EXECUTION']),
        memory_plan_status: memoryPlan.status,
        estimated_peak_live_bytes: memoryPlan.estimated_peak_live_bytes,
        max_estimated_peak_bytes: maxEstimatedPeakBytes,
        transfers: Object.freeze(transferRecords),
        total_elapsed_ms: Math.max(0, performance.now() - started),
        memory_limit_scope: 'ESTIMATE_ONLY_RUNTIME_ALLOCATION_NOT_ENFORCED',
      }),
    });
  }

  return Object.freeze({ run });
}