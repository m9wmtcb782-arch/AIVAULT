// 天衡 股市判斷分析推理（第一基地 Supabase Edge Function）。
// 讀取一律用呼叫者 JWT（RLS：tax_audit_memberships 成員才讀得到），不用 service_role。純規則、可重現。
import { detectCompany, RULES } from './company-tax-anomaly.mjs';
import { analyzePrice, overlaps, marketStatus, industryCompare, filingDeadline, DISCLAIMER, TH, RULE_TEXT } from './stock-engine.mjs';
const URL_ = Deno.env.get('SUPABASE_URL')!; const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const J = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
const DS = { dir: 'TWSE-TPEX-COMPANY-DIRECTORY', daily: 'TWSE-TPEX-STOCK-DAILY', ev: 'TWSE-TPEX-STOCK-EVENTS', snap: 'TWSE-MIS-QUOTE-SNAPSHOT', fin: 'MOPS-COMPANY-TAX-QUARTERLY-110-115', top: 'MOPS-COMPANY-TAX-FLAGS-TOP50', hits: 'GOV-PROCUREMENT-AUDIT-HITS', queue: 'STOCK-GAP-RETRY-QUEUE', top100: 'TWSE-TOP100-MARKETCAP' };
const hex = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
function db(auth: string) {
  const H = { apikey: ANON, Authorization: auth, Accept: 'application/json' };
  // 500 修正：PostgREST 把 metadata->>key 的 key 當參數，generic plan 用不到運算式索引而全表掃描（statement timeout）。
  // 凡是以 dataset_id 為首的查詢，改走 RPC th_ds／th_ds_prefix（key 為字面值、SECURITY INVOKER、RLS 照常）。
  function route(q: string): { url: string; init: any } | null {
    let m = q.match(/^tax_audit_datasets\?metadata->>dataset_id=eq\.([^&]+)(.*)$/);
    if (m) { let rest = m[2]; const b: any = { p_ds: decodeURIComponent(m[1]) };
      const k = rest.match(/&metadata->>(id|code|industry|ym|type)=eq\.([^&]+)/); if (k) { b.p_key = k[1]; b.p_val = decodeURIComponent(k[2]); rest = rest.replace(k[0], ''); }
      return { url: 'rpc/th_ds?' + rest.replace(/^&/, ''), init: { method: 'POST', body: JSON.stringify(b) } }; }
    m = q.match(/^tax_audit_datasets\?metadata->>dataset_id=like\.([A-Za-z0-9-]+)\*(.*)$/);
    if (m) return { url: 'rpc/th_ds_prefix?' + m[2].replace(/^&/, ''), init: { method: 'POST', body: JSON.stringify({ p_prefix: m[1] }) } };
    return null;
  }
  async function rpcPost(name: string, body: unknown, qs: string, max = 5000) { const out: any[] = []; for (let o = 0; o < max; o += 1000) { const r = await fetch(URL_ + '/rest/v1/rpc/' + name + '?' + qs, { method: 'POST', body: JSON.stringify(body), headers: { ...H, 'Content-Type': 'application/json', Range: o + '-' + (o + 999) } }); if (!r.ok) throw new Error('後端讀取失敗 HTTP ' + r.status); const a = await r.json(); out.push(...a); if (a.length < 1000) break; } return out; }
  async function all(q: string, max = 20000) { const out: any[] = []; let rt = route(q); for (let o = 0; o < max; o += 1000) { let r = rt ? await fetch(URL_ + '/rest/v1/' + rt.url, { ...rt.init, headers: { ...H, 'Content-Type': 'application/json', Range: o + '-' + (o + 999) } }) : await fetch(URL_ + '/rest/v1/' + q, { headers: { ...H, Range: o + '-' + (o + 999) } });
    if (rt && [400, 404, 406].includes(r.status)) { rt = null; r = await fetch(URL_ + '/rest/v1/' + q, { headers: { ...H, Range: o + '-' + (o + 999) } }); } // RPC 不可用時退回原 REST 查詢（較慢但結果相同）
    if (!r.ok) throw new Error('後端讀取失敗 HTTP ' + r.status); const a = await r.json(); out.push(...a); if (a.length < 1000) break; } return out; }
  async function rpc(name: string) { const r = await fetch(URL_ + '/rest/v1/rpc/' + name, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: '{}' }); return r.ok ? r.json() : null; }
  async function uid() { const r = await fetch(URL_ + '/auth/v1/user', { headers: { apikey: ANON, Authorization: auth } }); return r.ok ? (await r.json()).id : null; }
  async function insert(rows: any[]) { const u = await uid(); rows = rows.map((x) => ({ ...x, imported_by: u })); const r = await fetch(URL_ + '/rest/v1/tax_audit_datasets', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify(rows) }); return r.status; }
  return { all, rpc, insert, uid, rpcPost };
}
const T = 'tax_audit_datasets?metadata->>dataset_id=eq.';
const n_ = (s: any) => { const v = Number(String(s ?? '').replace(/,/g, '')); return Number.isFinite(v) ? v : null; };
const roc2iso = (s: string) => { const m = String(s).trim().match(/^(\d{2,3})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/); return m ? (Number(m[1]) + 1911) + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') : null; };
/** 補缺：後端沒有近期日成交時，依序嘗試官方免費來源，抓到就寫回後端；全部失敗就寫入重試佇列。每次嘗試都記錄 URL／狀態／結果。 */
async function fillDaily(d: any, co: any, have: Set<string>) {
  const attempts: any[] = []; const now = new Date(Date.now() + 8 * 3600e3); const yms: string[] = [];
  for (let k = 5; k >= 0; k--) { const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1)); yms.push(t.toISOString().slice(0, 7)); }
  const todo = yms.filter((ym, i) => !have.has(ym) || i === yms.length - 1);
  const rows: any[] = [];
  for (const ym of todo) {
    const [y, m] = ym.split('-');
    const routes = co.market === '上市' ? ['https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=' + y + m + '01&stockNo=' + co.code + '&response=json', 'https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&date=' + y + m + '01&stockNo=' + co.code]
      : co.market === '上櫃' ? ['https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=' + co.code + '&date=' + y + '/' + m + '/01&response=json']
      : ['https://www.tpex.org.tw/www/zh-tw/emerging/historical?code=' + co.code + '&date=' + y + '/' + m + '/01&response=json'];
    let got: any[] | null = null;
    for (const url of routes) {
      let status = 0, result = '';
      try { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 AIVAULT-Tianheng' } }); status = r.status; const t = await r.text(); let j: any = null; try { j = JSON.parse(t); } catch { result = '非 JSON'; }
        if (j) { const data = j.data || (j.tables && j.tables[0] && j.tables[0].data) || []; const tw = co.market === '上市';
          got = data.map((x: any) => ({ date: roc2iso(x[0]), shares: tw ? n_(x[1]) : (n_(x[1]) === null ? null : n_(x[1])! * 1000), value: tw ? n_(x[2]) : (n_(x[2]) === null ? null : n_(x[2])! * 1000), open: n_(x[3]), high: n_(x[4]), low: n_(x[5]), close: n_(x[6]), trades: n_(x[8]) })).filter((x: any) => x.date && x.close);
          result = got!.length + ' 個交易日'; if (!got!.length) got = null; }
      } catch (e) { result = String(e); }
      attempts.push({ url, status, result, at: new Date().toISOString() });
      if (got) { const txt = JSON.stringify(got); const h = await hex(txt); const end = new Date(Date.UTC(Number(y), Number(m), 0)).toISOString().slice(0, 10);
        rows.push({ ym, url, days: got, row: { fiscal_year: Number(y), agency: (co.abbr || co.code) + '（' + co.code + '）', tax_type: '個股日成交資訊（月檔）', period_start: ym + '-01', period_end: end, source_name: '官方公開日成交（天衡補缺自動擷取）', source_url: url, source_hash: h, data_quality: 'unverified', metadata: { dataset_id: DS.daily, id: 'DAILY-' + co.code + '-' + ym, code: co.code, name: co.abbr, market: co.market, ym, days: got, sha256_days: h, retrieved_at: new Date().toISOString(), fill: true } } }); break; }
    }
  }
  let persisted = 0;
  for (const r of rows) { const ex = await d.all('tax_audit_datasets?metadata->>dataset_id=eq.' + DS.daily + '&metadata->>id=eq.' + encodeURIComponent(r.row.metadata.id) + '&select=id,source_hash&limit=1', 1);
    if (ex.length && ex[0].source_hash === r.row.source_hash) continue;
    if (ex.length) continue; // 舊月份已存在（當月更新由排程補）
    const st = await d.insert([r.row]); if (st === 201) persisted++; }
  return { attempts, rows, persisted };
}
async function enqueue(d: any, code: string, item: string, reason: string, attempts: any[]) {
  const id = 'Q-' + code + '-' + item; const ex = await d.all('tax_audit_datasets?metadata->>dataset_id=eq.' + DS.queue + '&metadata->>id=eq.' + encodeURIComponent(id) + '&select=id&limit=1', 1);
  if (ex.length) return 'QUEUED_EXISTS';
  const st = await d.insert([{ fiscal_year: new Date().getUTCFullYear(), agency: code, tax_type: '股市推理補缺重試佇列', source_name: '天衡股市推理補缺', source_url: (attempts[0] && attempts[0].url) || 'n/a', source_hash: await hex(id + JSON.stringify(attempts)), data_quality: 'unverified', metadata: { dataset_id: DS.queue, id, code, item, reason, attempts, status: 'queued', queued_at: new Date().toISOString(), retry: '下次查詢或排程（scripts/national-audit/ingest_stock_market.mjs）重試' } }]);
  return st === 201 ? 'QUEUED' : 'QUEUE_INSERT_FAILED_HTTP_' + st;
}

