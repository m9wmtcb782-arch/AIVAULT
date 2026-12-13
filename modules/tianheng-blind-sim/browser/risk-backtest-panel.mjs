import { scoreFromX, LABEL, DATASETS } from '../src/company-risk-score.mjs';
import { loadSupabaseConfig } from '../src/db-client.mjs';
import { freshUserToken } from '../src/tax-monthly-client.mjs?v=20261213-stockfix1';
const BASE = './data/national-audit/risk-backtest/';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pc = (v) => (v === null || v === undefined ? '－' : (v * 100).toFixed(1) + '%');
const S = { cur: null, bt: null, backend: null, q: '' };
async function backendCount() {
  let token = await freshUserToken();
  if (!token) return '未登入（顯示 repo 快照）';
  try {
    const cfg = await loadSupabaseConfig(fetch);
    const url = cfg.url + '/rest/v1/tax_audit_datasets?metadata->>dataset_id=eq.' + DATASETS.scores + '&select=id';
    const request = (jwt) => fetch(url, { method: 'HEAD', headers: { apikey: cfg.key, Authorization: 'Bearer ' + jwt, Prefer: 'count=exact', Range: '0-0' } });
    let r = await request(token);
    if (r.status === 401) {
      token = await freshUserToken({ force: true });
      if (!token) return '後端讀取失敗 HTTP 401（登入已過期，請重新登入）';
      r = await request(token);
    }
    if (!r.ok) return '後端讀取失敗 HTTP ' + r.status;
    const m = String(r.headers.get('content-range') || '').match(new RegExp('/([0-9]+)$'));
    return m ? '後端 ' + m[1] + ' 筆（RLS 審計成員）' : '後端回應未提供筆數';
  } catch (e) { return '後端讀取失敗：' + (e.message || e); }
}
function spark(series, tl) {
  const pts = series.filter((p) => p.close); if (pts.length < 2) return '';
  const W = 340, H = 90, mn = Math.min(...pts.map((p) => p.close)), mx = Math.max(...pts.map((p) => p.close));
  const X = (i) => 4 + (i * (W - 8)) / (pts.length - 1), Y = (v) => H - 6 - ((v - mn) / (mx - mn || 1)) * (H - 20);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.close).toFixed(1)).join(' ');
  const marks = tl.map((t) => { const ym = (Number(t.cutoff.replace('年底', '')) + 1911) + '-12'; const i = pts.findIndex((p) => p.ym === ym); if (i < 0) return ''; const col = t.bucket_v2 === '高' ? '#ff6b6b' : t.bucket_v2 === '中' ? '#ffd166' : '#6bd18f'; return '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(pts[i].close).toFixed(1) + '" r="4" fill="' + col + '"><title>' + esc(t.cutoff + ' 分數 ' + t.v2) + '</title></circle><text x="' + X(i).toFixed(1) + '" y="12" font-size="9" fill="' + col + '" text-anchor="middle">' + t.v2 + '</text>'; }).join('');
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;max-width:360px;height:auto;background:#06101e"><path d="' + line + '" fill="none" stroke="#7fb3ff" stroke-width="1.5"/>' + marks + '</svg>';
}
function metricsTable(bt) {
  const sets = [['train_110_111', '訓練 110–111'], ['validation_112', '驗證 112'], ['test_113', '保留測試 113']];
  const row = (v, k, lab) => { const e = bt[v].by_set[k]; return '<tr><td>' + v + '</td><td>' + lab + '</td><td>' + e.n + '</td><td>' + pc(e.base_rate) + '</td><td>' + (e.auc ?? '－') + '</td><td>' + pc(e.precision_high) + '</td><td>' + pc(e.recall_high) + '</td><td>' + ['高', '中', '低'].map((b) => b + ' ' + pc(e['bucket_' + b].hit_rate) + '（' + e['bucket_' + b].n + '）').join('<br>') + '</td></tr>'; };
  return '<div style="overflow-x:auto"><table id="thrk-metrics" style="font-size:.8em;border-collapse:collapse;min-width:520px" border="1" cellpadding="3"><tr><th>版本</th><th>資料集</th><th>家數×截點</th><th>事件率</th><th>AUC</th><th>高風險精確率</th><th>高風險召回率</th><th>各級命中率（家數）</th></tr>' + ['v1', 'v2'].flatMap((v) => sets.map(([k, l]) => row(v, k, l))).join('') + '</table></div>';
}
function card(r, P, labels) {
  const s = scoreFromX(r.x, P);
  const ok = s.score === r.score && s.bucket === r.bucket;
  return '<li style="margin:.4em 0"><b>' + esc(r.name) + '（' + esc(r.code) + '，' + esc(r.market) + '）｜' + r.score + ' 分［' + r.bucket + '］</b>' + (ok ? '' : ' ⚠ 前端重算不符') + '<br><span style="font-size:.85em">' + esc(r.type) + '｜' + esc(r.price.ym) + ' 月底收盤 ' + r.price.close + '｜年化波動 ' + pc(r.price.vol) + '｜近 12 月最大回落 ' + pc(r.price.dd) + '｜近 12 月處置 ' + r.disposal_12m + ' 次</span><br>' +
    (Object.keys(r.contrib).length ? Object.entries(r.contrib).map(([k, v]) => '・' + esc(labels[k]) + ' +' + v).join('<br>') : '・無風險因子觸發') +
    (r.tax_flag_ids && r.tax_flag_ids.length ? '<br><span style="font-size:.8em">稅務旗標：' + esc(r.tax_flag_ids.join('、')) + '</span>' : '') +
    (r.audit_src ? '<br><span style="font-size:.8em">查核意見出處：MOPS XBRL ' + esc(r.audit_src.zip) + ' → ' + esc(r.audit_src.file) + '</span>' : '') + '</li>';
}
async function render(root) {
  const head = '<h3>風險評估與回測（' + esc(LABEL) + '）</h3>';
  if (!S.cur) { root.innerHTML = head + '<p>讀取中…</p>'; const [a, b] = await Promise.all([fetch(BASE + 'scores-current.json'), fetch(BASE + 'backtest.json')]); if (!a.ok || !b.ok) { root.innerHTML = head + '<p id="thrk-status" data-status="BLOCKED">BLOCKED：快照讀取失敗</p>'; return; } S.cur = await a.json(); S.bt = await b.json(); S.backend = await backendCount(); }
  const P = S.cur.params, L = S.cur.factor_labels, bt = S.bt;
  const q = S.q.trim(); const rows = q ? S.cur.rows.filter((r) => r.code.includes(q) || (r.name || '').includes(q)) : [...S.cur.rows].sort((x, y) => y.score - x.score).slice(0, 20);
  const nH = S.cur.rows.filter((r) => r.bucket === '高').length;
  root.innerHTML = head + '<p id="thrk-status" data-status="CONFIRMED" style="font-size:.85em">模型 ' + esc(P.version) + '｜價格至 ' + esc(S.cur.as_of_month) + ' 月底｜' + S.cur.rows.length + ' 檔，高風險 ' + nH + ' 檔｜' + esc(S.backend) + '</p>' +
    '<input id="thrk-q" placeholder="代號或公司名稱（例 2603、南亞科、0050）" value="' + esc(S.q) + '" style="width:100%;max-width:340px;box-sizing:border-box"><p style="font-size:.8em">' + (q ? '符合 ' + rows.length + ' 檔' : '目前分數最高 20 檔') + '</p><ol id="thrk-list" style="padding-left:1.2em">' + rows.slice(0, 30).map((r) => card(r, P, L)).join('') + '</ol>' +
    '<h4>時點回測（截點：' + esc(bt.cutoffs.join('、')) + '；只用截點前已公告資料，觀察之後 12 個月）</h4>' + metricsTable(bt) +
    '<p style="font-size:.8em">事件＝' + Object.entries(bt.outcome_definition).map(([k, v]) => esc(k) + '：' + esc(v)).join('；') + '</p>' +
    '<p style="font-size:.85em">校正：' + esc(bt.v2.params.note) + '｜v1 門檻 高≥' + bt.v1.params.high + '／中≥' + bt.v1.params.mid + '；v2 門檻 高≥' + bt.v2.params.high + '／中≥' + bt.v2.params.mid + '</p>' +
    '<h4>個案（月底收盤走勢＋各截點 v2 分數）</h4>' + bt.case_studies.map((c) => '<div style="margin:.5em 0"><b>' + esc(c.name) + '（' + esc(c.code) + '）</b>' + (c.delisted ? '｜終止上市 ' + esc(c.delisted) : '') + '<br>' + spark(c.monthly_close, c.timeline) + '<div style="font-size:.8em">' + c.timeline.map((t) => esc(t.cutoff) + '：v1 ' + t.v1 + '／v2 ' + t.v2 + '［' + esc(t.bucket_v2) + '］→ 之後 12 月：' + esc(Array.isArray(t.outcome_next12m) ? (t.outcome_next12m.join('、') || '無事件') : t.outcome_next12m)).join('<br>') + '</div></div>').join('') +
    '<p style="font-size:.8em">限制：' + bt.limitations.map(esc).join('；') + '</p>';
  root.querySelector('#thrk-q').onchange = (e) => { S.q = e.target.value; render(root); };
}
export function mount(root = typeof document !== 'undefined' ? document.getElementById('thrk-panel') : null) { if (root) render(root).catch((e) => { root.textContent = 'BLOCKED：' + (e.message || e); }); }
if (typeof document !== 'undefined') mount();
