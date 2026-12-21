const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

function positiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(name + ' 必須是正安全整數');
  return value;
}

/** Bounded FP32 buffer allocator with exact-size reuse and explicit leases. */
export function createTensorMemoryManager({ maxBytes = DEFAULT_MAX_BYTES, maxCachedBytes = maxBytes } = {}) {
  positiveInteger(maxBytes, 'maxBytes');
  if (!Number.isSafeInteger(maxCachedBytes) || maxCachedBytes < 0 || maxCachedBytes > maxBytes) {
    throw new RangeError('maxCachedBytes 必須介於 0 與 maxBytes 之間');
  }
  const cache = new Map();
  let allocatedBytes = 0;
  let activeBytes = 0;
  let cachedBytes = 0;
  let activeLeases = 0;

  function takeCached(length) {
    const bucket = cache.get(length);
    if (!bucket?.length) return null;
    const buffer = bucket.pop();
    if (bucket.length === 0) cache.delete(length);
    cachedBytes -= buffer.byteLength;
    return buffer;
  }

  function evictCached(requiredBytes) {
    for (const [length, bucket] of cache) {
      while (bucket.length && allocatedBytes + requiredBytes > maxBytes) {
        const buffer = bucket.pop();
        allocatedBytes -= buffer.byteLength;
        cachedBytes -= buffer.byteLength;
      }
      if (bucket.length === 0) cache.delete(length);
      if (allocatedBytes + requiredBytes <= maxBytes) return;
    }
  }

  function allocate(length, { label = 'tensor' } = {}) {
    positiveInteger(length, 'length');
    if (typeof label !== 'string' || label.length > 128) throw new TypeError('label 必須是 128 字元內字串');
    const bytes = length * Float32Array.BYTES_PER_ELEMENT;
    if (!Number.isSafeInteger(bytes) || bytes > maxBytes) throw new RangeError('配置大小超過記憶體上限');
    let buffer = takeCached(length);
    if (!buffer) {
      evictCached(bytes);
      if (allocatedBytes + bytes > maxBytes) throw new RangeError('記憶體額度不足');
      buffer = new ArrayBuffer(bytes);
      allocatedBytes += bytes;
    }
    const data = new Float32Array(buffer);
    data.fill(0);
    activeBytes += bytes;
    activeLeases += 1;
    let released = false;
    return Object.freeze({
      label, length, byteLength: bytes, data,
      get released() { return released; },
      release() {
        if (released) return false;
        released = true;
        activeBytes -= bytes;
        activeLeases -= 1;
        if (bytes <= maxCachedBytes - cachedBytes) {
          if (!cache.has(length)) cache.set(length, []);
          cache.get(length).push(buffer);
          cachedBytes += bytes;
        } else {
          allocatedBytes -= bytes;
        }
        return true;
      },
    });
  }

  function stats() {
    return Object.freeze({
      max_bytes: maxBytes, allocated_bytes: allocatedBytes, active_bytes: activeBytes,
      cached_bytes: cachedBytes, active_leases: activeLeases,
      free_bytes: maxBytes - allocatedBytes,
    });
  }

  function clearCache() {
    const releasedBytes = cachedBytes;
    for (const bucket of cache.values()) {
      for (const buffer of bucket) allocatedBytes -= buffer.byteLength;
    }
    cache.clear();
    cachedBytes = 0;
    return releasedBytes;
  }

  return Object.freeze({ allocate, stats, clearCache });
}