import { parentPort } from 'node:worker_threads';

if (!parentPort) throw new Error('worker 必須由 Node.js Worker 啟動');

parentPort.on('message', ({ a, b, rows, columns, inner, rowStart, rowEnd }) => {
  try {
    const left = new Float32Array(a);
    const right = new Float32Array(b);
    const output = new Float32Array((rowEnd - rowStart) * columns);
    for (let i = rowStart; i < rowEnd; i += 1) {
      const outRow = (i - rowStart) * columns;
      for (let k = 0; k < inner; k += 1) {
        const av = left[i * inner + k];
        const bRow = k * columns;
        for (let j = 0; j < columns; j += 1) {
          const index = outRow + j;
          output[index] = Math.fround(output[index] + Math.fround(av * right[bRow + j]));
        }
      }
    }
    parentPort.postMessage({
      rowStart,
      rowEnd,
      output: output.buffer,
    }, [output.buffer]);
  } catch (error) {
    parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
