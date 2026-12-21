import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ENGINE12, engine12Features } from '../src/engine12.mjs';
import { readPageEngines } from '../tools/rule-fusion-eval.mjs';

test('12 引擎名稱與 id 與頁面 ENGINES 一致', () => {
  const page = readPageEngines();
  assert.deepEqual(ENGINE12.map((e) => [e.id, e.name]), page.map((e) => [e.id, e.name]));
});

test('引擎不讀標籤年終值（改動當年 16910 列與標籤，輸出不變）', () => {
  const A = new Map(); for (let y = 108; y <= 113; y++) A.set(`${y}|x`, { achievement_pct: 80 + y - 108, actual_thousand: 100 + y });
  const r = { item: 'x', year: 114, month: 6, pace_achievement_pct: 90, x: [0.5, -0.1, 0.05, 0.02, -0.08, 0.4, 0.5, -0.2, 0.06, 0.1, 1, 0, 0.1, 0.08], achievement_pct: 200, y_strict: 1 };
  const T = new Map([['114|6', 0.03]]);
  const a = engine12Features(r, A, T);
  A.set('114|x', { achievement_pct: 10, actual_thousand: 1 });
  const b = engine12Features({ ...r, achievement_pct: 50, y_strict: 0 }, A, T);
  assert.equal(a.length, 12); assert.deepEqual(a, b);
});

test('v3 候選檔：未用測試挑選、閘門結果誠實記錄、雜湊一致', () => {
  const d = JSON.parse(readFileSync(new URL('../weights/tianheng-monthly-rank.v3-engine12.json', import.meta.url), 'utf8'));
  const r = JSON.parse(readFileSync(new URL('../results/engine12-v3-eval.json', import.meta.url), 'utf8'));
  assert.equal(d.provenance.test_used_for_selection, false);
  assert.equal(d.adopted, d.gate.passed);
  assert.equal(r.artifact_sha256, d.sha256);
  assert.equal(d.model.feature_names.length, 26);
  assert.ok(d.gate.validation_ranking.every((x) => !('test_auc' in x)));
});