async function search(d: any, q: string) {
  q = q.trim(); if (!q) return { results: [] };
  const enc = encodeURIComponent;
  const rows = /^\d+[A-Z]?$/i.test(q) ? await d.all(T + DS.dir + '&metadata->>code=like.' + enc(q + '*') + '&select=metadata&limit=20', 20) : await d.all(T + DS.dir + '&or=(metadata->>abbr.ilike.' + enc('*' + q + '*') + ',metadata->>name.ilike.' + enc('*' + q + '*') + ')&select=metadata&limit=20', 20);
  const results = rows.map((r: any) => ({ 代號: r.metadata.code, 簡稱: r.metadata.abbr, 公司名稱: r.metadata.name, 市場: r.metadata.market, 來源: r.metadata.source_url }));
  return { results, message: results.length ? null : '查無此代號／公司（已查後端 ' + DS.dir + '：上市 t187ap03_L、上櫃 mopsfin_t187ap03_O、興櫃 mopsfin_t187ap03_R）' };
}
async function quote(d: any, code: string) {
  const retrieved = new Date().toISOString();
  const hr = await fetch('https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule').catch((e) => null);
  const holidays = hr && hr.ok ? await hr.json() : null;
  const ms = marketStatus(Date.now(), holidays || []);
  const dirRow = (await d.all(T + DS.dir + '&metadata->>code=eq.' + encodeURIComponent(code) + '&select=metadata&limit=1', 1))[0];
  if (!dirRow) return { status: 'NOT_FOUND', message: '查無此代號', market_status: ms };
  const ex = dirRow.metadata.market === '上市' ? 'tse' : 'otc';
  const misUrl = 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=' + ex + '_' + code + '.tw|tse_t00.tw&json=1&delay=0';
  let raw = '', http = 0; try { const r = await fetch(misUrl, { headers: { 'User-Agent': 'Mozilla/5.0 AIVAULT-Tianheng', Referer: 'https://mis.twse.com.tw/stock/index.jsp' } }); http = r.status; raw = await r.text(); } catch (e) { return { status: 'SOURCE_ERROR', error: String(e), market_status: ms, holiday_source: holidays ? 'OK' : 'FAILED' }; }
  let arr: any[] = []; try { arr = JSON.parse(raw).msgArray || []; } catch { return { status: 'SOURCE_ERROR', error: 'MIS HTTP ' + http + ' 非 JSON', market_status: ms }; }
  const num = (v: any) => { const x = Number(String(v ?? '').split('_')[0]); return Number.isFinite(x) && x > 0 ? x : null; };
  const pick = (m: any) => m && ({ code: m.c, name: m.n, time: m.d + ' ' + m.t, last: num(m.z), open: num(m.o), high: num(m.h), low: num(m.l), prev_close: num(m.y), volume_lots: num(m.v), best_bid: num(m.b), best_ask: num(m.a) });
  const stock = pick(arr.find((m) => m.c === code)); const index = pick(arr.find((m) => m.c === 't00'));
  const sha = await hex(raw);
  // 存檔：每檔每分鐘最多一筆快照（冪等：metadata.id）。
  let persisted = 'SKIPPED';
  if (stock) { const minute = (stock.time || '').slice(0, 14); const id = 'MIS-' + code + '-' + minute; const ex0 = await d.all(T + DS.snap + '&metadata->>id=eq.' + encodeURIComponent(id) + '&select=id&limit=1', 1);
    if (ex0.length) persisted = 'EXISTS'; else { const st = await d.insert([{ fiscal_year: Number(String(stock.time).slice(0, 4)) || null, agency: (stock.name || code) + '（' + code + '）', tax_type: '個股近即時報價快照', source_name: '臺灣證券交易所 基本市況報導網站 MIS getStockInfo', source_url: misUrl, source_hash: sha, data_quality: 'unverified', metadata: { dataset_id: DS.snap, id, code, retrieved_at: retrieved, sha256: sha, stock, index, market_status: ms.status, label: '近即時（官方公開資料，約延遲數秒）' } }]); persisted = st === 201 ? 'INSERTED' : 'INSERT_FAILED_HTTP_' + st; } }
  return { status: stock ? 'OK' : 'NO_QUOTE', label: '近即時（官方公開資料，約延遲數秒）', market_status: ms, holiday_source: holidays ? 'https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule' : 'FAILED', stock, index, source: misUrl, sha256: sha, retrieved_at: retrieved, persisted };
}

