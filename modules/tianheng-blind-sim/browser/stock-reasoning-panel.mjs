/** 天衡：股市推理查詢（呼叫後端 Edge Function tianheng-stock-reasoning，使用登入身分；不寫死任何數字）。 */
import { loadSupabaseConfig } from '../src/db-client.mjs';
import { freshUserToken } from '../src/tax-monthly-client.mjs?v=20261213-stockfix1';
const FN = 'tianheng-stock-reasoning';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f0 = (v) => (v === null || v === undefined ? '－' : Number(v).toLocaleString('zh-TW'));
const S = { cfg: null, code: '', res: null, quote: null, pts: [], timer: null };
async function call(body) {
  let token = await freshUserToken(); if (!token) return { status: 'BLOCKED', error: '尚未登入 AIVAULT' };
  S.cfg = S.cfg || await loadSupabaseConfig();
  const r = await fetch(S.cfg.url + '/functions/v1/' + FN, { method: 'POST', headers: { apikey: S.cfg.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let rr = r; if (r.status === 401) { const t2 = await freshUserToken({ force: true }); if (t2) { token = t2; rr = await fetch(S.cfg.url + '/functions/v1/' + FN, { method: 'POST', headers: { apikey: S.cfg.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } } let j = null; try { j = await rr.json(); } catch { j = { error: 'HTTP ' + rr.status }; }
  if (rr.status === 401) return { status: 'BLOCKED', error: '登入已過期（HTTP 401）：請回 AIVAULT 首頁重新登入後再開天衡', http: 401 }; if (!rr.ok) return { status: 'BLOCKED', error: (j && j.error) || 'HTTP ' + rr.status, http: rr.status };
  return j;
}
const COLORS = { 重大訊息: '#2563eb', 注意股: '#d97706', 處置股: '#dc2626', 財稅旗標: '#7c3aed', 審計連結: '#059669' };
export function chartSvg(days, events, W = 360, H = 220) {
  if (!days || !days.length) return '<p data-empty="1">後端沒有此股票的日成交資料，無法畫圖（不補假資料）。</p>';
  const ph = H * 0.55, vh = H * 0.18, top = 8, vy0 = top + ph + 40; const LANES = Object.keys(COLORS);
  const cl = days.map((d) => d[4]), vol = days.map((d) => d[5] || 0);
  const mn = Math.min(...cl), mx = Math.max(...cl), vmx = Math.max(...vol) || 1, n = days.length;
  const x = (i) => 30 + (i / Math.max(1, n - 1)) * (W - 36), y = (v) => top + ph - ((v - mn) / ((mx - mn) || 1)) * ph;
  const line = cl.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
  const bw = Math.max(1, (W - 36) / n - 0.5);
  const bars = vol.map((v, i) => '<rect x="' + (x(i) - bw / 2).toFixed(1) + '" y="' + (vy0 + vh - (v / vmx) * vh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + ((v / vmx) * vh).toFixed(1) + '" fill="#94a3b8"/>').join('');
  const idx = new Map(days.map((d, i) => [d[0], i]));
  const near = (date) => { if (idx.has(date)) return idx.get(date); let b = -1; for (let i = 0; i < n; i++) if (days[i][0] <= date) b = i; return b; };
  const mk = (events || []).map((e, k) => { if (!e.date || e.date < days[0][0] || e.date > days[n - 1][0]) return ''; const i = near(e.date); if (i < 0) return ''; const cx = x(i), cy = vy0 - 4 - Math.max(0, LANES.indexOf(e.type)) * 7; return '<circle class="thsr-mk" data-k="' + k + '" cx="' + cx.toFixed(1) + '" cy="' + cy + '" r="3.2" fill="' + (COLORS[e.type] || '#111') + '" stroke="#fff" stroke-width="1"><title>' + esc(e.date + ' ' + e.type) + '</title></circle>'; }).join('');
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="股價走勢圖" style="max-width:100%;background:#fff;border:1px solid #e5e7eb;border-radius:8px;touch-action:manipulation">' +
    '<text x="2" y="' + (top + 8) + '" font-size="9" fill="#555">' + mx + '</text><text x="2" y="' + (top + ph) + '" font-size="9" fill="#555">' + mn + '</text>' +
    '<path d="' + line + '" fill="none" stroke="#0f172a" stroke-width="1.3"/>' + bars + mk +
    '<text x="30" y="' + (H - 2) + '" font-size="9" fill="#555">' + days[0][0] + '</text><text x="' + (W - 6) + '" y="' + (H - 2) + '" font-size="9" fill="#555" text-anchor="end">' + days[n - 1][0] + '</text></svg>' +
    '<div style="font-size:.8em">' + Object.entries(COLORS).map(([k, c]) => '<span style="color:' + c + '">●</span>' + k).join('　') + '｜點圓點看事件</div>';
}
function intradaySvg(pts, W = 360, H = 90) {
  if (pts.length < 2) return '<p style="font-size:.85em">' + (pts.length ? '目前 1 個報價點；開盤中每 8 秒累積一點。' : '尚無盤中點（非開盤時間只顯示最後收盤）。') + '</p>';
  const v = pts.map((p) => p.last), mn = Math.min(...v), mx = Math.max(...v);
  const d = v.map((a, i) => (i ? 'L' : 'M') + (4 + i / (v.length - 1) * (W - 8)).toFixed(1) + ' ' + (H - 4 - ((a - mn) / ((mx - mn) || 1)) * (H - 8)).toFixed(1)).join(' ');
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" style="background:#f8fafc;border-radius:6px"><path d="' + d + '" fill="none" stroke="#dc2626" stroke-width="1.4"/></svg>';
}
function renderQuote(root) {
  const el = root.querySelector('#thsr-quote'); if (!el) return; const q = S.quote;
  if (!q) { el.innerHTML = ''; return; }
  if (q.status === 'BLOCKED' || q.status === 'SOURCE_ERROR' || q.status === 'ERROR') { el.innerHTML = '<p id="thsr-qstatus" data-status="' + esc(q.status) + '">即時報價失敗：' + esc(q.error) + '</p>'; return; }
  const ms = q.market_status || {}; const st = q.stock || {}; const ix = q.index || {};
  const badge = { 開盤中: '#16a34a', 盤前: '#2563eb', 已收盤: '#475569', 休市: '#9ca3af' }[ms.status] || '#9ca3af';
  const lastOrPrev = st.last ?? st.prev_close;
  el.innerHTML = '<div><span id="thsr-badge" style="background:' + badge + ';color:#fff;border-radius:10px;padding:1px 8px">' + esc(ms.status || '未知') + '</span> ' + esc(ms.reason || '') + ' <small>' + esc(q.label) + '</small></div>' +
    '<div style="font-size:1.1em;margin:.3em 0"><b>' + esc(st.name) + '（' + esc(st.code) + '）' + f0(lastOrPrev) + '</b>' + (st.last ? '' : '（最後收盤／參考價）') + '｜開 ' + f0(st.open) + ' 高 ' + f0(st.high) + ' 低 ' + f0(st.low) + ' 昨收 ' + f0(st.prev_close) + '｜量 ' + f0(st.volume_lots) + ' 張<br><small>報價時間 ' + esc(st.time) + '</small></div>' +
    '<div>加權指數：<b>' + f0(ix.last ?? ix.prev_close) + '</b>（開 ' + f0(ix.open) + ' 高 ' + f0(ix.high) + ' 低 ' + f0(ix.low) + ' 昨收 ' + f0(ix.prev_close) + '）</div>' + intradaySvg(S.pts) +
    '<small>來源：<a href="https://mis.twse.com.tw/" target="_blank" rel="noopener">證交所 MIS</a>（SHA-256 ' + esc((q.sha256 || '').slice(0, 12)) + '…，後端存檔：' + esc(q.persisted) + '）；休市日：' + esc(q.holiday_source) + '</small>';
}
async function poll(root) {
  clearTimeout(S.timer); if (!S.code) return;
  if (typeof document !== 'undefined' && document.hidden) { S.timer = setTimeout(() => poll(root), 8000); return; }
  const code = S.code; const q = await call({ action: 'quote', code });
  if (code !== S.code) return;
  S.quote = q; if (q.stock && q.stock.last && q.market_status && q.market_status.status === '開盤中') { const lp = S.pts[S.pts.length - 1]; if (!lp || lp.time !== q.stock.time) S.pts.push({ time: q.stock.time, last: q.stock.last }); }
  renderQuote(root);
  if (q.market_status && q.market_status.status === '開盤中') S.timer = setTimeout(() => poll(root), 8000);
}
function renderResult(root) {
  const out = root.querySelector('#thsr-out'); const r = S.res;
  if (!r) { out.innerHTML = ''; return; }
  if (r.status === 'BLOCKED' || r.status === 'ERROR') { out.innerHTML = '<p id="thsr-status" data-status="BLOCKED">BLOCKED：' + esc(r.error) + '</p>'; return; }
  if (r.status === 'NOT_FOUND') { out.innerHTML = '<p id="thsr-status" data-status="NOT_FOUND"><b>查無此代號</b>：' + esc(r.訊息) + '</p>'; return; }
  const c = r.公司, t = r.財稅, p = r.價量;
  const ev = r.事件 || [];
  out.innerHTML = '<p id="thsr-status" data-status="OK" style="color:#b91c1c;font-size:.85em">' + esc(r.標示) + '</p>' +
    '<h4 style="margin:.4em 0">' + esc(c.簡稱) + '（' + esc(c.代號) + '）' + esc(c.名稱) + '｜' + esc(c.市場) + (c.產業 ? '・' + esc(c.產業) : '') + '</h4>' +
    '<div id="thsr-quote"></div>' +
    '<h4>走勢判斷：<span id="thsr-trend">' + esc(r.走勢判斷.結果) + '</span></h4><ul style="font-size:.85em">' + (r.走勢判斷.推理步驟 || []).map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul>' +
    (p.status === 'OK' ? '<p style="font-size:.85em">期間 ' + esc(p.first_date) + '～' + esc(p.last_date) + '（' + p.n + ' 個交易日）報酬 ' + p.period_return_pct + '%｜年化波動 ' + p.annual_volatility_pct + '%｜最大回撤 ' + p.max_drawdown_pct + '%（' + esc(p.max_drawdown_peak) + '→' + esc(p.max_drawdown_trough) + '）｜價量異常 ' + p.anomalies.length + ' 日</p>' : '') +
    '<h4>股市時事圖</h4><div id="thsr-chart">' + chartSvg(p.days, ev) + '</div><div id="thsr-evdetail" style="font-size:.85em;min-height:1.2em"></div>' +
    '<h4>稅務是否正常（天衡依公開財報規則判斷，非審計部官方結論）</h4><p style="font-size:.85em">' + t.季數 + ' 季財報；同業 ' + t.同業公司數 + ' 家；旗標 <b id="thsr-flags">' + t.旗標數 + '</b> 筆（高 ' + t.嚴重度.high + '／中 ' + t.嚴重度.medium + '／低 ' + t.嚴重度.low + '）。' + esc(t.結論標示) + '</p>' +
    '<ol style="font-size:.82em;padding-left:1.2em">' + t.旗標.slice(0, 30).map((f) => '<li>' + esc(f.期間) + '｜' + esc(f.規則) + '｜' + esc(f.科目) + ' ' + f0(Math.round(f.金額千元)) + ' 千元（基準 ' + f0(f.基準千元 === null ? null : Math.round(f.基準千元)) + '）［' + esc(f.嚴重度) + '］解讀：' + esc(f.解讀) + '｜<a href="' + esc(f.出處) + '" target="_blank" rel="noopener">MOPS</a></li>').join('') + '</ol>' +
    '<h4>價量異常與事件重疊（±5 日）</h4><ul style="font-size:.82em">' + (r.重疊.length ? r.重疊.slice(0, 30).map((o) => '<li>' + esc(o.anomaly_date) + ' ' + esc(o.anomaly) + ' ↔ ' + esc(o.event_date) + ' ' + esc(o.event_type) + '：' + esc(o.event_title) + (o.source ? ' <a href="' + esc(o.source) + '" target="_blank" rel="noopener">來源</a>' : '') + '</li>').join('') : '<li>0 筆</li>') + '</ul>' +
    '<h4>審計／政府採購連結</h4><p style="font-size:.85em">' + (r.審計連結.筆數 ? r.審計連結.項目.map((h) => esc(h.title || '') + ' <a href="' + esc(h.來源) + '">來源</a>').join('<br>') : '0 筆（後端尚無比對資料）') + '</p>' +
    '<details><summary>證據清單與 NOT VERIFIED</summary><ul style="font-size:.82em">' + r.證據清單.map((e) => '<li>' + esc(JSON.stringify(e)) + '</li>').join('') + r.NOT_VERIFIED.map((x) => '<li>NOT VERIFIED：' + esc(x) + '</li>').join('') + '</ul></details>';
  out.querySelectorAll('.thsr-mk').forEach((m) => { m.addEventListener('click', () => { const e = ev[Number(m.getAttribute('data-k'))]; out.querySelector('#thsr-evdetail').innerHTML = '<b>' + esc(e.date) + '｜' + esc(e.type) + '</b>：' + esc(e.title) + (e.amount !== undefined ? '（' + f0(Math.round(e.amount)) + ' 千元）' : '') + (e.url ? '｜<a href="' + esc(e.url) + '" target="_blank" rel="noopener">來源</a>' : ''); }); });
  renderQuote(root);
}
function render(root) {
  root.innerHTML = '<h3>股市推理查詢（第 13 引擎：股市判斷分析推理）</h3><p style="font-size:.82em">代號或公司名稱皆可查；資料來自後端存檔之官方公開資料。分析非投資建議、非違法判定。</p>' +
    '<div style="display:flex;gap:6px;flex-wrap:wrap"><input id="thsr-q" list="thsr-dl" placeholder="例：2603 或 長榮" autocomplete="off" style="flex:1;min-width:10em;font-size:16px;padding:6px"><datalist id="thsr-dl"></datalist><button type="button" id="thsr-go" style="font-size:16px;padding:6px 12px">查詢</button></div><div id="thsr-sugg" style="font-size:.85em"></div><div id="thsr-out"></div>';
  const inp = root.querySelector('#thsr-q'); let deb = null;
  inp.addEventListener('input', () => { clearTimeout(deb); const v = inp.value.trim(); if (!v || /^\d{4,6}[A-Z]?$/i.test(v) && v.length >= 4 && false) return; deb = setTimeout(async () => { const s = await call({ action: 'search', q: v.split(/\s/)[0] }); const dl = root.querySelector('#thsr-dl'); const list = (s.results || []); dl.innerHTML = list.map((x) => '<option value="' + esc(x.代號 + ' ' + x.簡稱) + '">' + esc(x.公司名稱 + '・' + x.市場) + '</option>').join(''); root.querySelector('#thsr-sugg').innerHTML = s.status === 'BLOCKED' ? 'BLOCKED：' + esc(s.error) : list.length ? list.slice(0, 6).map((x) => '<a href="#" data-c="' + esc(x.代號) + '">' + esc(x.代號 + ' ' + x.簡稱) + '</a>（' + esc(x.市場) + '）').join('　') : '<span id="thsr-none">' + esc(s.message || '查無此代號') + '</span>'; root.querySelectorAll('#thsr-sugg a').forEach((a) => a.onclick = (e) => { e.preventDefault(); inp.value = a.dataset.c; go(); }); }, 350); });
  const go = async () => { const v = inp.value.trim(); let code = (v.match(/^[0-9A-Z]{4,6}/i) || [''])[0].toUpperCase();
    if (!code && v) { const s = await call({ action: 'search', q: v }); if (s.results && s.results.length) code = s.results[0].代號; else { S.res = { status: 'NOT_FOUND', 訊息: s.message || s.error || '查無此代號' }; renderResult(root); return; } }
    if (!code) return; S.code = code; S.pts = []; S.quote = null; root.querySelector('#thsr-out').innerHTML = '<p>天衡推理中…</p>';
    S.res = await call({ action: 'analyze', code }); renderResult(root); if (S.res.status === 'OK') poll(root); };
  root.querySelector('#thsr-go').onclick = go; inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden && S.code && S.quote && S.quote.market_status && S.quote.market_status.status === '開盤中') poll(root); });
}
export function mount(root = typeof document !== 'undefined' ? document.getElementById('thsr-panel') : null) { if (root) render(root); }
if (typeof document !== 'undefined') mount();
