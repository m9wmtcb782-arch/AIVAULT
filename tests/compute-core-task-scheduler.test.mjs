import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTaskScheduler } from '../compute-core/task-scheduler.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('scheduler runs tasks and reports completion', async () => {
  const scheduler = createTaskScheduler();
  const task = scheduler.submit({ id: 'sum-1', payload: 7, executor: value => value * 6 });
  assert.equal(await task.promise, 42);
  assert.equal(scheduler.getStatus('sum-1').status, 'COMPLETED');
});

test('scheduler respects concurrency and priority ordering', async () => {
  const scheduler = createTaskScheduler({ concurrency: 1, maxQueue: 5 });
  const order = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const first = scheduler.submit({ id: 'first', executor: async () => { order.push('first'); await gate; } });
  await wait(0);
  const low = scheduler.submit({ id: 'low', priority: 1, executor: () => { order.push('low'); } });
  const high = scheduler.submit({ id: 'high', priority: 9, executor: () => { order.push('high'); } });
  release();
  await Promise.all([first.promise, low.promise, high.promise]);
  assert.deepEqual(order, ['first', 'high', 'low']);
});

test('queued tasks can be cancelled without executing', async () => {
  const scheduler = createTaskScheduler({ concurrency: 1 });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const running = scheduler.submit({ id: 'running', executor: () => gate });
  await wait(0);
  let executed = false;
  const queued = scheduler.submit({ id: 'queued', executor: () => { executed = true; } });
  assert.equal(queued.cancel('not needed'), true);
  await assert.rejects(queued.promise, { name: 'AbortError' });
  release();
  await running.promise;
  assert.equal(executed, false);
  assert.equal(scheduler.getStatus('queued').status, 'CANCELLED');
});

test('timeout aborts task and records TIMED_OUT', async () => {
  const scheduler = createTaskScheduler();
  const task = scheduler.submit({
    id: 'timeout',
    timeoutMs: 10,
    executor: (_value, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }),
  });
  await assert.rejects(task.promise, { name: 'TimeoutError' });
  assert.equal(scheduler.getStatus('timeout').status, 'TIMED_OUT');
});

test('queue capacity, duplicate IDs and invalid input are rejected', async () => {
  const scheduler = createTaskScheduler({ concurrency: 1, maxQueue: 1 });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const running = scheduler.submit({ id: 'busy', executor: () => gate });
  await wait(0);
  const pending = scheduler.submit({ id: 'pending', executor: () => 1 });
  assert.throws(() => scheduler.submit({ id: 'overflow', executor: () => 2 }), /TASK_QUEUE_FULL/);
  assert.throws(() => scheduler.submit({ id: 'pending', executor: () => 3 }), /重複/);
  assert.throws(() => scheduler.submit({ id: 'bad id', executor: () => 0 }), /格式/);
  release();
  await Promise.all([running.promise, pending.promise]);
});

test('external AbortSignal cancels a queued task', async () => {
  const scheduler = createTaskScheduler({ concurrency: 1 });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const running = scheduler.submit({ id: 'block', executor: () => gate });
  await wait(0);
  const controller = new AbortController();
  const pending = scheduler.submit({ id: 'external-cancel', signal: controller.signal, executor: () => 1 });
  controller.abort('caller cancelled');
  await assert.rejects(pending.promise, { name: 'AbortError' });
  release();
  await running.promise;
  assert.equal(scheduler.getStatus('external-cancel').status, 'CANCELLED');
});
