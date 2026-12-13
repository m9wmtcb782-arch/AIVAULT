import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detectCompany, interpret, judge, decompose, finalize, deriveQuarters } from '../src/company-tax-anomaly.mjs';
import { fetchCompanyBackend } from '../src/company-tax-client.mjs';
import { MANIFEST } from '../src/company-tax-manifest.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const DIR = join(ROOT, 'data/national-audit/company-tax-110-115');
const base = { name: '測試', market: '上市', industry: '測試業', report: 'cr', zip: 'z', file: 'f' };
const co = (code, list) => list.map(([y, q, pbt, tax, paid = null]) => ({ ...base, code, y, q, pbt_ytd: pbt, tax_ytd: tax, pbt_q: null, tax_q: null, taxpaid_ytd: paid }));
test('快照 SHA-256 與筆數符合 manifest', () => {
  const buf = readFileSync(join(DIR, 'company-financials.json'));
  assert.equal(createHash('sha256').update(buf).digest('hex'), MANIFEST.snapshot_sha256);
  assert.equal(JSON.parse(buf).rows.length, MANIFEST.snapshot_rows);
});
test('全量重算旗標數與 manifest 相同（決定性）', () => {
  const j = JSON.parse(readFileSync(join(DIR, 'company-financials.json'), 'utf8'));
  const rows = j.rows.map((a) => Object.fromEntries(j.cols.map((c, i) => [c, a[i]])));
  assert.equal(detectCompany(rows).length, MANIFEST.flags_total);
});
test('Q4 單季 = 全年 − Q3 累計', () => {
  const by = deriveQuarters(co('9001', [[2024, 3, 300000, 60000], [2024, 4, 400000, 100000]]));
  assert.equal(by.get('9001').find((r) => r.q === 4).tax_qd, 40000);
});
test('規則：有效稅率自身跳動、淨退稅、稅前增稅減', () => {
  const rows = co('9002', [[2021, 4, 1e6, 2e5], [2022, 4, 1e6, 2e5], [2023, 4, 1e6, 2e5], [2024, 4, 1e6, -1e5, 9e4]]);
  const f = detectCompany(rows);
  const etr = f.find((x) => x.rule === 'ETR_SELF'); assert.ok(etr); assert.equal(etr.baseline, 2e5); assert.equal(etr.difference, -3e5); assert.equal(etr.code, '9002'); assert.equal(etr.roc, 113);
  assert.ok(f.find((x) => x.rule === 'LARGE_REFUND' && x.amount === 9e4));
  const g = detectCompany(co('9003', [[2023, 1, 1e5, 2e4], [2024, 1, 2e5, 1e4]]));
  assert.ok(g.find((x) => x.rule === 'PBT_TAX_DIVERGE'));
  assert.equal(detectCompany(co('9004', [[2023, 1, 1e5, 2e4], [2024, 1, 1.1e5, 2.2e4]])).length, 0, '正常公司不應被標');
});
test('不造假：沒有附註原文 → 仍待查；有無關文字 → 仍待查；有含金額相關原文 → 已解讀並逐字引用', () => {
  const [f] = detectCompany(co('9005', [[2021, 4, 1e6, 2e5], [2022, 4, 1e6, 2e5], [2023, 4, 1e6, 2e5], [2024, 4, 1e6, -1e5]]));
  assert.equal(interpret(f, null).verdict, '仍待查'); assert.equal(interpret(f, '').quotes.length, 0);
  assert.equal(interpret(f, '本公司董事會通過財報。').verdict, '仍待查');
  const note = '本期認列以前年度所得稅調整數 -300,000 千元。其他。';
  const it = interpret(f, note); assert.equal(it.verdict, '已解讀'); assert.ok(note.includes(it.quotes[0].text));
});
test('前 100 名每筆都有出處與解讀，引用原文必須逐字存在（不編造）', () => {
  const t = JSON.parse(readFileSync(join(DIR, 'flags-top.json'), 'utf8'));
  assert.equal(t.total, MANIFEST.flags_total); assert.ok(t.top.length <= 100);
  for (const f of t.top) { assert.ok(f.source.url.startsWith('https://mopsov.twse.com.tw/')); assert.ok(['已解讀', '部分解讀', '仍待查', '已由數字解釋'].includes(f.interpretation.verdict)); if (f.interpretation.verdict === '仍待查') assert.ok(f.interpretation.missing); assert.match(f.label, /非違法判定/); }
});
test('後端讀取：必須帶使用者 JWT、RLS 0 列被擋', async () => {
  const mk = (n) => async (url, init = {}) => { assert.match(init.headers.Authorization, /Bearer tok/); if (init.method === 'HEAD') return { ok: true, headers: { get: () => '0-0/' + n } }; return { ok: true, json: async () => [{ metadata: { id: 'a', rank: 1 } }] }; };
  const ok = await fetchCompanyBackend({ fetchImpl: mk(MANIFEST.snapshot_rows), token: 'tok', cfg: { url: 'https://x.invalid', key: 'k' } });
  assert.equal(ok.status, 'CONFIRMED'); assert.equal(ok.top.length, 1);
  assert.equal((await fetchCompanyBackend({ fetchImpl: mk(0), token: 'tok', cfg: { url: 'https://x.invalid', key: 'k' } })).status, 'BLOCKED');
  assert.equal((await fetchCompanyBackend({ token: null })).status, 'BLOCKED');
});

