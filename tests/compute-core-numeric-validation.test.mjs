import test from 'node:test';
import assert from 'node:assert/strict';
import { createCpuRuntime } from '../compute-core/cpu-runtime.mjs';
import { parallelMatmul } from '../compute-core/parallel-cpu-runtime.mjs';

function referenceMatmul(a, b, rows, inner, columns) {
  const out = new Float64Array(rows * columns);
  for (let i = 0; i < rows; i += 1) for (let j = 0; j < columns; j += 1) {
    let sum = 0;
    for (let k = 0; k < inner; k += 1) sum += a[i * inner + k] * b[k * columns + j];
    out[i * columns + j] = sum;
  }
  return out;
}
function assertClose(actual, expected, { absolute = 1e-5, relative = 1e-5 } = {}) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < actual.length; i += 1) {
    const error = Math.abs(actual[i] - expected[i]);
    const limit = absolute + relative * Math.abs(expected[i]);
    assert.ok(error <= limit, `index ${i}: actual=${actual[i]} expected=${expected[i]} error=${error} limit=${limit}`);
  }
}

test('FP32 CPU matmul agrees with independent FP64 reference within tolerance', () => {
  const runtime = createCpuRuntime();
  const rows = 7, inner = 9, columns = 5;
  const aValues = Float32Array.from({ length: rows * inner }, (_, i) => Math.sin(i * 0.37) * 3);
  const bValues = Float32Array.from({ length: inner * columns }, (_, i) => Math.cos(i * 0.23) * 2);
  const actual = runtime.execute('matmul', [runtime.tensor(aValues, [rows, inner]), runtime.tensor(bValues, [inner, columns])]).output.data;
  assertClose(actual, referenceMatmul(aValues, bValues, rows, inner, columns));
});

test('FP32 accumulation error is bounded on cancellation-heavy dot product', () => {
  const runtime = createCpuRuntime();
  const n = 256;
  const a = new Float32Array(n).fill(1);
  const b = Float32Array.from({ length: n }, (_, i) => i % 2 === 0 ? 10000.25 : -10000);
  const actual = runtime.execute('matmul', [runtime.tensor(a, [1, n]), runtime.tensor(b, [n, 1])]).output.data[0];
  const expected = referenceMatmul(a, b, 1, n, 1)[0];
  assertClose([actual], [expected], { absolute: 1, relative: 1e-5 });
});

test('stable softmax remains finite and normalized for extreme logits', () => {
  const runtime = createCpuRuntime();
  const output = runtime.execute('softmax', [runtime.tensor([10000, 9999, -10000, -9999], [2, 2])]).output.data;
  assert.ok(Array.from(output).every(Number.isFinite));
  for (let row = 0; row < 2; row += 1) {
    const sum = output[row * 2] + output[row * 2 + 1];
    assert.ok(Math.abs(sum - 1) <= 1e-6, `row ${row} sum ${sum}`);
  }
});

test('single-thread and worker-thread matmul agree across non-square dimensions', async () => {
  const runtime = createCpuRuntime();
  for (const [rows, inner, columns] of [[3, 7, 4], [11, 5, 9], [17, 13, 6]]) {
    const aData = Float32Array.from({ length: rows * inner }, (_, i) => ((i % 11) - 5) / 7);
    const bData = Float32Array.from({ length: inner * columns }, (_, i) => ((i % 13) - 6) / 9);
    const a = runtime.tensor(aData, [rows, inner]);
    const b = runtime.tensor(bData, [inner, columns]);
    const single = runtime.execute('matmul', [a, b]).output.data;
    const parallel = await parallelMatmul(a, b, { workerCount: 3 });
    assert.deepEqual(Array.from(parallel.output.data), Array.from(single));
  }
});

test('ReLU and sum preserve expected finite numeric outputs', () => {
  const runtime = createCpuRuntime();
  const x = runtime.tensor([-3.5, -0.25, 0, 1.25, 9], [5]);
  const relu = runtime.execute('relu', [x]).output;
  assert.deepEqual(Array.from(relu.data), [0, 0, 0, 1.25, 9]);
  assert.equal(runtime.execute('sum', [relu]).output.data[0], 10.25);
});