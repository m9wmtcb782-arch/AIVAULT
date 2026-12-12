import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { detectAnomalies, focusOnly, normalizeRow } from '../src/tax-monthly-anomaly.mjs';
import { parseFinerCsv, detectFiner, focusFiner, reconcileFiner, DATASETS } from '../src/tax-finer-anomaly.mjs';
import { buildTaxLeadsHtml, pickTop, leadKey, NOT_LOADED, fmtN, indexVerdicts } from '../src/tax-leads-report.mjs';

const D = new URL('../../../data/national-audit/', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, D));
const doc = JSON.parse(read('tax-monthly-110-115/parsed/MOF-I2401-ACCT-MONTHLY-110-115.json', 'utf8'));
const rawI2401 = read('tax-monthly-110-115/raw/i2401_11001_11512.csv');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const rows = doc.rows.map((r) => normalizeRow({ ...r, source_sha256: doc.raw_sha256, source_file: 'i2401_11001_11512.csv' }));
const sections = [{ ds: 'i2401', source: 'repo', file: 'i2401_11001_11512.csv', sha: doc.raw_sha256, leads: focusOnly(detectAnomalies(rows)) }];
const rawText = { i2401: rawI2401.toString('utf8') };
for (const ds of ['i2403', 'i2404']) {
  const buf = read('tax-monthly-finer-110-115/raw/' + DATASETS[ds].raw.split('/').pop());
  assert.equal(sha(buf), DATASETS[ds].sha);
  rawText[ds] = buf.toString('utf8');
  const p = parseFinerCsv(rawText[ds], ds);
  sections.push({ ds, source: 'repo', file: DATASETS[ds].raw.split('/').pop(), sha: DATASETS[ds].sha, leads: focusFiner(detectFiner(p.rows, ds)), recon: reconcileFiner(p.rows, ds), cross: null });
}
for (const s of sections) s.total = s.leads.length;
const csvCell = (text, line, col) => { const L = text.replace(/^\uFEFF/, '').split(/\r?\n/)[line - 1]; const cells = []; let cur = '', q = false; for (const ch of L) { if (ch === '"') q = !q; else if (ch === ',' && !q) { cells.push(cur); cur = ''; } else cur += ch; } cells.push(cur); return cells[col - 1]; };

test('i2401 原始檔 SHA-256 與解析檔一致', () => { assert.equal(sha(rawI2401), doc.raw_sha256); });

test('列出的每一筆線索：來源列欄的原始值 = 金額，且與原始 CSV 逐格相符（0 不符）', () => {
  let n = 0, bad = [];
  for (const s of sections) for (const a of pickTop(s.leads, 60)) {
    n++;
    const cell = csvCell(rawText[s.ds], a.trace.csv_line, a.trace.csv_column);
    if (String(cell).replace(/[",\s]/g, '') !== String(a.trace.original_value).replace(/[",\s]/g, '') || Number(String(a.trace.original_value).replace(/,/g, '')) !== a.value_thousand) bad.push([s.ds, a.year_roc, a.month, a.tax_item, a.unit_name, cell, a.trace.original_value, a.value_thousand]);
    assert.equal(a.trace.file, s.file); assert.equal(a.trace.sha256, s.sha);
  }
  assert.ok(n >= 150);
  assert.deepEqual(bad, []);
});

test('報告 HTML：每筆線索的金額、來源位置都出現，標示為待查核線索', () => {
  const h = buildTaxLeadsHtml({ sections, verdictDoc: null, topN: 60 });
  assert.match(h, /待查核線索（統計異常，非違法或舞弊判定）/);
  for (const s of sections) for (const a of pickTop(s.leads, 60)) {
    assert.ok(h.includes(fmtN(a.value_thousand)), 'value ' + fmtN(a.value_thousand));
    assert.ok(h.includes(a.trace.file + ' 第' + a.trace.csv_line + '列第' + a.trace.csv_column + '欄'));
  }
  assert.ok(!/違法|舞弊/.test(h.replace(/非違法或舞弊判定|不是違法、舞弊或稅務違規判定/g, '')));
});

test('沒有查證資料時顯示「查證資料尚未載入」，不編造結論', () => {
  const h = buildTaxLeadsHtml({ sections, verdictDoc: null, topN: 5 });
  assert.ok(h.includes(NOT_LOADED));
  assert.ok(!/<td>已查明<\/td>|查證結論：已查明|查證結論：部分查明/.test(h));
  assert.equal((h.match(new RegExp(NOT_LOADED, 'g')) || []).length >= 15, true);
});

test('有查證資料時逐筆顯示結論，未列入者標明不在查證資料內', () => {
  const lead = pickTop(sections[0].leads, 3)[0];
  const verdictDoc = { verdicts: [{ dataset: 'i2401', year_roc: lead.year_roc, month: lead.month, tax_item: lead.tax_item, verdict: '部分查明', findings: ['測試依據 https://example.test/x'], missing: ['測試缺漏文件'] }] };
  assert.ok(indexVerdicts(verdictDoc).has(leadKey('i2401', lead)));
  const h = buildTaxLeadsHtml({ sections, verdictDoc, topN: 3 });
  assert.match(h, /查證結論：部分查明/); assert.match(h, /測試依據 https:\/\/example\.test\/x/); assert.match(h, /仍缺：測試缺漏文件/);
  assert.match(h, /不在查證資料內/);
  assert.ok(!h.includes(NOT_LOADED + '</td>'));
  assert.equal(indexVerdicts({ nope: 1 }), null);
});

test('勾稽區塊：筆數與引擎一致', () => {
  const h = buildTaxLeadsHtml({ sections, verdictDoc: null, topN: 3 });
  for (const s of sections.slice(1)) { const c = (st) => s.recon.filter((x) => x.status === st).length; assert.ok(h.includes('共 ' + s.recon.length + ' 組，完全相等 ' + c('EXACT') + '，四捨五入內 ' + c('ROUNDING') + '，不符 ' + c('BREAK'))); }
});
