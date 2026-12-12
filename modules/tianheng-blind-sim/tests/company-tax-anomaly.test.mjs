import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detectCompany, interpret, judge, deriveQuarters } from '../src/company-tax-anomaly.mjs';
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
test('前 50 名每筆都有出處與解讀，引用原文必須逐字存在（不編造）', () => {
  const t = JSON.parse(readFileSync(join(DIR, 'flags-top.json'), 'utf8'));
  assert.equal(t.total, MANIFEST.flags_total); assert.ok(t.top.length <= 50);
  for (const f of t.top) { assert.ok(f.source.url.startsWith('https://mopsov.twse.com.tw/')); assert.ok(['已解讀', '部分解讀', '仍待查'].includes(f.interpretation.verdict)); if (f.interpretation.verdict === '仍待查') assert.ok(f.interpretation.missing); assert.match(f.label, /非違法判定/); }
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
