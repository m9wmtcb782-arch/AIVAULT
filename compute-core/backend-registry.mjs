import { validateGraphIR, executeGraphIR } from './ir.mjs';

const ID = /^[a-z][a-z0-9-]{0,63}$/;
const REQUIRED_BACKEND_METHODS = ['runGraph'];

function validateBackend(backend) {
  if (!backend || typeof backend !== 'object') throw new TypeError('backend 必須是物件');
  if (typeof backend.id !== 'string' || !ID.test(backend.id)) throw new TypeError('backend.id 格式錯誤');
  if (typeof backend.version !== 'string' || backend.version.length < 1) throw new TypeError('backend.version 必須是非空字串');
  if (!Array.isArray(backend.capabilities) ||
      backend.capabilities.some(item => typeof item !== 'string' || item.length < 1)) {
    throw new TypeError('backend.capabilities 必須是字串陣列');
  }
  for (const method of REQUIRED_BACKEND_METHODS) {
    if (typeof backend[method] !== 'function') throw new TypeError(`backend 缺少方法：${method}`);
  }
  return Object.freeze({
    id: backend.id,
    version: backend.version,
    capabilities: Object.freeze([...new Set(backend.capabilities)]),
    runGraph: backend.runGraph.bind(backend),
  });
}

/**
 * Registry for explicitly registered execution backends.
 * It does not probe hardware, load native drivers, or download components.
 */
export function createBackendRegistry() {
  const backends = new Map();

  function register(backend) {
    const normalized = validateBackend(backend);
    if (backends.has(normalized.id)) throw new Error(`backend 已註冊：${normalized.id}`);
    backends.set(normalized.id, normalized);
    return normalized;
  }

  function get(id) {
    const backend = backends.get(id);
    if (!backend) throw new Error(`找不到 backend：${String(id)}`);
    return backend;
  }

  function list() {
    return Object.freeze([...backends.values()].map(({ id, version, capabilities }) =>
      Object.freeze({ id, version, capabilities })));
  }

  function select(requiredCapabilities = []) {
    if (!Array.isArray(requiredCapabilities) ||
        requiredCapabilities.some(value => typeof value !== 'string')) {
      throw new TypeError('requiredCapabilities 必須是字串陣列');
    }
    const required = new Set(requiredCapabilities);
    const match = [...backends.values()].find(backend =>
      [...required].every(capability => backend.capabilities.includes(capability)));
    if (!match) throw new Error('沒有已註冊 backend 符合所需 capabilities');
    return match;
  }

  return Object.freeze({ register, get, list, select });
}

/** Adapt the existing AIVAULT CPU runtime to the AACA backend contract. */
export function createCpuBackend(runtime) {
  if (!runtime || typeof runtime.runGraph !== 'function' ||
      typeof runtime.tensor !== 'function' || !Array.isArray(runtime.capabilities)) {
    throw new TypeError('runtime 不是相容的 AIVAULT CPU Runtime');
  }
  return Object.freeze({
    id: 'aivault-cpu',
    version: String(runtime.version ?? 'unknown'),
    capabilities: Object.freeze([...runtime.capabilities]),
    tensor: runtime.tensor.bind(runtime),
    runGraph: runtime.runGraph.bind(runtime),
  });
}

/**
 * Select an explicitly named backend or the first backend satisfying all
 * operators required by the validated graph, then execute through AACA IR.
 */
export function executeWithBackend(ir, registry, inputTensors, {
  backendId,
  irOptions = {},
} = {}) {
  if (!registry || typeof registry.get !== 'function' || typeof registry.select !== 'function') {
    throw new TypeError('registry 必須由 createBackendRegistry 建立');
  }
  const graph = validateGraphIR(ir, irOptions);
  const required = [...new Set(graph.nodes.map(node => node.op))];
  const backend = backendId ? registry.get(backendId) : registry.select(required);
  const missing = required.filter(capability => !backend.capabilities.includes(capability));
  if (missing.length) throw new Error(`backend 缺少算子能力：${missing.join(', ')}`);

  const result = executeGraphIR(ir, backend, inputTensors, irOptions);
  return Object.freeze({
    ...result,
    backend: backend.id,
    backend_version: backend.version,
    dispatch: Object.freeze({ requested_backend: backendId ?? null, required_capabilities: Object.freeze(required) }),
  });
}
