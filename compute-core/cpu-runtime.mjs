/**
 * AIVAULT Compute Core — CPU Runtime v0.1
 * First-party deterministic FP32 tensor runtime. No network, native addon,
 * external model, paid API, eval, or dynamic code execution.
 *
 * This is a numerical runtime foundation, not yet a neural-network/model loader.
 */

export const CPU_RUNTIME_VERSION = '0.1.0';
export const CPU_BACKEND = 'aivault-cpu';
const DEFAULT_MAX_ELEMENTS = 1_000_000;
const DEFAULT_MAX_GRAPH_NODES = 256;
const DEFAULT_MAX_TENSOR_BYTES = 32 * 1024 * 1024;

function product(shape) {
  if (!Array.isArray(shape) || shape.length < 1 || shape.length > 8) {
    throw new TypeError('shape 必須是 1 至 8 維的正整數陣列');
  }
  let count = 1;
  for (const dim of shape) {
    if (!Number.isSafeInteger(dim) || dim <= 0) throw new RangeError('shape 維度必須是安全正整數');
    count *= dim;
    if (!Number.isSafeInteger(count)) throw new RangeError('tensor 元素數超出安全範圍');
  }
  return count;
}

function asFloat32(data, expectedLength) {
  if (!(Array.isArray(data) || ArrayBuffer.isView(data)) || data instanceof DataView) {
    throw new TypeError('tensor data 必須是數值陣列或 TypedArray');
  }
  if (data.length !== expectedLength) throw new RangeError('tensor data 長度與 shape 不符');
  const out = new Float32Array(expectedLength);
  for (let i = 0; i < expectedLength; i += 1) {
    const value = Number(data[i]);
    if (!Number.isFinite(value)) throw new TypeError(`tensor data[${i}] 不是有限數值`);
    out[i] = Math.fround(value);
  }
  return out;
}

export class Tensor {
  constructor(data, shape, { maxElements = DEFAULT_MAX_ELEMENTS, copyData = true } = {}) {
    const length = product(shape);
    if (!Number.isSafeInteger(maxElements) || maxElements < 1 || length > maxElements) {
      throw new RangeError(`tensor 超過元素上限 ${maxElements}`);
    }
    this.shape = Object.freeze([...shape]);
    this.dtype = 'float32';
    if (copyData) this.data = asFloat32(data, length);
    else {
      if (!(data instanceof Float32Array) || data.length !== length) throw new TypeError('borrowed tensor data 必須是長度相符的 Float32Array');
      for (let i = 0; i < data.length; i += 1) if (!Number.isFinite(data[i])) throw new TypeError('borrowed tensor data 含有非有限數值');
      this.data = data;
    }
    Object.freeze(this);
  }
  get size() { return this.data.length; }
  get byteLength() { return this.data.byteLength; }
  toJSON() { return { dtype: this.dtype, shape: [...this.shape], data: Array.from(this.data) }; }
}

function assertTensor(value, name = 'input') {
  if (!(value instanceof Tensor)) throw new TypeError(`${name} 必須是 AIVAULT Tensor`);
  return value;
}
function sameShape(a, b) {
  return a.shape.length === b.shape.length && a.shape.every((d, i) => d === b.shape[i]);
}

function matmul(a, b, makeTensor) {
  assertTensor(a, 'matmul A'); assertTensor(b, 'matmul B');
  if (a.shape.length !== 2 || b.shape.length !== 2 || a.shape[1] !== b.shape[0]) {
    throw new RangeError('matmul 需要相容的二維矩陣 [M,K] × [K,N]');
  }
  const [m, kSize] = a.shape;
  const n = b.shape[1];
  const out = new Float32Array(m * n);
  const tile = 32;
  for (let ii = 0; ii < m; ii += tile) {
    for (let kk = 0; kk < kSize; kk += tile) {
      for (let jj = 0; jj < n; jj += tile) {
        const iEnd = Math.min(ii + tile, m);
        const kEnd = Math.min(kk + tile, kSize);
        const jEnd = Math.min(jj + tile, n);
        for (let i = ii; i < iEnd; i += 1) {
          for (let k = kk; k < kEnd; k += 1) {
            const av = a.data[i * kSize + k];
            const bRow = k * n;
            const outRow = i * n;
            for (let j = jj; j < jEnd; j += 1) {
              const index = outRow + j;
              out[index] = Math.fround(out[index] + Math.fround(av * b.data[bRow + j]));
            }
          }
        }
      }
    }
  }
  return makeTensor(out, [m, n]);
}

