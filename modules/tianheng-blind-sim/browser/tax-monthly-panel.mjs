import { fetchBackendRows, fetchRepoRows } from '../src/tax-monthly-client.mjs';
import { verifyAll, verificationHtml, stripGuesses, verdictCounts } from '../src/tax-lead-verify.mjs';
import { fetchEvidence } from '../src/tax-evidence-client.mjs';
let EVP = null; const ev = () => (EVP = EVP || fetchEvidence().catch((e) => ({ status: 'BLOCKED', reason: String(e.message || e), news: [], twse: [] })));
import { detectAnomalies, anomalyReport, query, reconcile, LABEL, FOCUS_ITEMS, focusOnly } from '../src/tax-monthly-anomaly.mjs';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n) => (n === null || n === undefined ? '－' : Math.round(n).toLocaleString('en-US'));
let ROWS = [], ALL = [], ANOMS = [], SHOW_ALL = false;
function render(root, st) {
  const years = [...new Set(ROWS.map((r) => r.y))].sort(), items = [...new Set(ROWS.map((r) => r.item))];
  root.innerHTML = '<h3>全國稅收逐月逐筆（財政部 i2401，110 年 1 月起）</h3>' +
    '<p id="thtm-status" data-status="' + esc(st.status) + '">資料來源：' + esc(st.source) + (st.backend ? '｜後端：' + esc(st.backend.status) + (st.backend.reason ? '（' + esc(st.backend.reason) + '）' : '') : '') + '｜共 ' + ROWS.length + ' 筆</p>' +
    '<div><select id="thtm-y"><option value="">全部年度</option>' + years.map((y) => '<option>' + y + '</option>').join('') + '</select> <select id="thtm-m"><option value="">全部月份</option>' + Array.from({ length: 12 }, (_, i) => '<option>' + (i + 1) + '</option>').join('') + '</select> <select id="thtm-i"><option value="">全部稅目</option>' + items.map((i) => '<option>' + esc(i) + '</option>').join('') + '</select> <button type="button" id="thtm-q">查詢</button> <button type="button" id="thtm-export">匯出異常報告（.md）</button> <button type="button" id="thtm-pdf">匯出 PDF</button></div>' +
    '<div id="thtm-result"></div><h4>異常候選（' + (SHOW_ALL ? '全部稅目' : '11 個重點稅目：' + FOCUS_ITEMS.join('、')) + '）<button type="button" id="thtm-all">' + (SHOW_ALL ? '只看 11 個重點稅目' : '顯示全部稅目') + '</button>（' + esc(LABEL) + '）</h4><p id="thtm-acount">共 ' + ANOMS.length + ' 筆旗標；高 ' + ANOMS.filter((a) => a.severity === '高').length + '、中 ' + ANOMS.filter((a) => a.severity === '中').length + '</p><ol id="thtm-anoms">' +
    ANOMS.slice(0, 20).map((a) => '<li><b>' + a.year_roc + ' 年 ' + a.month + ' 月｜' + esc(a.tax_item) + '｜' + fmt(a.value_thousand) + ' 千元</b>（嚴重度 ' + a.severity + ' ' + a.score + '）<br>基準：' + esc(a.baseline ? a.baseline.kind + ' ' + fmt(a.baseline.value) : '－') + '；差異 ' + fmt(a.difference_thousand) + '；變動 ' + (a.change_pct == null ? '－' : (a.change_pct * 100).toFixed(1) + '%') + '<br>' + a.detectors.map((d) => '【' + esc(d.name) + '】' + esc(d.detail)).join('<br>') + '<br>' + verificationHtml(a.verification, esc) + stripGuesses(a.hypotheses, a.verification).map(esc).join('<br>') + '<br><small>來源：' + esc(a.trace.file) + ' 第' + a.trace.csv_line + '列第' + a.trace.csv_column + '欄，SHA-256 ' + esc(a.trace.sha256) + '</small></li>').join('') + '</ol>';
  $('#thtm-all', root).onclick = () => { SHOW_ALL = !SHOW_ALL; ANOMS = SHOW_ALL ? ALL : focusOnly(ALL); render(root, st); };
  $('#thtm-q', root).onclick = () => {
    const y = $('#thtm-y', root).value, m = $('#thtm-m', root).value, i = $('#thtm-i', root).value;
    const r = query(ROWS, { year: y || null, month: m || null, item: i || null }).slice(0, 400);
    const bad = reconcile(query(ROWS, { year: y || null, month: m || null })).filter((x) => !x.ok);
    $('#thtm-result', root).innerHTML = '<p>符合 ' + r.length + ' 筆（最多顯示 400）；勾稽不符 ' + bad.length + ' 處</p><table><tr><th>年</th><th>月</th><th>稅目</th><th>千元</th><th>來源位置</th></tr>' + r.map((x) => '<tr><td>' + x.y + '</td><td>' + x.m + '</td><td>' + '　'.repeat(x.level) + esc(x.item) + '</td><td>' + fmt(x.v) + '</td><td>第' + x.line + '列第' + x.col + '欄</td></tr>').join('') + '</table>';
  };
  $('#thtm-pdf', root).onclick = () => { if (window.__thbsExportPdf) window.__thbsExportPdf('tax', root); };
  $('#thtm-export', root).onclick = () => { const b = new Blob([anomalyReport(ANOMS, 50)], { type: 'text/markdown' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = '天衡-全國稅收逐月異常報告.md'; a.click(); };
}
export async function mount(root = document.getElementById('thtm-panel')) {
  if (!root) return;
  root.textContent = '讀取中…';
  let backend = null;
  try { backend = await fetchBackendRows(); } catch (e) { backend = { status: 'BLOCKED', reason: String(e.message || e), rows: [] }; }
  let st = backend;
  if (backend.status !== 'CONFIRMED') { st = await fetchRepoRows(); st.backend = backend; }
  if (st.status !== 'CONFIRMED') { root.textContent = 'BLOCKED：' + st.reason; return; }
  ROWS = st.rows; const EV = await ev(); ALL = verifyAll(detectAnomalies(ROWS), EV); ANOMS = focusOnly(ALL); st.evidence = EV;
  render(root, st);
}
mount();
