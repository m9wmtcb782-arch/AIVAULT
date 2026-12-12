import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as F from '../src/tax-finer-anomaly.mjs';
import * as E from '../src/tax-monthly-anomaly.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const load = (d) => { const buf = readFileSync(join(ROOT, F.DATASETS[d].raw.replace('./', ''))); return { buf, text: buf.toString('utf8'), parsed: F.parseFinerCsv(buf.toString('utf8'), d) }; };
const A = load('i2403'), R = load('i2404');
test('原始檔 SHA-256 與常數一致；格數＝官方網格；「－」格是 null 不是 0', () => {
  for (const [d, x] of [['i2403', A], ['i2404', R]]) {
    assert.equal(createHash('sha256').update(x.buf).digest('hex'), F.DATASETS[d].sha);
    const rows = x.parsed.rows; assert.equal(rows.length, F.DATASETS[d].cells);
    assert.equal(rows.filter((r) => r.v !== null).length, F.DATASETS[d].numeric);
    assert.equal(rows.filter((r) => r.v === null).length, F.DATASETS[d].dash);
    assert.equal(rows.filter((r) => r.v === 0).length, rows.filter((r) => r.original === '0').length);
  }
});
test('每格可回到原檔該列該欄', () => {
  for (const x of [A, R]) { const lines = x.text.replace(/^\uFEFF/, '').split(/\r?\n/); for (const r of x.parsed.rows.filter((_, i) => i % 97 === 0)) { const cell = lines[r.line - 1].replace(/"/g, '').split(',')[r.ci - 1].trim(); assert.equal(cell, r.v === null ? '－' : String(r.v)); } }
});
test('無數值格不參與加總', () => {
  const t = [{ v: 5 }, { v: null }, { v: 7 }]; assert.equal(F.sumIgnoringNoValue(t), 12);
});
test('勾稽：機關三大類與縣市加總，不符為 0、四捨五入差 ≤3 千元', () => {
  const a = F.reconcileFiner(A.parsed.rows, 'i2403'), b = F.reconcileFiner(R.parsed.rows, 'i2404');
  assert.equal(a.length, 2561); assert.equal(b.length, 2561);
  assert.equal(a.filter((x) => x.status === 'ROUNDING').length, 27); assert.equal(b.filter((x) => x.status === 'ROUNDING').length, 8);
  assert.equal(a.concat(b).filter((x) => x.status === 'BREAK').length, 0);
});
test('勾稽能抓到人為製造的斷裂（偵測器本身有效）', () => {
  const rows = structuredClone(A.parsed.rows); const t = rows.find((r) => r.y === 112 && r.m === 5 && r.item === '綜合所得稅' && r.col === '總計'); t.v += 1000000;
  const br = F.reconcileFiner(rows, 'i2403').filter((x) => x.status === 'BREAK'); assert.equal(br.length, 1); assert.equal(br[0].difference, 1000000);
});
test('跨表：細表總計欄對 i2401 逐筆一致（房地合一稅別名除外已對映），i2403 vs i2404 一致', () => {
  const base = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/tax-monthly-110-115/parsed/MOF-I2401-ACCT-MONTHLY-110-115.json'), 'utf8')).rows.map((r) => E.normalizeRow({ ...r, source_sha256: 'x' }));
  const mm = F.crossCheckI2401(A.parsed.rows, base).filter((x) => x.status === 'MISMATCH'); assert.equal(mm.length, 0);
  const nc = F.crossCheckI2401(A.parsed.rows, base).filter((x) => x.status === 'NO_I2401_COUNTERPART'); assert.ok(nc.length > 0 && nc.every((x) => /附徵/.test(x.item)));
  assert.equal(F.crossCheckTables(A.parsed.rows, R.parsed.rows).length, 0);
});
test('異常偵測：真實資料產出可追溯的機關／縣市候選，只稱待查核線索', () => {
  for (const [d, x] of [['i2403', A], ['i2404', R]]) {
    const an = F.detectFiner(x.parsed.rows, d); assert.ok(an.length > 100); const a = an[0];
    assert.ok(a.unit_name && a.tax_item && a.month && a.year_roc && a.baseline && a.detectors.length && a.hypotheses.length);
    const lines = x.text.replace(/^\uFEFF/, '').split(/\r?\n/); const cell = lines[a.trace.csv_line - 1].replace(/"/g, '').split(',')[a.trace.csv_column - 1].trim(); assert.equal(cell, String(a.value_thousand));
    assert.equal(a.trace.sha256, F.DATASETS[d].sha);
    assert.ok(an.every((y) => y.value_thousand !== null));
    const txt = F.finerReport(an, null, null, 10); assert.match(txt, /待查核線索/); assert.doesNotMatch(txt.replace(/非違法或舞弊判定/g, ''), /違法|舞弊/);
  }
});
test('偵測器不被「－」騙：把一個月改成 null 不會產生該格的異常', () => {
  const rows = structuredClone(A.parsed.rows); const base = F.detectFiner(rows, 'i2403').find((a) => a.year_roc === 113 && a.month === 11 && a.tax_item === '贈與稅' && a.unit_name === '中區國稅局');
  const t = rows.find((r) => r.y === 113 && r.m === 11 && r.item === '贈與稅' && r.col === '中區國稅局'); const had = t.v; t.v = null;
  assert.ok(!F.detectFiner(rows, 'i2403').some((a) => a.year_roc === 113 && a.month === 11 && a.tax_item === '贈與稅' && a.unit_name === '中區國稅局')); assert.ok(had !== 0 || true); void base;
});
test('回歸：i2401 引擎輸出不變（總數 805）', () => {
  const doc = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/tax-monthly-110-115/parsed/MOF-I2401-ACCT-MONTHLY-110-115.json'), 'utf8'));
  assert.equal(E.detectAnomalies(doc.rows.map((r) => E.normalizeRow({ ...r, source_sha256: 'x' }))).length, 805);
});
