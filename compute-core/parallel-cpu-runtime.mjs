import { Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { Tensor } from './cpu-runtime.mjs';

export const PARALLEL_CPU_BACKEND = 'aivault-cpu-workers';

function validateCount(value, max) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError('workerCount 必須是正安全整數');
  }
  return Math.min(value, max);
}

/**
 * Parallel FP32 matrix multiplication using Node.js Worker Threads.
 * Each worker owns a contiguous row range; output slices are merged by row.
 */
export async function parallelMatmul(a, b, {
  workerCount = availableParallelism(),
  signal,
  maxWorkers = 32,
} = {}) {
  if (!(a instanceof Tensor) || !(b instanceof Tensor)) {
    throw new TypeError('parallelMatmul 只接受 AIVAULT Tensor');
  }
  if (a.shape.length !== 2 || b.shape.length !== 2 || a.shape[1] !== b.shape[0]) {
    throw new RangeError('parallelMatmul 需要相容矩陣 [M,K] × [K,N]');
  }
  if (!Number.isSafeInteger(maxWorkers) || maxWorkers < 1 || maxWorkers > 256) {
    throw new RangeError('maxWorkers 必須介於 1 至 256');
  }
  const [rows, inner] = a.shape;
  const columns = b.shape[1];
  const count = validateCount(workerCount, Math.min(rows, maxWorkers));
  if (signal?.aborted) {
    const error = new Error('parallelMatmul 已取消');
    error.name = 'AbortError';
    throw error;
  }

  const started = performance.now();
  const output = new Float32Array(rows * columns);
  const workers = [];
  let settled = false;

  const terminateAll = () => Promise.allSettled(workers.map(worker => worker.terminate()));

  try {
    const chunks = Array.from({ length: count }, (_, index) => {
      const rowStart = Math.floor(index * rows / count);
      const rowEnd = Math.floor((index + 1) * rows / count);
      return { rowStart, rowEnd };
    });

    const results = await new Promise((resolve, reject) => {
      const received = new Array(count);
      let completed = 0;

      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
        for (const worker of workers) {
          worker.removeAllListeners('message');
          worker.removeAllListeners('error');
          worker.removeAllListeners('exit');
        }
      };
      const fail = error => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const onAbort = () => {
        const error = new Error('parallelMatmul 已取消');
        error.name = 'AbortError';
        fail(error);
        void terminateAll();
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      for (let index = 0; index < count; index += 1) {
        const worker = new Worker(new URL('./cpu-matmul-worker.mjs', import.meta.url), { type: 'module' });
        workers.push(worker);
        worker.once('message', message => {
          if (settled) return;
          if (message?.error) {
            fail(new Error(`CPU worker ${index}: ${message.error}`));
            void terminateAll();
            return;
          }
          const expected = chunks[index];
          if (message.rowStart !== expected.rowStart || message.rowEnd !== expected.rowEnd ||
              !(message.output instanceof ArrayBuffer) ||
              message.output.byteLength !== (expected.rowEnd - expected.rowStart) * columns * 4) {
            fail(new Error(`CPU worker ${index} 回傳區塊格式錯誤`));
            void terminateAll();
            return;
          }
          received[index] = new Float32Array(message.output);
          completed += 1;
          if (completed === count) {
            settled = true;
            cleanup();
            resolve(received);
          }
        });
        worker.once('error', error => {
          fail(error);
          void terminateAll();
        });
        worker.once('exit', code => {
          if (!settled && code !== 0) {
            fail(new Error(`CPU worker ${index} 非預期結束，exit code ${code}`));
            void terminateAll();
          }
        });
        worker.postMessage({
          a: a.data,
          b: b.data,
          rows,
          columns,
          inner,
          ...chunks[index],
        });
      }
    });

    for (let index = 0; index < count; index += 1) {
      const { rowStart, rowEnd } = chunks[index];
      output.set(results[index], rowStart * columns);
      if (results[index].length !== (rowEnd - rowStart) * columns) {
        throw new Error('CPU worker 區塊長度不符');
      }
    }
    return Object.freeze({
      backend: PARALLEL_CPU_BACKEND,
      dtype: 'float32',
      shape: Object.freeze([rows, columns]),
      output: new Tensor(output, [rows, columns]),
      worker_count: count,
      elapsed_ms: Math.max(0, performance.now() - started),
      status: 'COMPLETED',
    });
  } catch (error) {
    throw error;
  } finally {
    await terminateAll();
  }
}
