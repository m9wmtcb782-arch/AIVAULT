#!/usr/bin/env node
// 證券主檔（代號⇄名稱⇄種類⇄產業）：TWSE ISIN 一覽表（strMode=2 上市、4 上櫃、5 興櫃）＋ OpenAPI 公司全名
// （上市 t187ap03_L、上櫃 mopsfin_t187ap03_O、興櫃 mopsfin_t187ap03_R）。權證不收（數量龐大且非本引擎分析對象，於 sources 註明）。不寫死。
// 用法：node scripts/national-audit/build_company_directory.mjs <out.json>
import fs from 'node:fs'; import crypto from 'node:crypto';
const OUT = process.argv[2] || 'data/national-audit/stock-market/company-directory.json';
const UA = { 'User-Agent': 'Mozilla/5.0 AIVAULT-Tianheng' };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sources = []; const full = new Map();
for (const [market, url] of [['上市', 'https://openapi.twse.com.tw/v1/opendata/t187ap03_L'], ['上櫃', 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O'], ['興櫃', 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_R']]) {
  const t = await (await fetch(url, { headers: UA })).text(); const j = JSON.parse(t);
  for (const r of j) { const code = (r['公司代號'] || r.SecuritiesCompanyCode || '').trim(); if (code) full.set(code, (r['公司名稱'] || r.CompanyName || '').trim()); }
  sources.push({ kind: 'openapi', market, url, sha256: sha(t), rows: j.length, as_of_roc: (j[0] && (j[0]['出表日期'] || j[0].Date)) || null });
}
const rows = []; const td = /<td[^>]*>([\s\S]*?)<\/td>/g;
for (const [mode, market] of [[2, '上市'], [4, '上櫃'], [5, '興櫃']]) {
  const url = 'https://isin.twse.com.tw/isin/C_public.jsp?strMode=' + mode;
  const buf = Buffer.from(await (await fetch(url, { headers: UA })).arrayBuffer());
  const html = new TextDecoder('big5').decode(buf);
  let section = '', kept = 0, skipped = 0;
  for (const tr of html.split(/<tr>/i)) {
    const sec = tr.match(/<B>\s*([^<]+?)\s*<B>/); if (sec) { section = sec[1].trim(); continue; }
    const c = [...tr.matchAll(td)].map((m) => m[1].replace(/<[^>]*>/g, '').trim()); if (c.length < 6) continue;
    const m = c[0].match(/^(\S+)[\s\u3000]+(.+)$/); if (!m) continue;
    if (/權證/.test(section)) { skipped++; continue; }
    const code = m[1].trim(), abbr = m[2].trim();
    rows.push([code, abbr, full.get(code) || abbr, market, c[4] || '', section, c[1], c[2], c[5] || '']); kept++;
  }
  sources.push({ kind: 'isin', market, url, sha256: sha(buf), rows: kept, warrants_skipped: skipped, updated: (html.match(/最近更新日期:([\d\/]+)/) || [])[1] || null });
}
fs.mkdirSync(OUT.replace(/\/[^/]+$/, ''), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ generated_at: new Date().toISOString(), cols: ['code', 'abbr', 'name', 'market', 'industry', 'type', 'isin', 'listed', 'cfi'], sources, rows }));
const by = {}; for (const r of rows) { const k = r[3] + '/' + r[5]; by[k] = (by[k] || 0) + 1; }
console.log(rows.length, JSON.stringify(by));
