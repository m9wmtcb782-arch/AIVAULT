import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { analyzePrice, marketStatus, filingDeadline, overlaps } from '../src/stock-engine.mjs';
import { chartSvg } from '../browser/stock-reasoning-panel.mjs';
const dir = JSON.parse(fs.readFileSync(new URL('../../../data/national-audit/stock-market/company-directory.json', import.meta.url)));
test('證券主檔涵蓋各種類且不寫死', () => {
  const by = (c) => dir.rows.find((r) => r[0] === c);
  for (const [c, t] of [['2330', '股票'], ['0050', 'ETF'], ['00878', 'ETF'], ['2881A', '特別股'], ['9910', '股票'], ['5009', '股票']]) assert.equal(by(c)?.[5], t, c);
  assert.equal(by('5090'), undefined, '5090 不存在 → 查無此代號');
  const types = new Set(dir.rows.map((r) => r[5])); for (const t of ['ETN', '臺灣存託憑證(TDR)', '受益證券-不動產投資信託']) assert.ok(types.has(t), t);
  assert.ok(dir.sources.every((s) => /^[0-9a-f]{64}$/.test(s.sha256)));
  assert.ok(dir.rows.some((r) => /KY/.test(r[1])), 'KY 股');
});
test('走勢規則：多頭／空頭／盤整／資料不足', () => {
  const mk = (f) => Array.from({ length: 120 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10), close: f(i), shares: 1000 }));
  assert.equal(analyzePrice(mk((i) => 100 + i)).trend, '多頭');
  assert.equal(analyzePrice(mk((i) => 300 - i)).trend, '空頭');
  assert.equal(analyzePrice(mk((i) => 100 + (i % 2))).trend, '盤整');
  assert.equal(analyzePrice(mk((i) => 100).slice(0, 30)).trend, '資料不足');
  assert.equal(analyzePrice([]).status, 'NO_DATA');
  const d = mk((i) => 100 + (i % 2)); d[100].shares = 9000; const a = analyzePrice(d); assert.ok(a.anomalies.some((x) => x.type === 'VOL_SPIKE' && x.date === d[100].date));
  assert.equal(overlaps([{ date: '2026-03-01', label: '爆量' }], [{ date: '2026-03-04', type: '重大訊息', title: 't' }]).length, 1);
});
test('市場狀態：週日休市、官方休市日、盤中', () => {
  assert.equal(marketStatus(Date.parse('2026-12-13T02:00:00Z'), []).status, '休市');
  assert.equal(marketStatus(Date.parse('2026-12-14T02:00:00Z'), []).status, '開盤中');
  assert.equal(marketStatus(Date.parse('2026-12-14T00:30:00Z'), []).status, '盤前');
  assert.equal(marketStatus(Date.parse('2026-12-14T06:00:00Z'), []).status, '已收盤');
  assert.equal(marketStatus(Date.parse('2027-01-01T02:00:00Z'), [{ Name: '中華民國開國紀念日', Date: '1160101' }]).status, '休市');
  assert.equal(filingDeadline(2025, 4), '2026-03-31');
});
test('時事圖：無資料顯示空狀態、有資料畫標記', () => {
  assert.match(chartSvg([], []), /data-empty/);
  const s = chartSvg([['2026-01-02', 1, 1, 1, 10, 100], ['2026-01-03', 1, 1, 1, 11, 200]], [{ date: '2026-01-03', type: '重大訊息', title: 'x' }]);
  assert.match(s, /thsr-mk/); assert.match(s, /<svg/);
});
test('函式內嵌引擎與模組版本一致', () => {
  const a = fs.readFileSync(new URL('../src/stock-engine.mjs', import.meta.url), 'utf8'); const b = fs.readFileSync(new URL('../../../supabase/functions/tianheng-stock-reasoning/stock-engine.mjs', import.meta.url), 'utf8'); assert.equal(a, b);
  const c = fs.readFileSync(new URL('../src/company-tax-anomaly.mjs', import.meta.url), 'utf8'); const e = fs.readFileSync(new URL('../../../supabase/functions/tianheng-stock-reasoning/company-tax-anomaly.mjs', import.meta.url), 'utf8'); assert.equal(c, e);
});
