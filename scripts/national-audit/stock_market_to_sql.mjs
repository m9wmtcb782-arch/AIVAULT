#!/usr/bin/env node
// 把擷取檔轉成冪等 INSERT SQL（以 metadata->>'id' 去重），寫入 public.tax_audit_datasets。
// 用法：node scripts/national-audit/stock_market_to_sql.mjs <datadir> <directory.json> <outdir>
import fs from 'node:fs'; import crypto from 'node:crypto';
const [DIR, DIRJSON, OUT] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const q = (v) => (v === null || v === undefined ? 'null' : "'" + String(v).replace(/'/g, "''") + "'");
const rows = [];
const push = (r) => rows.push(r);
const dj = JSON.parse(fs.readFileSync(DIRJSON, 'utf8')); const srcBy = Object.fromEntries(dj.sources.map((s) => [s.market, s]));
const isinBy = Object.fromEntries(dj.sources.filter((s) => s.kind === 'isin').map((s) => [s.market, s]));
for (const [code, abbr, name, market, ind, type0, isin, listed, cfi] of dj.rows) { const type = type0 || (market === '興櫃' ? '興櫃股票' : '未分類'); const s = isinBy[market]; push({ ds: 'TWSE-TPEX-COMPANY-DIRECTORY', id: 'DIR-' + code, fy: Number(dj.generated_at.slice(0, 4)), agency: abbr + '（' + code + '）', tax: '證券主檔（' + type + '）', ps: null, pe: null, sname: 'TWSE ISIN 一覽表（' + market + '）＋OpenAPI 公司基本資料', url: s.url, hash: s.sha256, meta: { code, abbr, name, market, industry: ind, type, isin, listed, cfi, source_url: s.url, sha256: s.sha256, isin_updated: s.updated, name_sources: dj.sources.filter((x) => x.kind === 'openapi').map((x) => x.url), retrieved_at: dj.generated_at } }); }
for (const f of fs.readdirSync(DIR).filter((f) => /^stock-market-.*\.json$/.test(f))) {
  const j = JSON.parse(fs.readFileSync(DIR + '/' + f, 'utf8'));
  for (const m of j.daily) { const t = JSON.stringify(m.days); const [y, mo] = m.ym.split('-').map(Number); const end = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
    push({ ds: 'TWSE-TPEX-STOCK-DAILY', id: 'DAILY-' + m.code + '-' + m.ym, fy: y, agency: m.name + '（' + m.code + '）', tax: '個股日成交資訊（月檔）', ps: m.ym + '-01', pe: end, sname: m.market === '上市' ? '臺灣證券交易所 STOCK_DAY' : '證券櫃檯買賣中心 個股日成交資訊', url: m.url, hash: sha(t), meta: { code: m.code, name: m.name, market: m.market, ym: m.ym, days: m.days, sha256_days: sha(t), retrieved_at: j.generated_at, unit: '股／元' } }); }
  for (const e of j.events) { const id = 'EV-' + e.code + '-' + e.type + '-' + e.date + '-' + sha(e.title + (e.time || '')).slice(0, 12);
    push({ ds: 'TWSE-TPEX-STOCK-EVENTS', id, fy: e.date ? Number(e.date.slice(0, 4)) : Number(j.generated_at.slice(0, 4)), agency: e.code, tax: e.type, ps: e.date, pe: e.date, sname: e.type === '重大訊息' ? '公開資訊觀測站 重大訊息 t05st01' : (e.market === '上市' ? '臺灣證券交易所 公布注意／處置有價證券' : '證券櫃檯買賣中心 公布注意／處置有價證券'), url: e.url, hash: sha(JSON.stringify(e)), meta: { ...e, retrieved_at: j.generated_at } }); }
}
const seen = new Set(); const uniq = rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
let chunk = [], n = 0, files = [];
const flush = () => { if (!chunk.length) return; const f = OUT + '/insert-' + String(files.length).padStart(3, '0') + '.sql'; fs.writeFileSync(f, chunk.join('\n')); files.push(f); chunk = []; n = 0; };
for (const r of uniq) {
  const meta = { dataset_id: r.ds, id: r.id, ...r.meta };
  const st = 'insert into public.tax_audit_datasets (fiscal_year, agency, tax_type, period_start, period_end, source_name, source_url, source_hash, data_quality, metadata, imported_by) select ' + [r.fy ?? 'null', q(r.agency), q(r.tax), r.ps ? q(r.ps) + '::date' : 'null', r.pe ? q(r.pe) + '::date' : 'null', q(r.sname), q(r.url), q(r.hash), "'validated'", q(JSON.stringify(meta)) + '::jsonb', q(process.env.IMPORTED_BY) + '::uuid'].join(',') + " where not exists (select 1 from public.tax_audit_datasets where metadata->>'dataset_id'=" + q(r.ds) + " and metadata->>'id'=" + q(r.id) + ');';
  chunk.push(st); n += st.length; if (n > 1_200_000) flush();
}
flush();
const counts = {}; for (const r of uniq) counts[r.ds] = (counts[r.ds] || 0) + 1;
fs.writeFileSync(OUT + '/expected.json', JSON.stringify({ counts, ids_sha256: Object.fromEntries(Object.keys(counts).map((d) => [d, sha(uniq.filter((r) => r.ds === d).map((r) => r.id + ':' + r.hash).sort().join('\n'))])) }, null, 1));
console.log(JSON.stringify(counts), files.length, 'files');
