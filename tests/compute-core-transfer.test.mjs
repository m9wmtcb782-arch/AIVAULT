import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransferManager, registerCpuHostTransfer } from '../compute-core/transfer-manager.mjs';

test('performs a real host-to-host copy without aliasing source memory', () => {
  const manager = createTransferManager();
  registerCpuHostTransfer(manager);
  const source = new Float32Array([1, 2, 3]);
  const result = manager.transfer(source);
  assert.deepEqual(Array.from(result.data), [1, 2, 3]);
  assert.notEqual(result.data.buffer, source.buffer);
  result.data[0] = 9;
  assert.equal(source[0], 1);
  assert.equal(result.status, 'COMPLETED');
});

test('records byte and operation metrics', () => {
  const manager = createTransferManager();
  registerCpuHostTransfer(manager);
  manager.transfer(new Float32Array([1, 2]));
  assert.equal(manager.stats().transferred_bytes, 8);
  assert.equal(manager.stats().transfer_count, 1);
});

test('rejects unsupported device routes and invalid dtypes', () => {
  const manager = createTransferManager();
  registerCpuHostTransfer(manager);
  assert.throws(() => manager.transfer(new Float32Array([1]), { from: 'host', to: 'cuda:0' }), /沒有已註冊 provider/);
  assert.throws(() => manager.transfer(new Float32Array([1]), { dtype: 'float16' }), /只支援 float32/);
});

test('enforces transfer budget and validates provider output', () => {
  const manager = createTransferManager({ maxTransferBytes: 4 });
  registerCpuHostTransfer(manager);
  assert.throws(() => manager.transfer(new Float32Array([1, 2])), /超過上限/);
  const bad = createTransferManager();
  bad.registerProvider({ id: 'bad-provider', routes: [{ from: 'host', to: 'host', dtype: 'float32' }], transfer: () => new Float32Array(1) });
  assert.throws(() => bad.transfer(new Float32Array([1, 2])), /型別或長度錯誤/);
});

test('rejects duplicate providers and malformed transfer data', () => {
  const manager = createTransferManager();
  registerCpuHostTransfer(manager);
  assert.throws(() => registerCpuHostTransfer(manager), /已註冊/);
  assert.throws(() => manager.transfer([1, 2]), /Float32Array/);
});