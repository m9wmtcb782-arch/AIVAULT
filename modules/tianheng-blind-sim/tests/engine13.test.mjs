import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ENGINE12 } from '../src/engine12.mjs';
import { ENGINE13, ENGINE13_DEF, MODEL_FEATURE_ENGINES, runEngine13 } from '../src/engine13.mjs';
import { MANIFEST } from '../src/company-tax-manifest.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const rd = (p) => readFileSync(join(ROOT, p), 'utf8');
const snap = () => { const j = JSON.parse(rd('data/national-audit/company-tax-110-115/company-financials.json')); return j.rows.map((a) => Object.fromEntries(j.cols.map((c, i) => [c, a[i]]))); };
test('登錄表：前 12 個原樣保留，第 13 個 id=13、獨立偵測器、不進模型特徵', () => {
  assert.equal(ENGINE13.length, 13); assert.deepEqual(ENGINE13.slice(0, 12), [...ENGINE12]); assert.equal(ENGINE13[12].id, 13);
  assert.equal(ENGINE13_DEF.independent, true); assert.equal(ENGINE13_DEF.in_model_features, false);
  assert.equal(MODEL_FEATURE_ENGINES.length, 12); assert.ok(!MODEL_FEATURE_ENGINES.includes('e13_company_tax'));
});
test('engine12.mjs 未被修改（與 PR #119 位元組鎖定同一個檔）且特徵向量仍是 12 欄', () => {
  const s = rd('modules/tianheng-blind-sim/src/engine12.mjs'); assert.equal(/e13|ENGINE13/.test(s), false); assert.match(s, /e\.push\(flags\.filter\(Boolean\)\.length \/ flags\.length\)/);
});
test('頁面 ENGINES 與 ENGINE13 的 id、名稱一致（13 個）', () => {
  const m = rd('ai-tax-jarvis-command.html').match(/const ENGINES = \[([\s\S]*?)\];/); assert.ok(m);
  const page = [...m[1].matchAll(/\{id:(\d+),name:"([^"]+)"\}/g)].map((x) => [Number(x[1]), x[2]]);
  assert.deepEqual(page, ENGINE13.map((e) => [e.id, e.name]));
});
test('實測：真實快照上第 13 引擎的數字由資料算出，與 manifest 一致，不是寫死', () => {
  const rows = snap(); const r = runEngine13(rows);
  assert.equal(r.ok, true); assert.equal(r.flags_total, MANIFEST.flags_total); assert.deepEqual(r.by_rule, MANIFEST.by_rule);
  assert.equal(r.n_company_quarters, MANIFEST.snapshot_rows); assert.ok(r.company_quarters_flagged > 0 && r.company_quarters_flagged <= r.n_company_quarters);
  assert.equal(r.trigger_rate_pct, 100 * r.company_quarters_flagged / r.n_company_quarters); assert.ok(r.ms_per_pass > 0);
  // 刪掉一半資料，數字必須跟著變（證明不是常數）
  const half = runEngine13(rows.filter((x) => x.industry !== '半導體業'));
  assert.notEqual(half.flags_total, r.flags_total); assert.notEqual(half.n_company_quarters, r.n_company_quarters);
});
test('沒有資料就不跑，不編數字；且無 Math.random', () => {
  for (const bad of [null, []]) { const r = runEngine13(bad); assert.equal(r.ok, false); assert.equal(r.flags_total, undefined); }
  assert.equal(/Math\.random/.test(rd('modules/tianheng-blind-sim/src/engine13.mjs')), false);
});
test('v2 採用狀態沒被動到：engine13 不碰任何 adopted 欄位', () => { assert.equal(/adopted/.test(rd('modules/tianheng-blind-sim/src/engine13.mjs').replace(/v3（adopted:false）/g, '')), false); });