function add(a, b, makeTensor) {
  assertTensor(a, 'add A'); assertTensor(b, 'add B');
  if (!sameShape(a, b)) throw new RangeError('add 目前只支援相同 shape，不做隱式 broadcasting');
  const out = new Float32Array(a.size);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.fround(a.data[i] + b.data[i]);
  return makeTensor(out, a.shape);
}
function relu(a, makeTensor) {
  assertTensor(a);
  const out = new Float32Array(a.size);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.max(0, a.data[i]);
  return makeTensor(out, a.shape);
}
function softmaxLastAxis(a, makeTensor) {
  assertTensor(a);
  const width = a.shape[a.shape.length - 1];
  const rows = a.size / width;
  const out = new Float32Array(a.size);
  for (let row = 0; row < rows; row += 1) {
    const offset = row * width;
    let max = -Infinity;
    for (let col = 0; col < width; col += 1) max = Math.max(max, a.data[offset + col]);
    let total = 0;
    for (let col = 0; col < width; col += 1) {
      const value = Math.exp(a.data[offset + col] - max);
      out[offset + col] = value;
      total += value;
    }
    if (!Number.isFinite(total) || total <= 0) throw new Error('softmax 正規化失敗');
    for (let col = 0; col < width; col += 1) out[offset + col] = Math.fround(out[offset + col] / total);
  }
  return makeTensor(out, a.shape);
}
function reduceSum(a, makeTensor) {
  assertTensor(a);
  let total = 0;
  for (let i = 0; i < a.size; i += 1) total = Math.fround(total + a.data[i]);
  return makeTensor([total], [1]);
}