/** 市值前 100 名上市公司：排名取自後端 TWSE-TOP100-MARKETCAP（TWSE OpenAPI 股數×收盤價），報價用 MIS 批次（2 次呼叫，每次 50 檔），走勢取後端日成交最近 30 個交易日收盤。不寫入後端、不補假資料。 */
async function top100(d: any) {
  const retrieved = new Date().toISOString();
  const hrP = fetch('https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const rk = (await d.all(T + DS.top100 + '&select=metadata', 200)).map((r: any) => r.metadata).sort((a: any, b: any) => a.rank - b.rank);
  if (!rk.length) return { status: 'NO_RANKING', message: '後端沒有 ' + DS.top100 + '（排名資料集）' };
  const codes: string[] = rk.map((x: any) => x.code);
  const now = new Date(Date.now() + 8 * 3600e3); const yms: string[] = [];
  for (let k = 2; k >= 0; k--) yms.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1)).toISOString().slice(0, 7));
  const dailyP = d.rpcPost('th_ds_codes', { p_ds: DS.daily, p_codes: codes, p_yms: yms }, 'select=metadata');
  const batches = [codes.slice(0, 50), codes.slice(50)];
  const mis = await Promise.all(batches.map(async (b) => {
    const url = 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=' + b.map((c) => 'tse_' + c + '.tw').join('|') + '&json=1&delay=0'; let http = 0; let arr: any[] = [];
    for (let t = 0; t < 3 && !arr.length; t++) { if (t) await new Promise((res) => setTimeout(res, 500 * t));
      try { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 AIVAULT-Tianheng', Referer: 'https://mis.twse.com.tw/stock/index.jsp' } }); http = r.status; arr = (JSON.parse(await r.text()).msgArray) || []; } catch { /* 來源失敗：重試，最後該批標示無報價 */ } }
    return { url, http, arr };
  }));
  const holidays = await hrP; const ms = marketStatus(Date.now(), holidays || []);
  const num = (v: any) => { const x = Number(String(v ?? '').split('_')[0]); return Number.isFinite(x) && x > 0 ? x : null; };
  const byCode = new Map<string, any>(); for (const b of mis) for (const m of b.arr) byCode.set(m.c, m);
  const daily = await dailyP; const closes = new Map<string, any[]>();
  for (const r of daily) { const a = closes.get(r.metadata.code) || []; for (const x of (r.metadata.days || [])) if (x.date && x.close) a.push([x.date, x.close]); closes.set(r.metadata.code, a); }
  const items = rk.map((x: any) => { const m = byCode.get(x.code); const cl = (closes.get(x.code) || []).sort((a, b) => String(a[0]).localeCompare(String(b[0]))).slice(-30);
    return { rank: x.rank, code: x.code, name: x.abbr, market_cap_twd: x.market_cap_twd, quote: m ? { name: m.n, last: num(m.z), prev_close: num(m.y), open: num(m.o), high: num(m.h), low: num(m.l), volume_lots: num(m.v), date: m.d, time: m.t, limit_up: num(m.u), limit_down: num(m.w) } : null, closes: cl }; });
  const ok = items.filter((i: any) => i.quote).length;
  return { status: ok ? 'OK' : 'NO_QUOTE', retrieved_at: retrieved, market_status: ms, holiday_source: holidays ? 'https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule' : 'FAILED',
    ranking: { dataset: DS.top100, as_of: rk[0].close_date, formula: rk[0].formula, shares_source: rk[0].shares_source, price_source: rk[0].price_source, retrieved_at: rk[0].retrieved_at },
    quotes: { label: '近即時（官方公開資料，約延遲數秒）', source: 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp', calls: mis.map((b) => ({ http: b.http, n: b.arr.length })), ok, missing: items.filter((i: any) => !i.quote).map((i: any) => i.code) },
    sparkline: { source: '後端 ' + DS.daily + '（TWSE 官方日成交）最近 30 個交易日收盤；盤中點由瀏覽器於開啟頁面後累積', months: yms },
    items };
}
async function analyze(d: any, code: string, from?: string, to?: string) {
  const enc = encodeURIComponent; const notVerified: string[] = [];
  const dirRow = (await d.all(T + DS.dir + '&metadata->>code=eq.' + enc(code) + '&select=metadata,source_url,source_hash&limit=1', 1))[0];
  if (!dirRow) return { status: 'NOT_FOUND', 代號: code, 訊息: '查無此代號（後端公司目錄 ' + DS.dir + ' 沒有此代號：上市／上櫃／興櫃皆無）', 標示: DISCLAIMER };
  const co = dirRow.metadata;
  const type = co.type || '未分類'; const finCode = /^\d{4}[A-Z]$/.test(code) && type === '特別股' ? code.slice(0, 4) : code;
  const fin = await d.all(T + DS.fin + '&metadata->>code=eq.' + enc(finCode) + '&select=fiscal_year,source_url,metadata&order=period_end', 200);
  const toRow = (x: any) => { const m = x.metadata, a = m.accounts || {}; const [zip, file] = String(m.source_file || '').split('!'); return { code: m.code, name: m.name, market: m.market, industry: m.industry, report: m.report, y: x.fiscal_year, q: m.quarter, tax_q: a.tax_q, pbt_q: a.pbt_q, net_q: a.net_q, rev_q: a.rev_q, tax_ytd: a.tax_ytd, pbt_ytd: a.pbt_ytd, net_ytd: a.net_ytd, rev_ytd: a.rev_ytd, taxpaid_ytd: a.taxpaid_ytd, zip, file, el: { tax_ytd: (m.elements || {}).tax_ytd, taxpaid_ytd: (m.elements || {}).tax_paid_ytd } }; };
  const own = fin.map(toRow); const industry = own[0]?.industry || null;
  let flags: any[] = [], indCmp: any[] = [], peers = 0;
  if (industry) { const ind = (await d.all(T + DS.fin + '&metadata->>industry=eq.' + enc(industry) + '&select=fiscal_year,metadata', 30000)).map(toRow); peers = new Set(ind.map((r: any) => r.code)).size; flags = detectCompany(ind).filter((f: any) => f.code === finCode); indCmp = industryCompare(ind, finCode); }
  
  const top = await d.all(T + DS.top + '&metadata->>code=eq.' + enc(code) + '&select=metadata', 100);
  const interp = new Map<string, any>(top.map((t: any) => [t.metadata.id, t.metadata.interpretation]));
  const sev: Record<string, number> = { high: 0, medium: 0, low: 0 }; flags.forEach((f) => sev[f.severity]++);
  const flagOut = flags.map((f) => ({ 期間: f.roc + '年Q' + f.q, 規則: f.rule, 規則說明: f.rule_text, 科目: f.account, 金額千元: f.amount, 基準千元: f.baseline, 差額千元: f.difference, 嚴重度: f.severity, 申報期限: filingDeadline(f.y, f.q), 解讀: interp.get(f.id)?.verdict || '仍待查（未擷取附註）', 出處: f.source.url, 檔案: f.source.zip + '!' + f.source.file }));
  let dq = T + DS.daily + '&metadata->>code=eq.' + enc(code) + '&select=source_url,source_hash,metadata&order=period_start';
  const dailyRows = await d.all(dq, 400);
  const fill = await fillDaily(d, { ...co, code }, new Set(dailyRows.map((r: any) => r.metadata.ym)));
  for (const r of fill.rows) if (!dailyRows.some((x: any) => x.metadata.ym === r.ym)) dailyRows.push({ source_url: r.url, metadata: { ym: r.ym, days: r.days } });
  dailyRows.sort((a: any, b: any) => String(a.metadata.ym).localeCompare(String(b.metadata.ym)));
  let days = dailyRows.flatMap((r: any) => (r.metadata.days || []).map((x: any) => ({ ...x, source: r.source_url })));
  if (from) days = days.filter((x: any) => x.date >= from); if (to) days = days.filter((x: any) => x.date <= to);
  const price = analyzePrice(days);
  const evRows = await d.all(T + DS.ev + '&metadata->>code=eq.' + enc(code) + '&select=metadata,source_url&order=period_start', 5000);
  let events = evRows.map((r: any) => ({ type: r.metadata.type, date: r.metadata.date, title: r.metadata.title, url: r.metadata.url || r.source_url }));
  if (from) events = events.filter((e: any) => e.date >= from); if (to) events = events.filter((e: any) => e.date <= to);
  const flagEvents = flags.map((f) => ({ type: '財稅旗標', date: filingDeadline(f.y, f.q), title: f.roc + '年Q' + f.q + ' ' + f.rule + ' ' + f.account + ' ' + Math.round(f.amount) + ' 千元（以法定申報期限為標記日）', url: f.source.url, amount: f.amount }));
  const hits = await d.all(T + DS.hits + '&metadata->>code=eq.' + enc(code) + '&select=metadata,source_url', 500);
  if (!hits.length) notVerified.push('政府採購決標／補助／審計部報告比對：後端 ' + DS.hits + ' 目前 0 筆此公司資料（尚未建立完整比對，不代表沒有往來）');
  if (price.status !== 'OK') notVerified.push('後端沒有此股票日成交資料（' + DS.daily + '），走勢判斷未執行');
  notVerified.push('財稅旗標標記日採法定申報期限，實際公告日未逐筆核對');
  const avail: any[] = []; const queued: any[] = [];
  avail.push({ 項目: '價量走勢與異常', 狀態: price.status === 'OK' ? '可用' : '缺少', 說明: price.status === 'OK' ? price.n + ' 個交易日（後端 ' + DS.daily + '）' : '官方來源皆無資料', 補缺嘗試: fill.attempts, 本次寫回後端月數: fill.persisted });
  if (price.status !== 'OK') queued.push(await enqueue(d, code, 'daily', '日成交資料缺', fill.attempts));
  const isEquity = ['股票', '創新板', '特別股', '臺灣存託憑證(TDR)', '興櫃股票'].includes(type);
  if (isEquity) { const ok = own.length > 0; avail.push({ 項目: '財稅 7 規則（MOPS XBRL）', 狀態: ok ? '可用' : '缺少', 說明: ok ? own.length + ' 季' + (finCode !== code ? '（特別股以母公司 ' + finCode + ' 財報分析）' : '') : '後端 ' + DS.fin + ' 無此公司（可能新上市、興櫃、TDR 或 114Q3 缺檔）；已排入重試佇列，路徑：MOPS t164sb03/04 單一公司財報、單一公司 XBRL、mopsov↔mops 鏡像' });
    if (!ok) queued.push(await enqueue(d, finCode, 'financials', 'XBRL 財報列缺', [{ url: 'https://mopsov.twse.com.tw/mops/web/t164sb03', status: 0, result: '尚未於函式內嘗試（需 POST 表單；由排程腳本處理）' }])); }
  else { const etf = await d.all('tax_audit_datasets?metadata->>dataset_id=like.' + enc('ETF-' + code + '-*') + '&select=metadata->>dataset_id&limit=50', 50);
    avail.push({ 項目: '成分股稅務旗標加權／配息／折溢價', 狀態: etf.length ? '可用（重用 ETF-' + code + '-* 資料集 ' + etf.length + ' 列）' : '缺少', 說明: etf.length ? '' : type + '非公司，無公司財報；成分股與配息需投信網站或 TWSE ETF 專區；已排入重試佇列' });
    if (!etf.length) queued.push(await enqueue(d, code, 'etf_profile', 'ETF/ETN/受益證券成分股與配息缺', [{ url: 'https://www.twse.com.tw/zh/ETFortune/index', status: 0, result: '尚未於函式內嘗試' }])); }
  avail.push({ 項目: '重大訊息／注意／處置', 狀態: events.length ? '可用' : '本期 0 筆或尚未擷取', 說明: events.length + ' 筆（後端 ' + DS.ev + '）' });
  avail.push({ 項目: '個別公司納稅申報', 狀態: '依法不公開', 說明: '稅捐稽徵法第33條保密；以財報「所得稅費用」與現金流量表「支付之所得稅」作為公開替代指標（proxy）' });
  return { status: 'OK', 種類: type, 本代號可用分析項目與缺少項目: avail, 補缺佇列: queued, 標示: DISCLAIMER, 公司: { 代號: code, 簡稱: co.abbr, 名稱: co.name, 市場: co.market, 產業: industry, 目錄來源: co.source_url, 目錄SHA256: dirRow.source_hash },
    財稅: { 季數: own.length, 同業公司數: peers, 旗標數: flags.length, 嚴重度: sev, 旗標: flagOut, 有效稅率對同業: indCmp, 規則: RULES, 結論標示: '天衡依公開財報規則判斷，非審計部官方結論；個別納稅申報依稅捐稽徵法第33條保密' },
    價量: { ...price, days: days.map((x: any) => [x.date, x.open, x.high, x.low, x.close, x.shares]), 門檻: TH, 規則: RULE_TEXT },
    事件: [...events, ...flagEvents].sort((a, b) => String(a.date).localeCompare(String(b.date))),
    重疊: price.status === 'OK' ? overlaps(price.anomalies, [...events, ...flagEvents]) : [],
    審計連結: { 筆數: hits.length, 項目: hits.map((h: any) => ({ ...h.metadata, 來源: h.source_url })) },
    走勢判斷: { 結果: price.trend || '資料不足', 推理步驟: price.steps, 門檻: RULE_TEXT.TREND },
    證據清單: [{ 項目: '公司目錄', 來源: co.source_url }, { 項目: 'MOPS XBRL 財報', 筆數: own.length, 資料集: DS.fin }, { 項目: '個股日成交', 月數: dailyRows.length, 資料集: DS.daily, 範例來源: dailyRows[0]?.source_url || null }, { 項目: '重大訊息／注意／處置', 筆數: events.length, 資料集: DS.ev }],
    NOT_VERIFIED: notVerified };
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return J({ error: '需要登入' }, 401);
  const d = db(auth);
  const member = await d.rpc('is_tax_audit_member');
  if (member !== true) return J({ error: '不是天衡審計成員（tax_audit_memberships），無權讀取', status: 'FORBIDDEN' }, 403);
  let body: any = {}; try { body = await req.json(); } catch { /* */ }
  const action = body.action || 'analyze'; const code = String(body.code || '').trim().toUpperCase();
  try {
    if (action === 'search') return J(await search(d, String(body.q || '')));
    if (action === 'top100') return J(await top100(d));
    if (!/^[0-9A-Z]{4,6}$/.test(code)) return J({ status: 'NOT_FOUND', 訊息: '查無此代號（格式不符）' }, 200);
    if (action === 'quote') return J(await quote(d, code));
    return J(await analyze(d, code, body.from, body.to));
  } catch (e) { return J({ status: 'ERROR', error: String((e as Error).message || e) }, 500); }
});
