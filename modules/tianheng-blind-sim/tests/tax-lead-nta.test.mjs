import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { verifyLead, VERDICT, ntaMatch, amountsTwd } from '../src/tax-lead-verify.mjs';
const D = new URL('../../../data/national-audit/tax-evidence-110-115/', import.meta.url);
const ev = JSON.parse(fs.readFileSync(new URL('evidence.json', D), 'utf8'));
const lv = JSON.parse(fs.readFileSync(new URL('lead-verdicts.json', D), 'utf8'));
const nta = (o) => Object.assign({ id: 'n', agency: '財政部中區國稅局', roc_year: 115, month: 4, sentence: '', url: 'https://www.ntbca.gov.tw/x', title: 't', illustrative_example: false, verified: true, sha256: 'a' }, o);
const lead = (o) => Object.assign({ year_roc: 115, month: 3, tax_item: '營利事業所得稅', unit_name: '中區國稅局', value_thousand: -1076643, yoy: { base: 100, diff: -1076743 } }, o);

test('國稅局新聞稿：同句明確寫出機關、稅目、月份且金額吻合 → 已查明', () => {
  const c = nta({ sentence: '中區國稅局115年3月營利事業所得稅因大額退稅案件，退稅金額10億7,664萬元，實徵淨額為負。' });
  const v = verifyLead(lead(), { news: [], twse: [], nta: [c] });
  assert.equal(v.verdict, VERDICT.DONE); assert.ok(v.findings.some((f) => f.rule === 'nta_release' && f.quote === c.sentence));
});
test('國稅局新聞稿：沒有寫出該月份 → 不得判已查明', () => {
  const c = nta({ sentence: '中區國稅局營利事業所得稅退稅金額10億7,664萬元。' });
  assert.notEqual(verifyLead(lead(), { news: [], twse: [], nta: [c] }).verdict, VERDICT.DONE);
});
test('國稅局新聞稿：寫的是別的機關 → 不得判已查明', () => {
  const c = nta({ sentence: '南區國稅局115年3月營利事業所得稅退稅金額10億7,664萬元。', agency: '財政部南區國稅局' });
  assert.notEqual(verifyLead(lead(), { news: [], twse: [], nta: [c] }).verdict, VERDICT.DONE);
});
test('國稅局新聞稿：舉例說明句（甲君等）一律不採用', () => {
  const c = nta({ sentence: '中區國稅局115年3月營利事業所得稅退稅金額10億7,664萬元。', illustrative_example: true });
  assert.equal(verifyLead(lead(), { news: [], twse: [], nta: [c] }).verdict, VERDICT.OPEN);
});
test('國稅局新聞稿：金額與方向都不吻合 → 最多部分查明', () => {
  const c = nta({ sentence: '中區國稅局115年3月營利事業所得稅件數增加，金額5萬元。' });
  const l = lead({ value_thousand: 50_000_000, yoy: { base: 1, diff: -1 } });
  const v = verifyLead(l, { news: [], twse: [], nta: [c] }); assert.equal(v.verdict, VERDICT.PART);
});
test('縣市線索：新聞稿只有機關名、沒有縣市名 → 不算命名', () => {
  const c = nta({ sentence: '中區國稅局115年3月營利事業所得稅退稅金額10億7,664萬元。' });
  assert.equal(ntaMatch(lead({ unit_name: '彰化縣' }), c), null);
});
test('金額解析：億、萬、千分位', () => { assert.ok(amountsTwd('10億7,664萬元').some((n) => n === 1076640000)); assert.ok(amountsTwd('補稅金額10億5,628萬餘元').some((n) => Math.abs(n - 1056280000) < 1e6)); });
test('真實佐證：所有國稅局新聞稿原始檔雜湊一致；舉例句已標記', () => {
  assert.ok(ev.nta.length >= 200); assert.equal(ev.nta_files.length, 845);
  for (const f of ev.nta_files.filter((f) => f.relevant)) { const h = crypto.createHash('sha256').update(fs.readFileSync(new URL('raw/nta/' + f.file, D))).digest('hex'); assert.equal(h, f.sha256, f.file); }
  assert.ok(ev.nta.some((c) => c.illustrative_example) && ev.nta.every((c) => typeof c.illustrative_example === 'boolean'));
});
test('倍數與無百分比句子：112/5 營所稅 +12.8倍 → 1280%；無百分比句有金額變動', () => {
  const a = ev.news.find((c) => c.roc_year === 112 && c.month === 5 && c.tax_item === '營利事業所得稅' && c.scope === 'month');
  assert.equal(a.change_yi, 2961); assert.equal(a.change_pct, 1280);
  assert.ok(ev.news.filter((c) => c.change_yi != null).length >= 950);
});
test('lead-verdicts.json 格式符合 PDF 第 27 章讀取格式，且未出現沒有佐證的「已查明」', () => {
  assert.ok(lv.verdicts.length > 800);
  for (const v of lv.verdicts) { assert.ok(['i2401', 'i2403', 'i2404'].includes(v.dataset)); assert.ok(['已查明', '部分查明', '仍待查'].includes(v.verdict)); assert.ok(Array.isArray(v.findings) && Array.isArray(v.missing)); if (v.dataset === 'i2401') assert.equal(v.unit_name, undefined); if (v.verdict === '已查明') assert.ok(v.findings.some((f) => /https?:\/\//.test(f))); }
});
