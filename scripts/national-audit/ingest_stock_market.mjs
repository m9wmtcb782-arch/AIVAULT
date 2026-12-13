#!/usr/bin/env node
// 天衡股市推理：免費公開資料擷取（TWSE/TPEx 個股日成交、注意/處置股、MOPS 重大訊息）。
// 用法：node scripts/national-audit/ingest_stock_market.mjs <outdir>
// 只抓公開端點、低頻率（每請求間隔 ≥1.5 秒）；不偽造、不寫死。
import fs from 'node:fs'; import crypto from 'node:crypto';
const OUT = process.argv[2] || 'data/national-audit/stock-market';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UNIVERSE = JSON.parse(fs.readFileSync(new URL('./stock-universe.json', import.meta.url)));
if (process.env.STOCKS) UNIVERSE.stocks = UNIVERSE.stocks.filter((s) => process.env.STOCKS.split(',').includes(s.code));
const SKIP_EVENTS = process.env.SKIP_MARKET_EVENTS === '1';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const n = (s) => { const v = Number(String(s).replace(/,/g, '')); return Number.isFinite(v) ? v : null; };
const rocToIso = (s) => { const m = String(s).trim().match(/^(\d{2,3})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/); return m ? (Number(m[1]) + 1911) + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') : null; };
async function get(url, opt = {}) { for (let i = 0; i < 3; i++) { try { const r = await fetch(url, { ...opt, headers: { 'User-Agent': 'Mozilla/5.0 AIVAULT-Tianheng-research', ...(opt.headers || {}) } }); const t = await r.text(); await sleep(1500); if (r.ok) return t; } catch (e) { await sleep(3000); } } return null; }
const months = (from, to) => { const a = []; let [y, m] = from.split('-').map(Number); const [ty, tm] = to.split('-').map(Number); while (y < ty || (y === ty && m <= tm)) { a.push([y, m]); m++; if (m > 12) { m = 1; y++; } } return a; };
const nowYm = (() => { const d = new Date(Date.now() + 8 * 3600e3); return d.getUTCFullYear() + '-' + (d.getUTCMonth() + 1); })();
const daily = []; const events = []; const log = [];
for (const u of UNIVERSE.stocks) {
  for (const [y, m] of months(u.from, nowYm)) {
    let url, rows = [];
    if (u.market === '上市') {
      url = 'https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=' + y + String(m).padStart(2, '0') + '01&stockNo=' + u.code + '&response=json';
      const t = await get(url); if (!t) { log.push({ url, status: 'FETCH_FAILED' }); continue; }
      const j = JSON.parse(t); rows = (j.data || []).map((d) => ({ date: rocToIso(d[0]), shares: n(d[1]), value: n(d[2]), open: n(d[3]), high: n(d[4]), low: n(d[5]), close: n(d[6]), trades: n(d[8]) }));
    } else {
      url = 'https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=' + u.code + '&date=' + y + '/' + String(m).padStart(2, '0') + '/01&response=json';
      const t = await get(url); if (!t) { log.push({ url, status: 'FETCH_FAILED' }); continue; }
      const j = JSON.parse(t); rows = ((j.tables || [])[0]?.data || []).map((d) => ({ date: rocToIso(d[0]), shares: n(d[1]) === null ? null : n(d[1]) * 1000, value: n(d[2]) === null ? null : n(d[2]) * 1000, open: n(d[3]), high: n(d[4]), low: n(d[5]), close: n(d[6]), trades: n(d[8]) }));
    }
    if (rows.length) daily.push({ code: u.code, name: u.name, market: u.market, ym: y + '-' + String(m).padStart(2, '0'), url, days: rows.filter((r) => r.date) });
  }
  console.error('daily', u.code, daily.filter((d) => d.code === u.code).length, 'months');
}
const codes = new Set(JSON.parse(fs.readFileSync(new URL('./stock-universe.json', import.meta.url))).stocks.map((s) => s.code));
for (let y = 2021; !SKIP_EVENTS && y <= Number(nowYm.split('-')[0]); y++) {
  const s = y + '0101', e = y + '1231';
  for (const [kind, url] of [['注意股', 'https://www.twse.com.tw/rwd/zh/announcement/notice?startDate=' + s + '&endDate=' + e + '&response=json'], ['處置股', 'https://www.twse.com.tw/rwd/zh/announcement/punish?startDate=' + s + '&endDate=' + e + '&response=json']]) {
    const t = await get(url); if (!t) { log.push({ url, status: 'FETCH_FAILED' }); continue; }
    for (const d of JSON.parse(t).data || []) {
      if (kind === '注意股' && codes.has(String(d[1]).trim())) events.push({ type: kind, market: '上市', code: String(d[1]).trim(), date: rocToIso(String(d[5]).replace(/\./g, '/')), title: '注意交易資訊：' + d[4], url });
      if (kind === '處置股' && codes.has(String(d[2]).trim())) events.push({ type: kind, market: '上市', code: String(d[2]).trim(), date: rocToIso(d[1]), title: '處置：' + d[5] + '｜' + d[6] + '｜' + d[7], url });
    }
  }
  const ts = y + '/01/01', te = y + '/12/31';
  for (const [kind, url] of [['注意股', 'https://www.tpex.org.tw/www/zh-tw/bulletin/attention?startDate=' + ts + '&endDate=' + te + '&response=json'], ['處置股', 'https://www.tpex.org.tw/www/zh-tw/bulletin/disposal?startDate=' + ts + '&endDate=' + te + '&response=json']]) {
    const t = await get(url); if (!t) { log.push({ url, status: 'FETCH_FAILED' }); continue; }
    for (const d of (JSON.parse(t).tables || [])[0]?.data || []) {
      if (kind === '注意股' && codes.has(String(d[1]).trim())) events.push({ type: kind, market: '上櫃', code: String(d[1]).trim(), date: rocToIso(d[5]), title: '注意交易資訊：' + d[4], url });
      if (kind === '處置股' && codes.has(String(d[2]).trim())) events.push({ type: kind, market: '上櫃', code: String(d[2]).trim(), date: rocToIso(d[1]), title: '處置：' + d[5] + '｜' + d[6], url });
    }
  }
}
console.error('notice/punish events', events.length);
for (const u of UNIVERSE.stocks) {
  for (let roc = 110; roc <= Number(nowYm.split('-')[0]) - 1911; roc++) {
    const url = 'https://mopsov.twse.com.tw/mops/web/ajax_t05st01';
    const body = 'encodeURIComponent=1&step=1&firstin=1&off=1&queryName=co_id&inpuType=co_id&TYPEK=all&co_id=' + u.code + '&year=' + roc;
    const t = await get(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (!t) { log.push({ url, body, status: 'FETCH_FAILED' }); continue; }
    const re = /<tr[^>]*>([\s\S]*?)<\/tr>/g; let m;
    while ((m = re.exec(t))) {
      const tds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => x[1].replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim());
      if (tds.length >= 5 && tds[0] === u.code && /^\d{2,3}\/\d{2}\/\d{2}$/.test(tds[2])) events.push({ type: '重大訊息', market: u.market, code: u.code, date: rocToIso(tds[2]), time: tds[3], title: tds[4], url: 'https://mopsov.twse.com.tw/mops/web/t05st01', query: 'co_id=' + u.code + '&year=' + roc });
    }
  }
  console.error('news', u.code, events.filter((e) => e.code === u.code && e.type === '重大訊息').length);
}
const out = { generated_at: new Date().toISOString(), universe: UNIVERSE, daily, events, fetch_failures: log };
const txt = JSON.stringify(out);
const tag = process.env.STOCKS ? '-' + process.env.STOCKS.replace(/,/g, '_') : '';
fs.writeFileSync(OUT + '/stock-market' + tag + '.json', txt);
fs.writeFileSync(OUT + '/stock-market' + tag + '.sha256', sha(txt) + '\n');
console.error('done', daily.length, 'stock-months', events.length, 'events', log.length, 'failures', sha(txt));
