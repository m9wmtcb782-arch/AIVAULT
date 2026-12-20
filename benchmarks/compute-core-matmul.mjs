import { createCpuRuntime } from '../compute-core/cpu-runtime.mjs';
import { parallelMatmul } from '../compute-core/parallel-cpu-runtime.mjs';
import { availableParallelism } from 'node:os';

const runtime = createCpuRuntime({ maxElements: 1_000_000, maxTensorBytes: 32 * 1024 * 1024 });
const sizes = [32, 64, 128, 256];
const repeats = 3;
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
for (const size of sizes) {
  const a = runtime.tensor(Float32Array.from({ length: size * size }, (_, i) => Math.sin(i * 0.01)), [size, size]);
  const b = runtime.tensor(Float32Array.from({ length: size * size }, (_, i) => Math.cos(i * 0.02)), [size, size]);
  const singleTimes = [];
  const parallelTimes = [];
  for (let i = 0; i < repeats; i += 1) {
    const start = performance.now();
    runtime.execute('matmul', [a, b]);
    singleTimes.push(performance.now() - start);
    const parallel = await parallelMatmul(a, b, { workerCount: Math.min(availableParallelism(), size, 8) });
    parallelTimes.push(parallel.elapsed_ms);
  }
  const single = median(singleTimes);
  const parallel = median(parallelTimes);
  console.log(JSON.stringify({ size, repeats, single_thread_median_ms: Number(single.toFixed(3)), worker_thread_median_ms: Number(parallel.toFixed(3)), worker_count: Math.min(availableParallelism(), size, 8), speedup: Number((single / parallel).toFixed(3)), note: 'measurement only; no guaranteed speedup' }));
}