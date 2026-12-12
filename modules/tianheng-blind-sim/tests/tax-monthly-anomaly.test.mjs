import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as E from '../src/tax-monthly-anomaly.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const D = join(ROOT, 'data/national-audit/tax-monthly-110-115');
const doc = JSON.parse(readFileSync(join(D, 'parsed/MOF-I2401-ACCT-MONTHLY-110-115.json'), 'utf8'));
const raw = readFileSync(join(D, 'raw/i2401_11001_11512.csv'));
const sha = createHash('sha256').update(raw).digest('hex');
const rows = doc.rows.map((r) => E.normalizeRow({ ...r, source_sha256: sha, source_file: 'i2401_11001_11512.csv' }));
const lines = raw.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
test('官方原始檔 SHA-256 與解析檔一致，每格都解析（含「－」）', () => {
  assert.equal(sha, doc.raw_sha256);
  const months = lines.slice(1).filter((l) => l.trim()).length;
  const cols = lines[0].split(',').length - 1;
  assert.equal(rows.length, months * cols);
  assert.equal(new Set(rows.map((r) => r.y + '|' + r.m + '|' + r.item)).size, rows.length);
});
test('每筆數值回到原始 CSV 該列該欄完全相同', () => {
  for (const r of rows) {
    const cell = lines[r.line - 1].split(',')[r.col - 1].replace(/"/g, '').trim();
    assert.equal(r.v === null ? '－' : String(r.v), cell === '-' ? '－' : cell, r.y + '/' + r.m + ' ' + r.item);
  }
});
test('勾稽：總計與第一層稅目、小計與細項；差額照原表保留', () => {
  const rec = E.reconcile(rows); const bad = rec.filter((x) => !x.ok);
  assert.ok(rec.length > 700);
  assert.equal(bad.length, doc.parse_log.filter((e) => e.action === 'reconciliation_difference').length);
});
test('查詢：年度／月份／稅目、同月跨年、同年跨月、趨勢', () => {
  assert.equal(E.query(rows, { year: 110, month: 5, item: '綜合所得稅' }).length, 1);
  assert.equal(E.sameMonthAcrossYears(rows, 5, '綜合所得稅').length, 6);
  assert.equal(E.sameYearAcrossMonths(rows, 115, '總計').length, doc.months_in_source - 60);
  assert.ok(E.trend(rows, '總計').length >= 50);
});
test('異常偵測：真實資料至少一筆候選，可追溯原始檔，且只稱待查核線索', () => {
  const an = E.detectAnomalies(rows);
  assert.ok(an.length > 0);
  const a = an[0];
  assert.ok(a.detectors.length >= 1 && a.hypotheses.length >= 1);
  assert.equal(a.trace.sha256, sha);
  const cell = lines[a.trace.csv_line - 1].split(',')[a.trace.csv_column - 1].trim();
  assert.equal(cell, String(a.value_thousand));
  const txt = E.anomalyReport(an, 10);
  assert.match(txt, /待查核線索/);
  assert.doesNotMatch(txt.replace(/非違法或舞弊判定|不代表違法、舞弊或稅務違規/g, ''), /違法|舞弊/);
});
