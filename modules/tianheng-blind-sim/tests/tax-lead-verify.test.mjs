import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { verifyLead, verifyAll, verdictCounts, stripGuesses, VERDICT } from '../src/tax-lead-verify.mjs';
const EVF = new URL('../../../data/national-audit/tax-evidence-110-115/evidence.json', import.meta.url);
const ev = JSON.parse(fs.readFileSync(EVF, 'utf8'));
const clause = (o) => Object.assign({ id: 'x', roc_year: 112, month: 12, tax_item: '綜合所得稅', heading: '綜合所得稅', clause_no: 1, scope: 'month', sentence: '', value_yi: null, change_yi: null, reason: null, tags: [], url: 'https://example.gov/x.pdf', file: 'x.pdf', page: 1, verified: true }, o);

test('佐證雜湊：71 份新聞稿原始 PDF 的 SHA-256 與 evidence.json 一致', () => {
  assert.equal(ev.files.length, 71);
  for (const f of ev.files) { const h = crypto.createHash('sha256').update(fs.readFileSync(new URL('../../../data/national-audit/tax-evidence-110-115/raw/news/' + f.file, import.meta.url))).digest('hex'); assert.equal(h, f.sha256, f.file); }
  for (const c of ev.news) assert.ok(ev.files.some((f) => f.sha256 === c.sha256), c.id);
});
test('每個月份 110/01–115/11 都有新聞稿', () => { const s = new Set(ev.files.map((f) => f.ym)); for (let y = 110; y <= 115; y++) for (let m = 1; m <= 12; m++) if (!(y === 115 && m === 12)) assert.ok(s.has(y + String(m).padStart(2, '0')), y + '/' + m); });
test('無佐證不造假：沒有任何佐證的線索一定是仍待查，且列出缺少的文件', () => {
  const v = verifyLead({ year_roc: 199, month: 1, tax_item: '遺產稅', value_thousand: 100, yoy: { base: 10, diff: 90 } }, { news: [], twse: [] });
  assert.equal(v.verdict, VERDICT.OPEN); assert.equal(v.findings.filter((f) => f.level === 'explained').length, 0); assert.ok(v.missing.length >= 2);
});
test('規則：全國數字一致且新聞稿有同方向原因 → 已查明並引用原句', () => {
  const c = clause({ value_yi: 286, change_yi: -65, reason: '主因退稅增加', tags: ['refund'], sentence: '12月實徵淨額286億元，較上年同月減少65億元(-18.5%)，主因退稅增加；' });
  const v = verifyLead({ year_roc: 112, month: 12, tax_item: '綜合所得稅', value_thousand: 28_600_000, yoy: { base: 35_100_000, diff: -6_500_000 } }, { news: [c] });
  assert.equal(v.verdict, VERDICT.DONE); assert.ok(v.findings.some((f) => f.quote === c.sentence && f.url));
});
test('規則：方向相反時不得判已查明', () => {
  const c = clause({ value_yi: 286, change_yi: 65, reason: '主因退稅增加' });
  const v = verifyLead({ year_roc: 112, month: 12, tax_item: '綜合所得稅', value_thousand: 28_600_000, yoy: { base: 35_100_000, diff: -6_500_000 } }, { news: [c] });
  assert.notEqual(v.verdict, VERDICT.DONE);
});
test('規則：機關／縣市線索只有全國原因 → 最多部分查明', () => {
  const c = clause({ value_yi: 286, change_yi: -65, reason: '主因退稅增加', tags: ['refund'], second_copy_check: 'MATCH_I2401' });
  const v = verifyLead({ year_roc: 112, month: 12, tax_item: '綜合所得稅', unit_name: '新竹市', value_thousand: -3_430_914, yoy: { base: 100, diff: -3_431_014 } }, { news: [c] });
  assert.equal(v.verdict, VERDICT.PART); assert.ok(v.missing[0].includes('新竹市'));
});
test('規則：證交稅與成交值同步才算由成交量解釋', () => {
  const c = clause({ tax_item: '證券交易稅', tags: ['turnover'], sentence: '(1)3月上市上櫃股票平均每日成交值為9,214億元，較上年同期(4,004億元)增1.3倍。' });
  const ok = verifyLead({ year_roc: 112, month: 12, tax_item: '證券交易稅', value_thousand: 230, yoy: { base: 100, diff: 130 } }, { news: [c] });
  assert.equal(ok.verdict, VERDICT.DONE);
  const bad = verifyLead({ year_roc: 112, month: 12, tax_item: '證券交易稅', value_thousand: 500, yoy: { base: 100, diff: 400 } }, { news: [c] });
  assert.notEqual(bad.verdict, VERDICT.DONE);
});
test('未通過後端核對的佐證（verified=false）不得使用', () => {
  const c = clause({ value_yi: 286, change_yi: -65, reason: '主因退稅增加', verified: false });
  assert.equal(verifyLead({ year_roc: 112, month: 12, tax_item: '綜合所得稅', value_thousand: 28_600_000, yoy: { base: 1, diff: -1 } }, { news: [c] }).verdict, VERDICT.OPEN);
});
test('有查核結論時移除「可能原因（待查證）」；仍待查時改標為非查核結論', () => {
  assert.deepEqual(stripGuesses(['可能原因（待查證）：x', 'y'], { verdict: VERDICT.DONE }), ['y']);
  assert.ok(stripGuesses(['可能原因（待查證）：x'], { verdict: VERDICT.OPEN })[0].startsWith('一般背景'));
});
test('真實資料：115/4 全國營所稅 −140 億元由新聞稿「大額退稅案件」查明', () => {
  const v = verifyLead({ year_roc: 115, month: 4, tax_item: '營利事業所得稅', value_thousand: -14_041_467, yoy: { base: -6_600_000, diff: -7_441_467 } }, ev);
  assert.equal(v.verdict, VERDICT.DONE); assert.ok(v.findings.some((f) => /大額退稅/.test(f.quote || '')));
});
test('verdictCounts 加總等於線索數', () => { const vs = verifyAll([{ year_roc: 112, month: 12, tax_item: '綜合所得稅', value_thousand: 1 }, { year_roc: 199, month: 1, tax_item: 'x', value_thousand: 1 }], ev); const c = verdictCounts(vs); assert.equal(c['已查明'] + c['部分查明'] + c['仍待查'], 2); });
