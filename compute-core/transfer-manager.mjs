const HOST = 'host';
const DEFAULT_MAX_TRANSFER_BYTES = 64 * 1024 * 1024;

function validateFloat32(data, name) {
  if (!(data instanceof Float32Array)) throw new TypeError(name + ' 必須是 Float32Array');
  if (data.byteLength === 0) throw new RangeError(name + ' 不可為空');
  return data;
}

/**
 * Explicit transfer contract with a real CPU host-to-host copy implementation.
 * Device routes are intentionally rejected until a real provider is registered.
 */
export function createTransferManager({ maxTransferBytes = DEFAULT_MAX_TRANSFER_BYTES } = {}) {
  if (!Number.isSafeInteger(maxTransferBytes) || maxTransferBytes < 1) {
    throw new RangeError('maxTransferBytes 必須是正安全整數');
  }
  const providers = new Map();
  let transferredBytes = 0;
  let transferCount = 0;
  let totalDurationMs = 0;

  function registerProvider(provider) {
    if (!provider || typeof provider !== 'object' ||
        typeof provider.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(provider.id) ||
        !Array.isArray(provider.routes) || typeof provider.transfer !== 'function') {
      throw new TypeError('transfer provider 格式錯誤');
    }
    if (providers.has(provider.id)) throw new Error('transfer provider 已註冊：' + provider.id);
    const routes = Object.freeze(provider.routes.map(route => {
      if (!route || typeof route.from !== 'string' || typeof route.to !== 'string' ||
          typeof route.dtype !== 'string') throw new TypeError('transfer route 格式錯誤');
      return Object.freeze({ from: route.from, to: route.to, dtype: route.dtype });
    }));
    providers.set(provider.id, Object.freeze({ id: provider.id, routes, transfer: provider.transfer.bind(provider) }));
    return provider.id;
  }

  function transfer(data, { from = HOST, to = HOST, dtype = 'float32', providerId } = {}) {
    validateFloat32(data, 'data');
    if (dtype !== 'float32') throw new TypeError('目前只支援 float32');
    const bytes = data.byteLength;
    if (bytes > maxTransferBytes) throw new RangeError('傳輸資料超過上限');
    const provider = providerId ? providers.get(providerId) : [...providers.values()].find(item =>
      item.routes.some(route => route.from === from && route.to === to && route.dtype === dtype));
    if (!provider) throw new Error('沒有已註冊 provider 支援此傳輸路徑');
    if (!provider.routes.some(route => route.from === from && route.to === to && route.dtype === dtype)) {
      throw new Error('provider 不支援指定傳輸路徑');
    }
    const started = performance.now();
    const output = provider.transfer(data, { from, to, dtype });
    if (!(output instanceof Float32Array) || output.length !== data.length) {
      throw new TypeError('provider 回傳的資料型別或長度錯誤');
    }
    const duration = Math.max(0, performance.now() - started);
    transferredBytes += bytes;
    transferCount += 1;
    totalDurationMs += duration;
    return Object.freeze({
      data: output, from, to, dtype, bytes, duration_ms: duration,
      provider: provider.id, status: 'COMPLETED',
    });
  }

  function listProviders() {
    return Object.freeze([...providers.values()].map(provider =>
      Object.freeze({ id: provider.id, routes: provider.routes })));
  }

  function stats() {
    return Object.freeze({ transferred_bytes: transferredBytes, transfer_count: transferCount,
      total_duration_ms: totalDurationMs, average_duration_ms: transferCount ? totalDurationMs / transferCount : 0 });
  }

  return Object.freeze({ registerProvider, transfer, listProviders, stats });
}

/** Register the only currently implemented route: an actual host memory copy. */
export function registerCpuHostTransfer(manager) {
  if (!manager || typeof manager.registerProvider !== 'function') throw new TypeError('manager 格式錯誤');
  return manager.registerProvider({
    id: 'aivault-host-copy',
    routes: [{ from: HOST, to: HOST, dtype: 'float32' }],
    transfer(data) { return new Float32Array(data); },
  });
}