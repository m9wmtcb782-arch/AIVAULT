import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCpuRuntime } from '../compute-core/cpu-runtime.mjs';
import { parallelMatmul, PARALLEL_CPU_BACKEND } from '../compute-core/parallel-cpu-runtime.mjs';

const cpu = createCpuRuntime();

test('parallel workers produce the same FP32 matrix as single-thread runtime', async () => {
  const a = cpu.tensor([1, 2, 3, 4, 5, 6], [2, 3]);
  const b = cpu.tensor([7, 8, 9, 10, 11, 12], [3, 2]);
  const expected = cpu.execute('matmul', [a, b]).output;
  const actual = await parallelMatmul(a, b, { workerCount: 2 });
  assert.equal(actual.backend, PARALLEL_CPU_BACKEND);
  assert.equal(actual.worker_count, 2);
  assert.deepEqual(actual.shape, [2, 2]);
  assert.deepEqual(Array.from(actual.output.data), Array.from(expected.data));
});

test('parallel workers handle uneven row partitions and one-row matrices', async () => {
  const a = cpu.tensor(Array.from({ length: 15 }, (_, i) => i + 1), [5, 3]);
  const b = cpu.tensor([1, 2, 3, 4, 5, 6], [3, 2]);
  const expected = cpu.execute('matmul', [a, b]).output;
  const actual = await parallelMatmul(a, b, { workerCount: 3 });
  assert.deepEqual(Array.from(actual.output.data), Array.from(expected.data));

  const oneRow = await parallelMatmul(cpu.tensor([2, 3], [1, 2]), cpu.tensor([4, 5, 6, 7], [2, 2]), { workerCount: 8 });
  assert.equal(oneRow.worker_count, 1);
  assert.deepEqual(Array.from(oneRow.output.data), [26, 31]);
});

test('parallel runtime rejects incompatible inputs and invalid worker limits', async () => {
  const a = cpu.tensor([1, 2], [1, 2]);
  const b = cpu.tensor([1, 2, 3], [3, 1]);
  await assert.rejects(parallelMatmul(a, b), /相容矩陣/);
  await assert.rejects(parallelMatmul(a, cpu.tensor([1, 2], [2, 1]), { workerCount: 0 }), /workerCount/);
  await assert.rejects(parallelMatmul(a, cpu.tensor([1, 2], [2, 1]), { maxWorkers: 0 }), /maxWorkers/);
});

test('already-aborted signal prevents worker creation', async () => {
  const controller = new AbortController();
  controller.abort('test');
  await assert.rejects(
    parallelMatmul(cpu.tensor([1], [1, 1]), cpu.tensor([2], [1, 1]), { signal: controller.signal }),
    { name: 'AbortError' },
  );
});
