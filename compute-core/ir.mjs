/**
 * AIVAULT Autonomous Compute Architecture — versioned graph IR.
 * This module validates and lowers declarative graphs; it executes no code.
 */

export const AACA_IR_VERSION = 'aaca.ir.v1';
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const OPS = new Set(['matmul', 'add', 'relu', 'softmax', 'sum']);
const ARITY = Object.freeze({ matmul: 2, add: 2, relu: 1, softmax: 1, sum: 1 });

function plainObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${name} 必須是一般物件`);
  }
  return value;
}
function exactKeys(value, allowed, name) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new TypeError(`${name} 含有不支援欄位：${key}`);
  }
}
function validShape(shape, name, maxElements) {
  if (!Array.isArray(shape) || shape.length < 1 || shape.length > 8) {
    throw new TypeError(`${name} 必須是 1 至 8 維 shape`);
  }
  let size = 1;
  for (const dim of shape) {
    if (!Number.isSafeInteger(dim) || dim <= 0) throw new RangeError(`${name} 維度必須是正安全整數`);
    size *= dim;
    if (!Number.isSafeInteger(size) || size > maxElements) throw new RangeError(`${name} 超過元素上限`);
  }
  return Object.freeze([...shape]);
}
function sameShape(a, b) {
  return a.length === b.length && a.every((dim, index) => dim === b[index]);
}
function freezeRecord(record) {
  return Object.freeze(record);
}

/**
 * Validate a JSON-compatible AACA graph and infer every value shape.
 * Only the explicitly supported operator allowlist is accepted.
 */
export function validateGraphIR(ir, { maxNodes = 256, maxTensorElements = 1_000_000 } = {}) {
  plainObject(ir, 'IR');
  exactKeys(ir, ['ir_version', 'graph_id', 'inputs', 'nodes', 'outputs'], 'IR');
  if (ir.ir_version !== AACA_IR_VERSION) throw new Error('不支援的 AACA IR 版本');
  if (typeof ir.graph_id !== 'string' || !IDENTIFIER.test(ir.graph_id)) {
    throw new TypeError('graph_id 格式錯誤');
  }
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 0 ||
      !Number.isSafeInteger(maxTensorElements) || maxTensorElements < 1) {
    throw new RangeError('IR 資源限制設定錯誤');
  }
  if (!Array.isArray(ir.inputs) || !Array.isArray(ir.nodes) || !Array.isArray(ir.outputs)) {
    throw new TypeError('inputs、nodes、outputs 必須是陣列');
  }
  if (ir.nodes.length > maxNodes) throw new RangeError('IR 節點數超過上限');

  const names = new Set();
  const shapes = Object.create(null);
  const inputs = ir.inputs.map((raw, index) => {
    plainObject(raw, `inputs[${index}]`);
    exactKeys(raw, ['name', 'dtype', 'shape'], `inputs[${index}]`);
    if (typeof raw.name !== 'string' || !IDENTIFIER.test(raw.name) || names.has(raw.name)) {
      throw new TypeError(`inputs[${index}] 名稱無效或重複`);
    }
    if (raw.dtype !== 'float32') throw new TypeError('目前 AACA IR 僅接受 float32');
    const shape = validShape(raw.shape, `inputs[${index}].shape`, maxTensorElements);
    names.add(raw.name);
    shapes[raw.name] = shape;
    return freezeRecord({ name: raw.name, dtype: raw.dtype, shape });
  });

  const nodes = ir.nodes.map((raw, index) => {
    plainObject(raw, `nodes[${index}]`);
    exactKeys(raw, ['id', 'op', 'inputs'], `nodes[${index}]`);
    if (typeof raw.id !== 'string' || !IDENTIFIER.test(raw.id) || names.has(raw.id)) {
      throw new TypeError(`nodes[${index}] id 無效或重複`);
    }
    if (typeof raw.op !== 'string' || !OPS.has(raw.op)) throw new Error(`不支援的算子：${String(raw.op)}`);
    if (!Array.isArray(raw.inputs) || raw.inputs.length !== ARITY[raw.op] ||
        raw.inputs.some(name => typeof name !== 'string' || !shapes[name])) {
      throw new TypeError(`nodes[${index}] 輸入數量錯誤或引用尚未定義的值`);
    }
    const sourceShapes = raw.inputs.map(name => shapes[name]);
    let outputShape;
    switch (raw.op) {
      case 'matmul':
        if (sourceShapes[0].length !== 2 || sourceShapes[1].length !== 2 ||
            sourceShapes[0][1] !== sourceShapes[1][0]) {
          throw new RangeError('matmul shape 必須符合 [M,K] × [K,N]');
        }
        outputShape = [sourceShapes[0][0], sourceShapes[1][1]];
        break;
      case 'add':
        if (!sameShape(sourceShapes[0], sourceShapes[1])) throw new RangeError('add 必須使用相同 shape');
        outputShape = sourceShapes[0];
        break;
      case 'relu':
      case 'softmax':
        outputShape = sourceShapes[0];
        break;
      case 'sum':
        outputShape = [1];
        break;
    }
    outputShape = validShape(outputShape, `nodes[${index}].output_shape`, maxTensorElements);
    names.add(raw.id);
    shapes[raw.id] = outputShape;
    return freezeRecord({ id: raw.id, op: raw.op, inputs: Object.freeze([...raw.inputs]), output_shape: outputShape });
  });

  if (ir.outputs.length < 1 || ir.outputs.some(name => typeof name !== 'string' || !shapes[name])) {
    throw new TypeError('outputs 必須至少包含一個已定義的值');
  }
  if (new Set(ir.outputs).size !== ir.outputs.length) throw new TypeError('outputs 不可重複');

  const valueShapes = Object.freeze(Object.fromEntries(Object.entries(shapes)));
  return freezeRecord({
    ir_version: AACA_IR_VERSION,
    graph_id: ir.graph_id,
    inputs: Object.freeze(inputs),
    nodes: Object.freeze(nodes),
    outputs: Object.freeze([...ir.outputs]),
    value_shapes: valueShapes,
  });
}

/**
 * Execute validated IR through an explicitly supplied compatible CPU runtime.
 * Input tensors are supplied by the caller; IR never embeds model data.
 */
export function executeGraphIR(ir, runtime, inputTensors, options = {}) {
  const graph = validateGraphIR(ir, options);
  if (!runtime || typeof runtime.runGraph !== 'function') {
    throw new TypeError('runtime 必須提供 runGraph');
  }
  plainObject(inputTensors, 'inputTensors');
  const expectedNames = graph.inputs.map(input => input.name);
  const actualNames = Object.keys(inputTensors).sort();
  if (actualNames.length !== expectedNames.length ||
      expectedNames.some(name => !Object.hasOwn(inputTensors, name))) {
    throw new TypeError('輸入 Tensor 名稱必須與 IR inputs 完全一致');
  }
  for (const input of graph.inputs) {
    const tensor = inputTensors[input.name];
    if (!tensor || tensor.dtype !== input.dtype || !sameShape(tensor.shape, input.shape)) {
      throw new TypeError(`輸入 Tensor 規格不符：${input.name}`);
    }
  }
  const result = runtime.runGraph({
    inputs: inputTensors,
    nodes: graph.nodes.map(({ id, op, inputs }) => ({ id, op, inputs })),
    outputs: graph.outputs,
  });
  return Object.freeze({
    ...result,
    ir_version: graph.ir_version,
    graph_id: graph.graph_id,
    value_shapes: graph.value_shapes,
  });
}