test('證據判定：只有逐字、有千分位金額且夠大的調節列才能升級；雜訊與無證據一律仍待查', () => {
  const f = { difference: 1000000, amount: 2000000, source: { url: 'u' } };
  const row = (label, a, raw, text, page = 5) => ({ label, amount_thousand: a, raw_first_number: raw, text: text || (label + ' ' + raw), page });
  const ev = (rows) => ({ pdf: { url: 'p', sha256: 'x' }, searched: 'PDF', rows });
  assert.equal(judge(f, null).verdict, '仍待查'); assert.equal(judge(f, ev([])).verdict, '仍待查');
  const big = judge(f, ev([row('未分配盈餘加徵', 600000, '600,000')])); assert.equal(big.verdict, '已解讀'); assert.equal(big.quotes[0].page, 5); assert.equal(big.coverage_pct, 60);
  assert.equal(judge(f, ev([row('以前年度所得稅低估', 100000, '100,000')])).verdict, '部分解讀');
  assert.equal(judge(f, ev([row('未分配盈餘加徵', 10000, '10,000')])).verdict, '仍待查', '低於差額 5% 不升級');
  assert.equal(judge(f, ev([row('3.遞延所得稅採用資產負債表法', 3, '3'), row('8361 國外營運機構財務報表換算', 9e6, '8361'), row('基本每股盈餘', 9e6, '9,000,000'), row('海外可轉換公司債', 9e6, '9,000,000')])).verdict, '仍待查', '雜訊列不算');
  assert.equal(judge(f, ev([row('虧損扣抵', 9e7, '90,000,000'), row('調整及沖銷', 9e7, '90,000,000')])).verdict, '仍待查', '金額超過差額 150% 或屬沖銷列＝不是這筆差額的解釋');
  const s = judge(f, ev([{ label: '本集團於民國114年度認列有關支柱二所得稅之當期所得稅費用為$800,000。', amount_thousand: 114, raw_first_number: '114', text: '本集團於民國114年度認列有關支柱二所得稅之當期所得稅費用為$800,000。', page: 81, unit: '仟元' }]));
  assert.equal(s.verdict, '已解讀'); assert.equal(s.quotes[0].amount_thousand, 800000);
});

