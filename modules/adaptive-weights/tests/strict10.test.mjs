import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv } from '../../tianheng-blind-sim/src/parse.mjs';
import { featuresFromRecordsV2, FEATURE_NAMES_V2 } from '../tasks/tianheng-tax.mjs';
import { initMlp, fitMlp, predictMlp } from '../src/mlp.mjs';
import { logLoss } from '../src/metrics.mjs';
import { mcnemarExact, championChallenger } from '../src/champion.mjs';
import { mulberry32 } from '../src/rng.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const CSV = readFileSync(join(ROOT, 'data/national-audit/raw/MOF-TAX-BUDGET-ACTUAL-16910.csv'), 'utf8');
const AT = '2026-11-29T10:27:54+08:00';

test('V2 特徵（23 個）不偷看未來：竄改 110 年實徵，110 年 x2 不變', () => {
  const rowsOf = (csv) => featuresFromRecordsV2(parseMofTaxBudgetCsv(csv, { retrieved_at: AT }).records).rows;
  const lines = CSV.split('\n');
  const idx = lines.findIndex((l) => l.startsWith('"110年/ 總計"'));
  assert.ok(idx > 0);
  const cells = lines[idx].split(','); cells[1] = '1'; cells[4] = '1.0';
  const tampered = [...lines.slice(0, idx), cells.join(','), ...lines.slice(idx + 1)].join('\n');
  const a = rowsOf(CSV).find((r) => r.year === 110 && r.item === '總計');
  const b = rowsOf(tampered).find((r) => r.year === 110 && r.item === '總計');
  assert.equal(a.x2.length, FEATURE_NAMES_V2.length);
  assert.deepEqual(a.x2, b.x2);
  assert.equal(b.y_strict, 1);
});

test('MLP：訓練後 log loss 下降，同種子結果可重現', () => {
  const r = mulberry32(7); const X = [], y = [];
  for (let i = 0; i < 200; i++) { const a = r() * 2 - 1, b = r() * 2 - 1; X.push([a, b]); y.push(a * b > 0 ? 1 : 0); }
  const init = initMlp(2, 8, 3);
  const before = logLoss(y, Array.from(predictMlp(init, X)));
  const m = fitMlp(init, X, y, { epochs: 600, lr: 0.03, l2: 1e-3 });
  const after = logLoss(y, Array.from(predictMlp(m, X)));
  assert.ok(after < before * 0.8, `${before} -> ${after}`);
  assert.deepEqual(Array.from(predictMlp(fitMlp(initMlp(2, 8, 3), X, y, { epochs: 600, lr: 0.03, l2: 1e-3 }), X)), Array.from(predictMlp(m, X)));
});

test('McNemar 精確檢定：已知值', () => {
  assert.equal(mcnemarExact(0, 0), 1);
  assert.equal(mcnemarExact(3, 3), 1);
  assert.ok(Math.abs(mcnemarExact(0, 5) - 0.0625) < 1e-12);
  assert.ok(Math.abs(mcnemarExact(1, 6) - 0.125) < 1e-12);
  assert.ok(Math.abs(mcnemarExact(10, 0) - 2 / 1024) < 1e-12);
});

test('冠軍／挑戰者：沒有明顯贏家就退回固定並寫理由；有明顯贏家才採用', () => {
  const r = mulberry32(11); const n = 300;
  const y = Array.from({ length: n }, () => (r() < 0.5 ? 1 : 0));
  const noisy = (acc) => y.map((v) => (r() < acc ? v : 1 - v) ? 0.9 : 0.1);
  const champ = { id: 'fixed', p: noisy(0.7), thr: 0.5 };
  const same = { id: 'same', p: champ.p.slice(), thr: 0.5 };
  const keep = championChallenger({ task: 't', y, champion: champ, challengers: [same], B: 500, seed: 1 });
  assert.equal(keep.decision, 'keep_fixed'); assert.equal(keep.chosen, 'fixed');
  assert.ok(keep.reasons.some((s) => s.includes('自動退回固定')));
  const great = { id: 'great', p: y.map((v) => (v ? 0.9 : 0.1)), thr: 0.5 };
  const adj = championChallenger({ task: 't', y, champion: champ, challengers: [same, great], B: 500, seed: 1 });
  assert.equal(adj.decision, 'adjust'); assert.equal(adj.chosen, 'great');
  assert.ok(adj.reasons.some((s) => s.includes('採用挑戰者 great')));
});

test('控制器實跑（真實資料）：決策只依驗證、可重現；五個任務（含偵測優先）目前都退回固定', async () => {
  const { runController } = await import('../tools/champion-challenger.mjs');
  const a = runController();
  const strip = (o) => JSON.stringify(o.tasks.map((t) => ({ d: t.decision, c: t.chosen, ch: t.challengers, test: t.test_after_decision })));
  assert.equal(strip(a), strip(runController()));
  assert.equal(a.tasks.length, 5); assert.equal(a.tasks.filter((t) => t.primary).length, 2);
  for (const t of a.tasks) { assert.equal(t.decision, 'keep_fixed'); assert.ok(t.reasons.length >= 2); }
});

test('偵測優先：召回率護欄——挑戰者平衡正確率較高但漏抓更多，仍不採用', () => {
  const n = 400; const r = mulberry32(5);
  const y = Array.from({ length: n }, (_, i) => (i % 4 === 0 ? 1 : 0));
  const champ = { id: 'fixed', p: y.map((v) => (v ? (r() < 0.9 ? 0.9 : 0.1) : (r() < 0.5 ? 0.9 : 0.1))), thr: 0.5 };
  const strictButBlind = { id: 'blind', p: y.map((v) => (v ? (r() < 0.6 ? 0.9 : 0.1) : 0.1)), thr: 0.5 };
  const d = championChallenger({ task: 't', y, metric: 'balanced_accuracy', champion: champ, challengers: [strictButBlind], B: 500, seed: 2, max_recall_drop: 0.05 });
  assert.equal(d.challengers[0].checks.recall_guard, false);
  assert.equal(d.decision, 'keep_fixed');
});
