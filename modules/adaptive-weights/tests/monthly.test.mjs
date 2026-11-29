import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv } from '../../tianheng-blind-sim/src/parse.mjs';
import { parseMonthlyCsv, buildMonthlyDataset, MONTHLY_FEATURE_NAMES } from '../tasks/tianheng-monthly.mjs';
import { championChallenger } from '../src/champion.mjs';
import { mulberry32 } from '../src/rng.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const RAW = join(ROOT, 'data/national-audit/raw');
const MONTHLY = readFileSync(join(RAW, 'MOF-TAX-MONTHLY-I2401.csv'), 'utf8');
const ANN = parseMofTaxBudgetCsv(readFileSync(join(RAW, 'MOF-TAX-BUDGET-ACTUAL-16910.csv'), 'utf8'), { retrieved_at: 'x' }).records;
const man = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));

test('月資料快照：SHA 與 manifest 相符；110/1–115/10 共 70 月、54 稅目；「－」為缺值不補 0', () => {
  const d = man.datasets.find((x) => x.id === 'MOF-TAX-MONTHLY-I2401');
  assert.equal(createHash('sha256').update(readFileSync(join(RAW, d.original_filename))).digest('hex'), d.sha256);
  assert.match(d.official_url, /^https:\/\/web02\.mof\.gov\.tw\/njswww\/webMain\.aspx\?.*funid=i2401.*cycle=1/);
  const p = parseMonthlyCsv(MONTHLY);
  assert.equal(p.months.length, 70); assert.equal(p.columns.length, 54);
  assert.deepEqual([p.months[0].year, p.months[0].month, p.months.at(-1).year, p.months.at(-1).month], [110, 1, 115, 10]);
  assert.equal(p.months.at(-1).values['金融業營業稅(撥入金融業特別準備金)'], null);
  assert.equal(p.months.at(-1).values['總計'], 566949859);
});

test('月資料逐年 12 個月合計＝16910 年度實徵（全部稅目年度相符）', () => {
  const ds = buildMonthlyDataset(MONTHLY, ANN);
  assert.equal(ds.stats.prev_year_mismatch, 0);
  assert.equal(ds.stats.cur_year_mismatch, 0);
  assert.equal(ds.stats.cur_year_checked, 99);
  assert.equal(ds.rows[0].x.length, MONTHLY_FEATURE_NAMES.length);
  assert.ok(ds.rows.every((r) => r.month >= 1 && r.month <= 11));
  assert.ok(ds.rows.filter((r) => r.year === 115).every((r) => r.y === null));
});

test('月度特徵不偷看未來：竄改 t 年 m+1 月以後的數字，t 年 m 月的特徵不變', () => {
  const lines = MONTHLY.split('\n');
  const tampered = lines.map((l) => (/^"112年 (7|8|9|10|11|12)月"/.test(l) ? l.split(',').map((c, j) => (j === 0 ? c : (/^-?\d+$/.test(c) ? '1' : c))).join(',') : l)).join('\n');
  const a = buildMonthlyDataset(MONTHLY, ANN, { months: [6] }).rows.filter((r) => r.year === 112);
  const b = buildMonthlyDataset(tampered, ANN, { months: [6] }).rows.filter((r) => r.year === 112);
  assert.ok(a.length > 10);
  assert.deepEqual(a.map((r) => r.x), b.map((r) => r.x));
  const a7 = buildMonthlyDataset(MONTHLY, ANN, { months: [7] }).rows.filter((r) => r.year === 112);
  const b7 = buildMonthlyDataset(tampered, ANN, { months: [7] }).rows.filter((r) => r.year === 112);
  assert.notDeepEqual(a7.map((r) => r.x), b7.map((r) => r.x));
});

test('整群 bootstrap：同一群複製很多列不會讓區間假性變窄，也不做 McNemar', () => {
  const r = mulberry32(3); const y = [], champ = [], ch = [], cl = [];
  for (let g = 0; g < 40; g++) { const yy = r() < 0.5 ? 1 : 0; const okA = r() < 0.6, okB = r() < 0.55; for (let k = 0; k < 11; k++) { y.push(yy); cl.push('g' + g); ch.push((okA ? yy : 1 - yy) ? 0.9 : 0.1); champ.push((okB ? yy : 1 - yy) ? 0.9 : 0.1); } }
  const naive = championChallenger({ task: 't', y, champion: { id: 'f', p: champ, thr: 0.5 }, challengers: [{ id: 'c', p: ch, thr: 0.5 }], B: 800, seed: 1 });
  const clus = championChallenger({ task: 't', y, champion: { id: 'f', p: champ, thr: 0.5 }, challengers: [{ id: 'c', p: ch, thr: 0.5 }], B: 800, seed: 1, clusters: cl });
  const w = (d) => d.challengers[0].ci95[1] - d.challengers[0].ci95[0];
  assert.ok(w(clus) > 2 * w(naive), `${w(clus)} vs ${w(naive)}`);
  assert.equal(clus.challengers[0].mcnemar, null);
});
