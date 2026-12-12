// 產生 top10 報告（含天衡自動查核結論）與全部線索的查核統計。用法：node scripts/national-audit/verify_tax_leads.mjs
import fs from 'node:fs';
import { detectAnomalies, anomalyReport, normalizeRow, focusOnly } from '../../modules/tianheng-blind-sim/src/tax-monthly-anomaly.mjs';
import { detectFiner, parseFinerCsv, reconcileFiner, crossCheckI2401, finerReport, focusFiner } from '../../modules/tianheng-blind-sim/src/tax-finer-anomaly.mjs';
import { pickTop } from '../../modules/tianheng-blind-sim/src/tax-leads-report.mjs';
import { verifyAll, verdictCounts } from '../../modules/tianheng-blind-sim/src/tax-lead-verify.mjs';
const D = 'data/national-audit/';
const ev = JSON.parse(fs.readFileSync(D + 'tax-evidence-110-115/evidence.json', 'utf8'));
const doc = JSON.parse(fs.readFileSync(D + 'tax-monthly-110-115/parsed/MOF-I2401-ACCT-MONTHLY-110-115.json', 'utf8'));
const base = doc.rows.map((r) => normalizeRow({ ...r, source_sha256: doc.raw_sha256, source_file: 'i2401_11001_11512.csv' }));
const nat = verifyAll(detectAnomalies(base), ev);
fs.writeFileSync(D + 'tax-monthly-110-115/anomaly-report-top10.md', anomalyReport(focusOnly(nat), 10));
const summary = { national_all: verdictCounts(nat), national_focus11: verdictCounts(focusOnly(nat)) };
const fin = {};
for (const ds of ['i2403', 'i2404']) {
  const rows = parseFinerCsv(fs.readFileSync(D + 'tax-monthly-finer-110-115/raw/' + ds + '_11001_11511.csv', 'utf8'), ds).rows;
  fin[ds] = verifyAll(detectFiner(rows, ds), ev);
  summary[ds + '_all'] = verdictCounts(fin[ds]); summary[ds + '_focus11'] = verdictCounts(focusFiner(fin[ds]));
  if (ds === 'i2403') fs.writeFileSync(D + 'tax-monthly-finer-110-115/anomaly-report-top10.md', finerReport(focusFiner(fin[ds]), reconcileFiner(rows, ds), crossCheckI2401(rows, base), 10));
  else fs.writeFileSync(D + 'tax-monthly-finer-110-115/anomaly-report-top10-region.md', finerReport(focusFiner(fin[ds]), null, null, 10));
}
const fl = (v) => v.findings.map((f) => f.text + (f.quote ? '｜原文：「' + f.quote + '」' : '') + (f.url ? '｜出處：' + f.url + (f.location ? '（' + f.location + '）' : '') : ''));
const verdicts = [];
for (const [ds, arr] of [['i2401', nat], ['i2403', fin.i2403], ['i2404', fin.i2404]]) {
  const foc = ds === 'i2401' ? focusOnly(arr) : focusFiner(arr);
  for (const a of pickTop(foc, 300)) { const o = { dataset: ds, year_roc: a.year_roc, month: a.month, tax_item: a.tax_item }; if (a.unit_name) o.unit_name = a.unit_name; o.verdict = a.verification.verdict; o.findings = fl(a.verification); o.missing = a.verification.missing; verdicts.push(o); }
}
fs.writeFileSync(D + 'tax-evidence-110-115/lead-verdicts.json', JSON.stringify({ generated: '2026-12-13', note: '天衡查核結論（每個資料集前 300 筆重點稅目線索；其餘見面板即時查核）', verdicts }));
console.log('verdicts exported', verdicts.length);
const pick = (arr, y, m, item, unit) => arr.filter((a) => a.year_roc === y && a.month === m && a.tax_item === item && (!unit || a.unit_name === unit)).map((a) => ({ unit: a.unit_name || '全國', value: a.value_thousand, verdict: a.verification.verdict, findings: a.verification.findings.map((f) => f.level + '｜' + f.text + (f.quote ? '｜「' + f.quote + '」' : '') + (f.url ? '｜' + f.url : '')), missing: a.verification.missing, related: a.verification.related.length }));
const ex = {
  '112/12 新竹市 綜所稅': pick(fin.i2404, 112, 12, '綜合所得稅', '新竹市'), '115/3 中區國稅局 營所稅': pick(fin.i2403, 115, 3, '營利事業所得稅', '中區國稅局'),
  '113/11 南區國稅局 贈與稅': pick(fin.i2403, 113, 11, '贈與稅', '南區國稅局'), '113/11 臺南市 贈與稅': pick(fin.i2404, 113, 11, '贈與稅', '臺南市'),
  '110/9 中區國稅局 遺產稅': pick(fin.i2403, 110, 9, '遺產稅', '中區國稅局'), '110/9 彰化縣 遺產稅': pick(fin.i2404, 110, 9, '遺產稅', '彰化縣'),
  '112/5 全國 營所稅': pick(nat, 112, 5, '營利事業所得稅'), '115/4 全國 營所稅': pick(nat, 115, 4, '營利事業所得稅'),
  '115/3 全國 證交稅': pick(nat, 115, 3, '證券交易稅'), '115/4 全國 證交稅': pick(nat, 115, 4, '證券交易稅'), '115/5 全國 證交稅': pick(nat, 115, 5, '證券交易稅')
};
fs.writeFileSync(D + 'tax-evidence-110-115/verification-summary.json', JSON.stringify({ summary, examples: ex }, null, 1));
console.log(JSON.stringify(summary)); console.log(JSON.stringify(ex, null, 1));
