/**
 * AIVAULT Compute Core — bounded CPU task scheduler v0.2
 * In-process scheduler with priority, concurrency limits, cancellation and timeout.
 * The scheduler does not create threads or claim parallel CPU execution by itself.
 */

function makeError(name, message) {
  const error = new Error(message);
  error.name = name;
  return error;
}

export function createTaskScheduler({
  concurrency = 1,
  maxQueue = 64,
  defaultTimeoutMs = 30_000,
} = {}) {
  for (const [name, value] of Object.entries({ concurrency, maxQueue, defaultTimeoutMs })) {
    if (!Number.isSafeInteger(value) || value < (name === 'defaultTimeoutMs' ? 0 : 1)) {
      throw new RangeError(`${name} 設定值無效`);
    }
  }

  let active = 0;
  let sequence = 0;
  let closed = false;
  const queue = [];
  const records = new Map();

  function settle(record, status, value, isError = false) {
    if (record.settled) return false;
    record.settled = true;
    record.status = status;
    if (record.timer) clearTimeout(record.timer);
    if (isError) record.reject(value);
    else record.resolve(value);
    return true;
  }

  function removeQueued(record) {
    const index = queue.indexOf(record);
    if (index >= 0) queue.splice(index, 1);
  }

  function cancel(record, reason = 'task cancelled') {
    if (record.settled) return false;
    record.controller.abort(reason);
    if (record.status === 'queued') removeQueued(record);
    const error = makeError('AbortError', String(reason));
    settle(record, 'CANCELLED', error, true);
    drain();
    return true;
  }

  function runRecord(record) {
    active += 1;
    record.status = 'RUNNING';
    if (record.timeoutMs > 0) {
      record.timer = setTimeout(() => {
        if (record.settled) return;
        record.controller.abort('task timed out');
        settle(record, 'TIMED_OUT', makeError('TimeoutError', `task timed out after ${record.timeoutMs}ms`), true);
      }, record.timeoutMs);
    }

    Promise.resolve()
      .then(() => record.executor(record.payload, {
        id: record.id,
        signal: record.controller.signal,
      }))
      .then(
        value => settle(record, 'COMPLETED', value),
        error => settle(record, record.controller.signal.aborted ? 'CANCELLED' : 'FAILED', error, true),
      )
      .finally(() => {
        if (record.timer) clearTimeout(record.timer);
        active -= 1;
        drain();
      });
  }

  function drain() {
    if (closed) return;
    while (active < concurrency && queue.length > 0) {
      const record = queue.shift();
      if (!record.settled) runRecord(record);
    }
  }

  function submit({ id, payload, priority = 0, timeoutMs = defaultTimeoutMs, executor, signal } = {}) {
    if (closed) throw new Error('scheduler 已關閉');
    if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(id)) {
      throw new TypeError('task id 格式錯誤');
    }
    if (records.has(id)) throw new Error(`task id 重複：${id}`);
    if (typeof executor !== 'function') throw new TypeError('executor 必須是函式');
    if (!Number.isFinite(priority)) throw new TypeError('priority 必須是有限數值');
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0) throw new RangeError('timeoutMs 必須是非負安全整數');
    if (queue.length >= maxQueue && active >= concurrency) throw new Error('TASK_QUEUE_FULL');

    const controller = new AbortController();
    const record = {
      id, payload, priority, timeoutMs, executor, controller,
      sequence: sequence++, status: 'queued', settled: false,
      resolve: null, reject: null, timer: null, externalSignal: signal,
    };
    record.promise = new Promise((resolve, reject) => {
      record.resolve = resolve;
      record.reject = reject;
    });
    record.cancel = reason => cancel(record, reason);

    if (signal) {
      if (typeof signal.addEventListener !== 'function') throw new TypeError('signal 格式錯誤');
      if (signal.aborted) {
        cancel(record, signal.reason || 'external abort');
      } else {
        signal.addEventListener('abort', () => cancel(record, signal.reason || 'external abort'), { once: true });
      }
    }

    records.set(id, record);
    if (!record.settled) {
      queue.push(record);
      queue.sort((a, b) => b.priority - a.priority || a.sequence - b.sequence);
      drain();
    }
    return Object.freeze({ id, promise: record.promise, cancel: record.cancel });
  }

  function getStatus(id) {
    const record = records.get(id);
    if (!record) return null;
    return Object.freeze({ id, status: record.status, priority: record.priority });
  }

  function close({ cancelPending = true } = {}) {
    closed = true;
    if (cancelPending) {
      for (const record of [...queue]) cancel(record, 'scheduler closed');
    }
    for (const record of records.values()) {
      if (record.status === 'RUNNING' && !record.settled) cancel(record, 'scheduler closed');
    }
  }

  return Object.freeze({
    submit,
    getStatus,
    close,
    get stats() {
      return Object.freeze({
        queued: queue.length,
        active,
        total: records.size,
        closed,
        concurrency,
        maxQueue,
      });
    },
  });
}
