import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readPageEngines, RULES } from '../tools/rule-fusion-eval.mjs';

test('頁面 12 推理模組讀得到，且是固定分數（無逐筆輸入）', () => {
  const e = readPageEngines();
  assert.equal(e.length, 12);
  assert.ok(e.every((x) => Number.isInteger(x.score)));
});

test('R1–R4 不讀標籤年終值（改動當年實際達成率與標籤，規則輸出不變）', () => {
  const A = new Map([['113|x', { achievement_pct: 60, actual_thousand: 100 }], ['112|x', { actual_thousand: 70 }]]);
  const r = { item: 'x', year: 114, pace_achievement_pct: 80, x: [0, 0, 0.3], achievement_pct: 200, y_strict: 1 };
  const a = RULES.map((q) => q.f(r, A));
  const b = RULES.map((q) => q.f({ ...r, achievement_pct: 100, y_strict: 0 }, A));
  assert.deepEqual(a, b);
  assert.deepEqual(a, [1, 2, 1, 2]);
});

test('結果檔：測試年未用於挑選，融合權重只在驗證年挑', () => {
  const r = JSON.parse(readFileSync(new URL('../results/rule-fusion-eval.json', import.meta.url), 'utf8'));
  assert.equal(r.protocol.test_used_for_selection, false);
  assert.ok(r.blend_grid_val.every((g) => !('test_auc' in g)));
  const v2 = r.results.find((x) => x.id === 'v2');
  assert.equal(v2.val_auc, 0.9873); assert.equal(v2.test_auc, 0.8145);
});
