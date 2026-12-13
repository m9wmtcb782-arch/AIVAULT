import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { view, sparkSvg, cardHtml, fmtCap } from '../browser/top100-quotes.mjs';

const it = (q, closes = [['2026-12-10', 100], ['2026-12-11', 102]]) => ({ rank: 3, code: '2317', name: '鴻海', market_cap_twd: 2.8996e12, quote: q, closes });
test('view：有成交價時算漲跌與漲跌幅', () => {
  const w = view(it({ last: 110, prev_close: 100, date: '20261211', time: '13:30:00' }));
  assert.equal(w.live, true); assert.equal(w.ch, 10); assert.equal(Math.round(w.pct * 100) / 100, 10);
});
test('view：無成交價退回昨收並標示 live=false，不補假價', () => {
  const w = view(it({ last: null, prev_close: 100, date: '20261211', time: '09:00:00' }));
  assert.equal(w.live, false); assert.equal(w.last, 100); assert.equal(w.ch, 0);
  assert.match(cardHtml(it({ last: null, prev_close: 100, date: '20261211', time: '09:00:00' })), /無成交，顯示昨收/);
});
test('卡片：無報價時標示 NOT VERIFIED 而不是數字', () => {
  const h = cardHtml(it(null)); assert.match(h, /NOT VERIFIED/); assert.doesNotMatch(h, /th100-px/);
});
test('sparkSvg：最新交易日晚於最後收盤時才補最新價為最後一點；資料不足不畫線', () => {
  assert.match(sparkSvg([['2026-12-10', 100]], null, null, 100), /走勢資料不足/);
  const a = sparkSvg([['2026-12-10', 100], ['2026-12-11', 102]], 105, '20261211', 100); assert.doesNotMatch(a, /<circle/);
  const b = sparkSvg([['2026-12-10', 100], ['2026-12-11', 102]], 105, '20261214', 100); assert.match(b, /<circle/);
});
test('fmtCap：兆／億', () => { assert.equal(fmtCap(5.2124e13), '52.12 兆'); assert.equal(fmtCap(1.081e11), '1,081 億'); });
test('Edge Function：top100 模式存在、不寫入後端；所有 dataset_id 查詢走 RPC', () => {
  const s = readFileSync(new URL('../../../supabase/functions/tianheng-stock-reasoning/index.ts', import.meta.url), 'utf8');
  assert.match(s, /action === 'top100'/); assert.match(s, /rpc\/th_ds\?/); assert.match(s, /tse_' \+ c \+ '\.tw/);
  const t = s.slice(s.indexOf('async function top100'), s.indexOf('async function analyze'));
  assert.doesNotMatch(t, /insert\(/);
});
