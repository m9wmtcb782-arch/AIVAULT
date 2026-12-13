/** 天衡：快速動作下方的即時股市走勢圖。重用後端 Edge Function tianheng-stock-reasoning 的 quote／search（登入身分），不寫死任何數字、不補假資料。 */
import { loadSupabaseConfig } from '../src/db-client.mjs';
import { freshUserToken } from '../src/tax-monthly-client.mjs?v=20261213-stockfix1';
const FN = 'tianheng-stock-reasoning';
const POLL_MS = 5000;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v) => (v === null || v === undefined || v === '' ? '－' : Number(v).toLocaleString('zh-TW', { maximumFractionDigits: 2 }));
const S = { cfg: null, code: 't00', name: '加權指數', res: null, pts: [], timer: null, at: null };
async function call(body) {
  let token = await freshUserToken(); if (!token) return { status: 'BLOCKED', error: '尚未登入 AIVAULT：請先登入（且帳號需為天衡審計成員），才能讀取即時報價。' };
  try {
    S.cfg = S.cfg || await loadSupabaseConfig();
    const r = await fetch(S.cfg.url + '/functions/v1/' + FN, { method: 'POST', headers: { apikey: S.cfg.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let rr = r; if (r.status === 401) { const t2 = await freshUserToken({ force: true }); if (t2) { token = t2; rr = await fetch(S.cfg.url + '/functions/v1/' + FN, { method: 'POST', headers: { apikey: S.cfg.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } } let j = null; try { j = await rr.json(); } catch { j = { error: 'HTTP ' + rr.status }; }
    if (rr.status === 401) return { status: 'BLOCKED', error: '登入已過期（HTTP 401）：請回 AIVAULT 首頁重新登入後再開天衡', http: 401 }; if (!rr.ok) return { status: 'BLOCKED', error: (j && j.error) || 'HTTP ' + rr.status, http: rr.status };
    return j;
  } catch (e) { return { status: 'ERROR', error: '連線失敗：' + String((e && e.message) || e) }; }
}
/** 從報價回應取出要畫的標的：t00＝回應中的加權指數（函數以任一上市股查詢時一併回傳 t00）。 */
export function pickTarget(q, code) {
  if (!q) return null;
  if (code === 't00') return q.index ? { ...q.index, name: q.index.name || '加權指數' } : null;
  return q.stock || null;
}
export function taipeiTime(d = new Date()) { return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }); }
export function liveSvg(pts, prev, W = 360, H = 150) {
  if (!pts.length) return '';
  const v = pts.map((p) => p.last); const all = prev ? v.concat([prev]) : v;
  let mn = Math.min(...all), mx = Math.max(...all); if (mx === mn) { mx += 1; mn -= 1; }
  const L = 44, x = (i) => L + (pts.length < 2 ? 0.5 : i / (pts.length - 1)) * (W - L - 6), y = (a) => 8 + (1 - (a - mn) / (mx - mn)) * (H - 26);
  const col = prev && v[v.length - 1] < prev ? '#16a34a' : '#dc2626';
  const d = v.map((a, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(a).toFixed(1)).join(' ');
  const base = prev ? '<line x1="' + L + '" x2="' + (W - 6) + '" y1="' + y(prev).toFixed(1) + '" y2="' + y(prev).toFixed(1) + '" stroke="#94a3b8" stroke-dasharray="3 3"/><text x="2" y="' + (y(prev) + 3).toFixed(1) + '" font-size="9" fill="#cbd5e1">昨' + num(prev) + '</text>' : '';
  const dots = pts.length < 2 ? '<circle cx="' + x(0).toFixed(1) + '" cy="' + y(v[0]).toFixed(1) + '" r="3" fill="' + col + '"/>' : '';
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="即時股市走勢圖" style="max-width:100%;background:#071422;border-radius:6px">' +
    '<text x="2" y="14" font-size="9" fill="#94a3b8">' + num(mx) + '</text><text x="2" y="' + (H - 18) + '" font-size="9" fill="#94a3b8">' + num(mn) + '</text>' + base +
    (pts.length > 1 ? '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="1.6"/>' : '') + dots +
    '<text x="' + L + '" y="' + (H - 3) + '" font-size="9" fill="#94a3b8">' + esc(pts[0].time || '') + '</text><text x="' + (W - 6) + '" y="' + (H - 3) + '" font-size="9" fill="#94a3b8" text-anchor="end">' + esc(pts[pts.length - 1].time || '') + '</text></svg>';
}
function render(root) {
  const el = root.querySelector('#thlc-body'); if (!el) return; const q = S.res;
  if (!q) { el.innerHTML = '<p style="font-size:.85em">讀取中…</p>'; return; }
  if (q.status === 'BLOCKED' || q.status === 'ERROR' || q.status === 'SOURCE_ERROR') { el.innerHTML = '<p id="thlc-msg" data-status="' + esc(q.status) + '" style="color:#fbbf24">即時走勢圖無法顯示：' + esc(q.error || q.message) + '</p>'; return; }
  if (q.status === 'NOT_FOUND') { el.innerHTML = '<p id="thlc-msg" data-status="NOT_FOUND">查無此代號：' + esc(S.code) + '</p>'; return; }
  const ms = q.market_status || {}; const t = pickTarget(q, S.code);
  const badge = { 開盤中: '#16a34a', 盤前: '#2563eb', 已收盤: '#475569', 休市: '#9ca3af' }[ms.status] || '#9ca3af';
  const head = '<div><span id="thlc-badge" style="background:' + badge + ';color:#fff;border-radius:10px;padding:1px 8px;font-size:.85em">' + esc(ms.status || '未知') + '</span> <small>' + esc(ms.reason || '') + '</small></div>';
  if (!t) { el.innerHTML = head + '<p id="thlc-msg">後端沒有 ' + esc(S.name || S.code) + ' 的報價資料（不補假資料）。</p>'; return; }
  const last = t.last ?? t.prev_close; const live = t.last !== null && t.last !== undefined;
  const ch = (last !== null && last !== undefined && t.prev_close) ? last - t.prev_close : null;
  const pct = ch !== null ? ch / t.prev_close * 100 : null;
  const cc = ch === null ? '#dfe8f2' : ch > 0 ? '#f87171' : ch < 0 ? '#4ade80' : '#dfe8f2';
  const arrow = ch === null ? '' : ch > 0 ? '▲' : ch < 0 ? '▼' : '－';
  const note = ms.status === '開盤中' ? (S.pts.length < 2 ? '開盤中，每 5 秒更新一點（目前 ' + S.pts.length + ' 點）。' : '開盤中，每 5 秒更新。')
    : (ms.status === '休市' || ms.status === '已收盤' || ms.status === '盤前' ? esc(ms.status) + '：顯示最新收盤／最後快照，不輪詢。' : '');
  el.innerHTML = head +
    '<div style="margin:.3em 0"><b>' + esc(t.name || S.name) + '（' + esc(S.code) + '）</b> <span id="thlc-last" style="font-size:1.4em;font-weight:700;color:' + cc + '">' + num(last) + '</span> <span style="color:' + cc + '">' + arrow + ' ' + (ch === null ? '－' : (ch > 0 ? '+' : '') + ch.toFixed(2)) + '（' + (pct === null ? '－' : (pct > 0 ? '+' : '') + pct.toFixed(2) + '%') + '）</span>' + (live ? '' : '<small>（最後收盤／參考價）</small>') +
    '<br><small>開 ' + num(t.open) + '　高 ' + num(t.high) + '　低 ' + num(t.low) + '　昨收 ' + num(t.prev_close) + '</small></div>' +
    (liveSvg(S.pts, t.prev_close) || '<p style="font-size:.85em">' + (ms.status === '開盤中' ? '等待第一個盤中報價點…' : '本次開啟後沒有盤中點：' + note + ' 上方數字為最新快照。') + '</p>') +
    '<div style="font-size:.8em">' + (S.pts.length ? note + '　' : '') + '報價時間 ' + esc(t.time || '－') + '｜更新 ' + esc(S.at || '') + '（台北）</div>' +
    '<small style="font-size:.75em">來源：<a href="https://mis.twse.com.tw/" target="_blank" rel="noopener" style="color:#7ee7ff">證交所 MIS</a>近即時（約延遲數秒）｜非投資建議</small>';
}
async function poll(root) {
  clearTimeout(S.timer); const code = S.code;
  // 加權指數 t00 不在公司目錄，改以 2330 查詢並取回應中的 index。
  const q = await call({ action: 'quote', code: code === 't00' ? '2330' : code });
  if (code !== S.code) return;
  S.res = q; S.at = taipeiTime();
  const t = pickTarget(q, code); const open = q.market_status && q.market_status.status === '開盤中';
  if (t && t.last && open) { const lp = S.pts[S.pts.length - 1]; if (!lp || lp.time !== t.time) S.pts.push({ time: t.time, last: t.last }); }
  render(root);
  if (open && !(typeof document !== 'undefined' && document.hidden)) S.timer = setTimeout(() => poll(root), POLL_MS);
}
function mountPanel() {
  const qa = document.getElementById('siafic-qa'); if (!qa || document.getElementById('thlc-panel')) return;
  const root = document.createElement('div'); root.id = 'thlc-panel'; root.className = 'siafic-panel'; root.style.gridColumn = '1 / -1'; root.style.maxWidth = '100%'; root.style.boxSizing = 'border-box'; root.style.overflow = 'hidden';
  qa.insertAdjacentElement('afterend', root);
  root.innerHTML = '<h2>📈 即時股市走勢圖 <small style="color:#94a3b8;font-weight:400">非投資建議</small></h2>' +
    '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px"><button type="button" id="thlc-taiex" style="font-size:14px;padding:4px 8px">加權指數</button><input id="thlc-q" list="thlc-dl" placeholder="代號或名稱，例：2603" autocomplete="off" style="flex:1;min-width:8em;font-size:16px;padding:4px"><datalist id="thlc-dl"></datalist><button type="button" id="thlc-go" style="font-size:14px;padding:4px 8px">切換</button></div><div id="thlc-body"></div>';
  const inp = root.querySelector('#thlc-q'); let deb = null;
  const sw = (code, name) => { S.code = code; S.name = name || code; S.pts = []; S.res = null; render(root); poll(root); };
  inp.addEventListener('input', () => { clearTimeout(deb); const v = inp.value.trim().split(/\s/)[0]; if (!v) return; deb = setTimeout(async () => { const s = await call({ action: 'search', q: v }); root.querySelector('#thlc-dl').innerHTML = (s.results || []).map((x) => '<option value="' + esc(x.代號 + ' ' + x.簡稱) + '">').join(''); }, 350); });
  const go = async () => { const v = inp.value.trim(); if (!v) return; if (/^(t00|加權指數|大盤)$/i.test(v)) return sw('t00', '加權指數');
    let code = (v.match(/^[0-9A-Z]{4,6}/i) || [''])[0].toUpperCase(); let name = code;
    if (!code) { const s = await call({ action: 'search', q: v }); if (s.results && s.results.length) { code = s.results[0].代號; name = s.results[0].簡稱; } else { S.res = s.status === 'BLOCKED' || s.status === 'ERROR' ? s : { status: 'NOT_FOUND' }; S.code = v; render(root); return; } }
    sw(code, name); };
  root.querySelector('#thlc-go').onclick = go; inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  root.querySelector('#thlc-taiex').onclick = () => { inp.value = ''; sw('t00', '加權指數'); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.res && S.res.market_status && S.res.market_status.status === '開盤中') poll(root); });
  render(root); poll(root);
}
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountPanel); else mountPanel(); }
