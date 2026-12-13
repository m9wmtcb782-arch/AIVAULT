/** 天衡：即時股市走勢圖下方的「市值前 100 名上市公司」即時價位。排名、報價、走勢全由後端 Edge Function tianheng-stock-reasoning 的 top100 模式一次回傳；
 *  不寫死任何數字、不補假資料。報價＝證交所 MIS 近即時（盤中每 30 秒批次更新；非交易時段只顯示最後收盤並標示時間）。 */
import { loadSupabaseConfig } from '../src/db-client.mjs?v=top100-1';
import { freshUserToken } from '../src/tax-monthly-client.mjs?v=top100-1';
const FN = 'tianheng-stock-reasoning';
export const POLL_MS = 30000;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v, d = 2) => (v === null || v === undefined || v === '' ? '－' : Number(v).toLocaleString('zh-TW', { maximumFractionDigits: d }));
const S = { cfg: null, res: null, timer: null, at: null, busy: false };
async function call(body) {
  try {
    S.cfg = S.cfg || await loadSupabaseConfig(fetch);
    let token = await freshUserToken(); if (!token) return { status: 'BLOCKED', error: '尚未登入 AIVAULT：請先登入（且帳號需為天衡審計成員），才能讀取前 100 名即時報價。' };
    const go = (t) => fetch(S.cfg.url + '/functions/v1/' + FN, { method: 'POST', headers: { apikey: S.cfg.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let r = await go(token);
    if (r.status === 401) { const t2 = await freshUserToken({ force: true }); if (t2) r = await go(t2); }
    let j = null; try { j = await r.json(); } catch { j = { error: 'HTTP ' + r.status }; }
    if (r.status === 401) return { status: 'BLOCKED', error: '登入已過期（HTTP 401）：請回 AIVAULT 首頁重新登入後再開天衡', http: 401 };
    if (!r.ok) return { status: 'BLOCKED', error: (j && (j.error || j.message)) || 'HTTP ' + r.status, http: r.status };
    return j;
  } catch (e) { return { status: 'ERROR', error: '連線失敗：' + String((e && e.message) || e) }; }
}
export function taipeiTime(d = new Date()) { return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }); }
export function fmtCap(v) { if (!v) return '－'; return v >= 1e12 ? (v / 1e12).toFixed(2) + ' 兆' : Math.round(v / 1e8).toLocaleString('zh-TW') + ' 億'; }
/** 把一筆 API item 轉成顯示用數值：last 優先用 MIS 成交價，無成交則退回昨收並標示。 */
export function view(it) {
  const q = it.quote; if (!q) return { ok: false };
  const live = q.last !== null && q.last !== undefined; const last = live ? q.last : q.prev_close;
  const ch = last !== null && last !== undefined && q.prev_close ? last - q.prev_close : null; const pct = ch !== null ? ch / q.prev_close * 100 : null;
  return { ok: true, live, last, ch, pct, date: q.date, time: q.time };
}
export function sparkSvg(closes, lastPrice, lastDate, prev) {
  const pts = (closes || []).map((c) => ({ d: c[0], v: c[1] }));
  const iso = lastDate && /^\d{8}$/.test(lastDate) ? lastDate.slice(0, 4) + '-' + lastDate.slice(4, 6) + '-' + lastDate.slice(6) : null;
  let tail = false; if (lastPrice != null && iso && (!pts.length || iso > pts[pts.length - 1].d)) { pts.push({ d: iso, v: lastPrice }); tail = true; }
  if (pts.length < 2) return '<div style="height:34px;font-size:10px;color:#94a3b8">走勢資料不足</div>';
  const W = 100, H = 34, v = pts.map((p) => p.v); const mn = Math.min(...v), mx = Math.max(...v);
  const X = (i) => 1 + (i / (pts.length - 1)) * (W - 2), Y = (a) => 2 + (1 - (a - mn) / (mx - mn || 1)) * (H - 4);
  const up = prev ? v[v.length - 1] >= prev : v[v.length - 1] >= v[0]; const col = up ? '#f87171' : '#4ade80';
  const d = v.map((a, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(a).toFixed(1)).join(' ');
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="34" preserveAspectRatio="none" role="img" aria-label="近 ' + pts.length + ' 日走勢" style="display:block"><path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="1.4" vector-effect="non-scaling-stroke"/>' + (tail ? '<circle cx="' + X(pts.length - 1).toFixed(1) + '" cy="' + Y(v[v.length - 1]).toFixed(1) + '" r="1.8" fill="' + col + '"/>' : '') + '</svg>';
}
export function cardHtml(it) {
  const w = view(it); const head = '<div style="display:flex;justify-content:space-between;gap:2px;font-size:10px;color:#94a3b8"><span>#' + it.rank + '</span><span>' + esc(it.code) + '</span></div><div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(it.name) + '</div>';
  if (!w.ok) return '<div class="th100-card" data-code="' + esc(it.code) + '" style="' + CARD + '">' + head + '<div style="font-size:11px;color:#fbbf24">本次無報價（NOT VERIFIED，不補假資料）</div></div>';
  const cc = w.ch === null ? '#dfe8f2' : w.ch > 0 ? '#f87171' : w.ch < 0 ? '#4ade80' : '#dfe8f2'; const ar = w.ch === null ? '' : w.ch > 0 ? '▲' : w.ch < 0 ? '▼' : '－';
  return '<div class="th100-card" data-code="' + esc(it.code) + '" style="' + CARD + '">' + head +
    '<div class="th100-px" style="font-size:18px;font-weight:700;color:' + cc + '">' + num(w.last) + '</div>' +
    '<div style="font-size:11px;color:' + cc + '">' + ar + ' ' + (w.ch === null ? '－' : (w.ch > 0 ? '+' : '') + num(w.ch)) + '（' + (w.pct === null ? '－' : (w.pct > 0 ? '+' : '') + w.pct.toFixed(2) + '%') + '）</div>' +
    sparkSvg(it.closes, w.last, w.date, it.quote.prev_close) + '<div style="font-size:9px;color:#94a3b8">' + (w.live ? '' : '無成交，顯示昨收｜') + esc(String(w.date || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$2/$3')) + ' ' + esc(w.time || '') + '｜市值 ' + fmtCap(it.market_cap_twd) + '</div></div>';
}
const CARD = 'background:#071422;border:1px solid #1e3a5a;border-radius:6px;padding:5px 6px;min-width:0;box-sizing:border-box;overflow:hidden';
function render(root) {
  const el = root.querySelector('#th100-body'); if (!el) return; const q = S.res;
  if (!q) { el.innerHTML = '<p style="font-size:.85em">讀取中…</p>'; return; }
  if (q.status !== 'OK') { el.innerHTML = '<p id="th100-msg" data-status="' + esc(q.status) + '" style="color:#fbbf24">前 100 名報價無法顯示：' + esc(q.error || q.message || q.status) + '</p>'; return; }
  const ms = q.market_status || {}; const open = ms.status === '開盤中';
  const badge = { 開盤中: '#16a34a', 盤前: '#2563eb', 已收盤: '#475569', 休市: '#9ca3af' }[ms.status] || '#9ca3af';
  const n = q.items.length, miss = q.quotes.missing.length;
  const note = open ? '開盤中，每 30 秒批次更新（伺服器端 ' + q.quotes.calls.length + ' 次 MIS 呼叫）。' : esc(ms.status || '非交易時段') + '：顯示最後收盤／最後成交價與其時間，不輪詢。';
  el.innerHTML = '<div><span id="th100-badge" style="background:' + badge + ';color:#fff;border-radius:10px;padding:1px 8px;font-size:.85em">' + esc(ms.status || '未知') + '</span> <small>' + esc(ms.reason || '') + '</small> <small>' + note + '</small></div>' +
    '<div id="th100-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:6px;margin:6px 0">' + q.items.map(cardHtml).join('') + '</div>' +
    '<div style="font-size:.75em;color:#94a3b8;line-height:1.5">共 ' + n + ' 檔，' + (miss ? '無報價 ' + miss + ' 檔（NOT VERIFIED）' : '全部有報價') + '｜更新 ' + esc(S.at || '') + '（台北）<br>' +
    '排名：上市公司市值＝已發行普通股數×' + esc(q.ranking.as_of) + ' 收盤價（<a href="' + esc(q.ranking.shares_source) + '" target="_blank" rel="noopener" style="color:#7ee7ff">TWSE OpenAPI</a>；後端資料集 ' + esc(q.ranking.dataset) + '），排名不隨盤中價變動。<br>' +
    '報價：<a href="https://mis.twse.com.tw/" target="_blank" rel="noopener" style="color:#7ee7ff">證交所 MIS</a> 近即時（約延遲數秒）。小圖＝' + esc(q.sparkline.source.replace('；盤中點由瀏覽器於開啟頁面後累積', '')) + '，最後一點為最新成交價（不是盤中分時線）。非投資建議。</div>';
}
async function poll(root) {
  clearTimeout(S.timer); if (S.busy) return; S.busy = true;
  try { S.res = await call({ action: 'top100' }); S.at = taipeiTime(); render(root); } finally { S.busy = false; }
  const open = S.res && S.res.market_status && S.res.market_status.status === '開盤中';
  if (open && !(typeof document !== 'undefined' && document.hidden)) S.timer = setTimeout(() => poll(root), POLL_MS);
}
function mountPanel() {
  if (document.getElementById('th100-panel')) return; const anchor = document.getElementById('thlc-panel') || document.getElementById('siafic-qa'); if (!anchor) return;
  const root = document.createElement('div'); root.id = 'th100-panel'; root.className = 'siafic-panel'; root.style.gridColumn = '1 / -1'; root.style.maxWidth = '100%'; root.style.boxSizing = 'border-box'; root.style.overflow = 'hidden';
  anchor.insertAdjacentElement('afterend', root);
  root.innerHTML = '<h2>🏆 上市市值前 100 名・即時價位 <small style="color:#94a3b8;font-weight:400">非投資建議</small></h2><div id="th100-body"></div>';
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.res && S.res.market_status && S.res.market_status.status === '開盤中') poll(root); });
  render(root); poll(root);
}
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountPanel); else mountPanel(); }