test('數字分解：稅額變動 = 稅前淨利效應 + 稅率效應（算術恆等）；PBT 主導才升「已由數字解釋」，稅率規則與現金規則不升', () => {
  const mk = (code, list) => deriveQuarters(list.map(([y, q, pbt, tax]) => ({ ...base, code, y, q, pbt_ytd: pbt, tax_ytd: tax, pbt_q: pbt, tax_q: tax, taxpaid_ytd: null })));
  const by = mk('9100', [[2023, 2, 100000, 20000], [2024, 2, 400000, 80000]]);
  const fl = { code: '9100', y: 2024, q: 2, rule: 'YOY_MAD', source: { url: 'u' } };
  const d = decompose(fl, by); assert.equal(d.applicable, true); assert.equal(d.label, '由財報數字計算');
  assert.ok(Math.abs(d.pbt_effect + d.rate_effect - d.delta_tax) < 1e-6); assert.equal(d.dominant, 'pbt'); assert.equal(d.explains_flag, true);
  const q0 = { verdict: '仍待查', quotes: [], missing: 'm', url: 'u' }; assert.equal(finalize(fl, q0, d).verdict, '已由數字解釋'); assert.equal(finalize(fl, q0, d).quote_verdict, '仍待查');
  const by2 = mk('9101', [[2023, 2, 400000, 80000], [2024, 2, 400000, 160000]]); const d2 = decompose({ ...fl, code: '9101' }, by2);
  assert.equal(d2.dominant, 'rate'); assert.equal(d2.explains_flag, false); assert.equal(finalize(fl, q0, d2).verdict, '仍待查');
  assert.equal(decompose({ ...fl, rule: 'ETR_INDUSTRY' }, by).explains_flag, false, '稅率規則：分解僅供參考');
  assert.equal(decompose({ ...fl, rule: 'CASH_DIVERGE' }, by).applicable, false);
  const sw = decompose({ ...fl, code: '9102' }, mk('9102', [[2023, 2, -100000, -20000], [2024, 2, 300000, 60000]])); assert.equal(sw.mode, 'swing'); assert.equal(sw.explains_flag, true);
  const bad = decompose({ ...fl, code: '9103' }, mk('9103', [[2023, 2, -100000, -20000], [2024, 2, 300000, 150000]])); assert.equal(bad.explains_flag, false, '本期稅率 50% 不在正常區間，不能硬說是獲利轉強');
  assert.equal(finalize(fl, { verdict: '已解讀', quotes: [{}], url: 'u' }, d).verdict, '已解讀', '有引文時不被數字覆蓋');
});
test('前 100 名：每筆都帶 decomposition；已由數字解釋者必須算術自洽；未解釋者都進重試佇列', () => {
  const t = JSON.parse(readFileSync(join(DIR, 'flags-top.json'), 'utf8')); const q = JSON.parse(readFileSync(join(DIR, 'retry-queue.json'), 'utf8'));
  for (const f of t.top) { const d = f.interpretation.decomposition; assert.ok(d && d.label === '由財報數字計算'); if (f.interpretation.verdict === '已由數字解釋') { assert.equal(d.explains_flag, true); if (d.mode === 'rate_split') assert.ok(Math.abs(d.pbt_effect + d.rate_effect - d.delta_tax) < 1); } }
  const open = t.top.filter((f) => !['已解讀', '已由數字解釋'].includes(f.interpretation.verdict)).map((f) => f.id).sort();
  assert.deepEqual(q.map((x) => x.id).sort(), open); for (const x of q) { assert.ok(x.routes_tried.length >= 4); assert.equal(x.status, 'queued'); }
});
test('弱證據排除：友達式遞延所得稅變動表（>4 欄）與「免稅所得」純課稅所得列不能升級', () => {
  const f = { difference: 1000000, amount: 2000000, source: { url: 'u' } };
  const ev = (rows) => ({ pdf: { url: 'p', sha256: 'x' }, searched: 'PDF', rows });
  const r1 = { label: '虧損扣抵', amount_thousand: 400000, raw_first_number: '2,313,338', text: '虧損扣抵 2,313,338 3,435,627 - (29,696) 5,719,269 (836,939) - 589,207 5,471,537', page: 70 };
  const r2 = { label: '免稅所得', amount_thousand: 600000, raw_first_number: '(600,000)', text: '免稅所得 (600,000) (500,000)', page: 49 };
  const r3 = { label: '免稅所得之所得稅影響數', amount_thousand: 600000, raw_first_number: '(600,000)', text: '免稅所得之所得稅影響數 (600,000) (500,000)', page: 49 };
  assert.equal(judge(f, ev([r1])).verdict, '仍待查'); assert.equal(judge(f, ev([r2])).verdict, '仍待查'); assert.equal(judge(f, ev([r3])).verdict, '已解讀');
});

test('後端每列都帶 原因／佐證資料／結果分析；引文類必須有頁碼、URL、SHA-256；沒證據就明說尚未查明', () => {
  const j = JSON.parse(readFileSync(join(DIR, 'flags-top.json'), 'utf8'));
  assert.ok(j.top.length === 100 || j.top.length > 0);
  for (const f of j.top) {
    assert.ok(f.cause && f.cause.length > 5, f.id + ' 缺原因'); assert.ok(f.analysis && f.analysis.includes(f.interpretation.verdict), f.id + ' 結果分析要包含判定'); assert.ok(f.evidence && f.evidence.financial_report_url);
    if (['已解讀', '部分解讀'].includes(f.interpretation.verdict)) { assert.ok(f.evidence.pdf_url && f.evidence.pdf_sha256 && f.evidence.pdf_page && f.evidence.quote); assert.ok(f.cause.includes(f.evidence.quote)); }
    if (f.interpretation.verdict === '仍待查') assert.match(f.cause, /尚未查明/);
    if (f.interpretation.verdict === '已由數字解釋') assert.match(f.cause, /由財報數字計算/);
  }
});