export function createCpuRuntime({
  maxElements = DEFAULT_MAX_ELEMENTS,
  maxGraphNodes = DEFAULT_MAX_GRAPH_NODES,
  maxTensorBytes = DEFAULT_MAX_TENSOR_BYTES,
  memoryManager = null,
} = {}) {
  for (const [name, value] of Object.entries({ maxElements, maxGraphNodes, maxTensorBytes })) {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} 必須是正安全整數`);
  }
  if (memoryManager !== null && (typeof memoryManager.allocate !== 'function' || typeof memoryManager.stats !== 'function')) {
    throw new TypeError('memoryManager 必須提供 allocate 與 stats');
  }
  let allocatedBytes = 0;
  const tensorLeases = new WeakMap();
  const makeTensor = (data, shape) => {
    const length = product(shape);
    const bytes = length * Float32Array.BYTES_PER_ELEMENT;
    if (bytes > maxTensorBytes) throw new RangeError(`tensor 超過單一配置上限 ${maxTensorBytes} bytes`);
    if (length > maxElements) throw new RangeError(`tensor 超過元素上限 ${maxElements}`);
    let tensor;
    if (memoryManager) {
      const lease = memoryManager.allocate(length, { label: 'aivault-cpu-runtime-tensor' });
      try {
        lease.data.set(data);
        tensor = new Tensor(lease.data, shape, { maxElements, copyData: false });
        tensorLeases.set(tensor, lease);
      } catch (error) {
        lease.release();
        throw error;
      }
    } else {
      tensor = new Tensor(data, shape, { maxElements });
    }
    allocatedBytes += bytes;
    return tensor;
  };

  function execute(op, inputs) {
    if (!Array.isArray(inputs)) throw new TypeError('inputs 必須是陣列');
    const started = performance.now();
    let output;
    switch (op) {
      case 'matmul':
        if (inputs.length !== 2) throw new RangeError('matmul 需要兩個輸入');
        output = matmul(inputs[0], inputs[1], makeTensor); break;
      case 'add':
        if (inputs.length !== 2) throw new RangeError('add 需要兩個輸入');
        output = add(inputs[0], inputs[1], makeTensor); break;
      case 'relu':
        if (inputs.length !== 1) throw new RangeError('relu 需要一個輸入');
        output = relu(inputs[0], makeTensor); break;
      case 'softmax':
        if (inputs.length !== 1) throw new RangeError('softmax 需要一個輸入');
        output = softmaxLastAxis(inputs[0], makeTensor); break;
      case 'sum':
        if (inputs.length !== 1) throw new RangeError('sum 需要一個輸入');
        output = reduceSum(inputs[0], makeTensor); break;
      default: throw new Error(`不支援的運算：${String(op)}`);
    }
    return {
      backend: CPU_BACKEND, runtime_version: CPU_RUNTIME_VERSION, op,
      dtype: 'float32', shape: [...output.shape],
      elapsed_ms: Math.max(0, performance.now() - started), output,
    };
  }

  function runGraph({ inputs = {}, nodes = [], outputs = [] } = {}) {
    if (!Array.isArray(nodes) || nodes.length > maxGraphNodes) {
      throw new RangeError(`graph nodes 必須是陣列且不得超過 ${maxGraphNodes} 個`);
    }
    if (!Array.isArray(outputs) || outputs.length < 1) throw new TypeError('graph outputs 必須指定至少一個節點');
    const values = new Map();
    for (const [name, value] of Object.entries(inputs)) {
      if (!name || values.has(name)) throw new Error('輸入名稱無效或重複');
      values.set(name, assertTensor(value, `inputs.${name}`));
    }
    const ids = new Set(values.keys());
    const records = [];
    for (const node of nodes) {
      if (!node || typeof node.id !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(node.id)) {
        throw new TypeError('graph node id 格式錯誤');
      }
      if (ids.has(node.id)) throw new Error(`graph node id 重複：${node.id}`);
      if (!Array.isArray(node.inputs) || node.inputs.some(ref => typeof ref !== 'string' || !values.has(ref))) {
        throw new Error(`graph node ${node.id} 引用了不存在或尚未計算的輸入`);
      }
      const result = execute(node.op, node.inputs.map(ref => values.get(ref)));
      values.set(node.id, result.output);
      ids.add(node.id);
      records.push({ id: node.id, op: node.op, shape: result.shape, elapsed_ms: result.elapsed_ms });
    }
    const result = {};
    for (const name of outputs) {
      if (typeof name !== 'string' || !values.has(name)) throw new Error(`graph output 不存在：${String(name)}`);
      result[name] = values.get(name);
    }
    return {
      backend: CPU_BACKEND, runtime_version: CPU_RUNTIME_VERSION,
      status: 'COMPLETED', precision: 'FP32', nodes: records, outputs: result,
      allocation_bytes_total: allocatedBytes, model_inference: 'NOT_IMPLEMENTED',
    };
  }

  return Object.freeze({
    backend: CPU_BACKEND, version: CPU_RUNTIME_VERSION,
    capabilities: Object.freeze(['tensor-fp32', 'matmul', 'add', 'relu', 'softmax-last-axis', 'sum', 'static-graph']),
    limits: Object.freeze({ maxElements, maxGraphNodes, maxTensorBytes }),
    tensor(data, shape) { return makeTensor(data, shape); },
    execute, runGraph,
    releaseTensor(tensor) {
      const lease = tensorLeases.get(tensor);
      if (!lease) return false;
      tensorLeases.delete(tensor);
      return lease.release();
    },
    get managedMemory() { return Boolean(memoryManager); },
    get memoryManager() { return memoryManager; },
    memoryStats() { return memoryManager ? memoryManager.stats() : null; },
    get allocationBytesTotal() { return allocatedBytes; },
  });
}
