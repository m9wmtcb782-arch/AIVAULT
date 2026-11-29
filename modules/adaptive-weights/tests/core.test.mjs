import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256Hex, fingerprintGroups } from '../src/sha256.mjs';
import { WeightStore, MODES } from '../src/store.mjs';
import { selectMode, mutableGate } from '../src/policy.mjs';
import { initLogistic, fit, predict } from '../src/logistic.mjs';
import { auc, logLoss } from '../src/metrics.mjs';

test('純 JS SHA-256 與 Node crypto 一致', () => {
  for (const s of ['', 'abc', '天衡'.repeat(300), 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(64)]) {
    assert.equal(sha256Hex(s), createHash('sha256').update(s).digest('hex'));
  }
});

test('固定模式：任何寫入主權重都被擋下', () => {
  const s = new WeightStore({ w: new Float64Array([1, 2, 3]) });
  assert.equal(s.mode, MODES.FIXED);
  assert.throws(() => s.commit({ w: new Float64Array([0, 0, 0]) }), { code: 'WEIGHTS_FROZEN' });
  assert.deepEqual(Array.from(s.base.w), [1, 2, 3]);
});

test('變動模式：閘門不通過就回滾，指紋不變；通過才建立新版本', () => {
  const s = new WeightStore({ w: new Float64Array([1, 2]) });
  s.setMode(MODES.MUTABLE, 'test');
  const sha0 = s.fingerprint();
  const bad = mutableGate({ valBefore: 1, valAfter: 0.5, anchorBefore: 1, anchorAfter: 1.2 });
  const r1 = s.commit({ w: new Float64Array([9, 9]) }, { gate: bad });
  assert.equal(r1.committed, false);
  assert.equal(s.fingerprint(), sha0);
  const good = mutableGate({ valBefore: 1, valAfter: 0.5, anchorBefore: 1, anchorAfter: 1.005 });
  const r2 = s.commit({ w: new Float64Array([3, 4]) }, { gate: good, touchedMask: { w: new Uint8Array([1, 0]) } });
  assert.equal(r2.committed, true);
  assert.notEqual(s.fingerprint(), sha0);
  assert.equal(s.versions.length, 2);
  assert.deepEqual(s.paramAudit(), { total: 2, learned_by_gradient: 1, seed_or_init_only: 1, init: null, seed: null });
  const back = s.rollbackTo(0);
  assert.equal(back.sha256, sha0);
  assert.deepEqual(Array.from(s.base.w), [1, 2]);
});

test('應需求變動：套用 delta 改變輸出，移除後主權重逐位元還原', () => {
  const b = new Float64Array([0.1, 0.2, 0.30000000000000004]);
  const s = new WeightStore({ w: b, r: new Float64Array(8) });
  const sha0 = s.fingerprint();
  s.addOverlay('t', { w: new Float64Array([1e-17, -0.7, 3.3]), r: new Map([[1, new Float64Array([1, 2, 3, 4])]]) });
  assert.throws(() => s.applyOverlay('t'), { code: 'MODE' });
  s.setMode(MODES.ON_DEMAND, 'test');
  const a = s.applyOverlay('t');
  assert.equal(a.base_sha256, sha0);
  assert.notEqual(a.effective_sha256, sha0);
  assert.deepEqual(Array.from(s.effective().r), [0, 0, 0, 0, 1, 2, 3, 4]);
  assert.throws(() => s.commit({ w: new Float64Array(3) }), { code: 'WEIGHTS_FROZEN' });
  const r = s.removeOverlay();
  assert.equal(r.bit_exact, true);
  assert.equal(fingerprintGroups(s.effective()), sha0);
  assert.equal(s.base.w[2], 0.30000000000000004);
});

test('主權重改了以後，舊的疊加層不能再套用（避免對不上基底）', () => {
  const s = new WeightStore({ w: new Float64Array([1]) });
  s.addOverlay('t', { w: new Float64Array([1]) });
  s.setMode(MODES.MUTABLE, 'x');
  s.commit({ w: new Float64Array([2]) }, { gate: { pass: true } });
  s.setMode(MODES.ON_DEMAND, 'x');
  assert.throws(() => s.applyOverlay('t'), { code: 'OVERLAY_STALE' });
});

test('存檔／讀檔：雜湊驗證，竄改會被拒絕', () => {
  const s = new WeightStore({ w: new Float64Array([1.5, -2]) }, { seed: 7 });
  const doc = JSON.parse(JSON.stringify(s.toJSON()));
  assert.equal(WeightStore.fromJSON(doc).fingerprint(), s.fingerprint());
  doc.groups.w[0] = 1.5000001;
  assert.throws(() => WeightStore.fromJSON(doc), { code: 'SHA_MISMATCH' });
});

test('自動選模式：推論→固定；暫時任務→應需求；資料少或分布差異大→應需求；沒有真實標籤→拒絕學習', () => {
  assert.equal(selectMode({ kind: 'infer' }).mode, 'fixed');
  assert.equal(selectMode({ kind: 'learn', labels_verified: false, n: 1000 }).mode, 'fixed');
  assert.match(selectMode({ kind: 'learn', labels_verified: false, n: 1000 }).reasons[0], /BLOCKED/);
  assert.equal(selectMode({ kind: 'learn', labels_verified: true, scope: 'task', n: 1000 }).mode, 'on_demand');
  assert.equal(selectMode({ kind: 'learn', labels_verified: true, scope: 'general', n: 10 }).mode, 'on_demand');
  assert.equal(selectMode({ kind: 'learn', labels_verified: true, scope: 'general', n: 1000, drift: 3 }).mode, 'on_demand');
  const m = selectMode({ kind: 'learn', labels_verified: true, scope: 'general', n: 1000, drift: 1.1 });
  assert.equal(m.mode, 'mutable');
  assert.ok(m.reasons.length >= 1 && m.at);
});

test('邏輯斯迴歸：訓練真的降低 loss；delta 訓練不改基底', () => {
  const X = [], y = [];
  for (let i = 0; i < 200; i++) { const a = (i % 20) / 10 - 1, c = ((i * 7) % 13) / 6 - 1; X.push([a, c]); y.push(a + 0.5 * c > 0 ? 1 : 0); }
  const g = initLogistic(2, 3);
  const before = logLoss(y, predict(g, X));
  const r = fit(g, X, y, { epochs: 300 });
  const after = logLoss(y, predict(r.params, X));
  assert.ok(after < before * 0.6, `${before} -> ${after}`);
  assert.ok(auc(y, predict(r.params, X)) > 0.95);
  const snapshot = Float64Array.from(g.w);
  fit(g, X, y, { epochs: 50, delta: true });
  assert.deepEqual(Array.from(g.w), Array.from(snapshot));
});

test('AUC：單一類別回傳 null，同分取平均名次', () => {
  assert.equal(auc([1, 1], [0.2, 0.3]), null);
  assert.equal(auc([0, 1], [0.5, 0.5]), 0.5);
  assert.equal(auc([0, 1], [0.1, 0.9]), 1);
});
