import { fetchFinerBackend, fetchFinerRepo } from '../src/tax-finer-client.mjs';
import { verifyAll, verificationHtml, stripGuesses, verdictCounts } from '../src/tax-lead-verify.mjs';
import { fetchEvidence } from '../src/tax-evidence-client.mjs';
let EVP = null; const ev = () => (EVP = EVP || fetchEvidence().catch((e) => ({ status: 'BLOCKED', reason: String(e.message || e), news: [], twse: [] })));
import { fetchRepoRows } from '../src/tax-monthly-client.mjs';
import { detectFiner, focusFiner, reconcileFiner, crossCheckI2401, crossCheckTables, finerReport, DATASETS, FOCUS_ITEMS, LABEL, fmt } from '../src/tax-finer-anomaly.mjs';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const S = { ds: 'i2403', data: {}, all: false, cache: {} };
async function load(ds) {
  if (S.cache[ds]) return S.cache[ds];
  let st; let backend = null;
  try { backend = await fetchFinerBackend(ds); } catch (e) { backend = { status: 'BLOCKED', reason: String(e.message || e), rows: [] }; }
  if (backend.status === 'CONFIRMED') st = backend; else { st = await fetchFinerRepo(ds); st.backend = backend; }
  if (st.status === 'CONFIRMED') {
    const EV = await ev(); st.anoms = verifyAll(detectFiner(st.rows, ds), EV); st.evidence = EV; st.recon = reconcileFiner(st.rows, ds);
    try { const base = await fetchRepoRows(); st.cross = base.status === 'CONFIRMED' ? crossCheckI2401(st.rows, base.rows) : []; } catch { st.cross = []; }
  }
  return (S.cache[ds] = st);
}
async function render(root) {
  root.innerHTML = '<h3>稅收細表異常分析：按機關別（i2403）／按縣市別（i2404）</h3><p>讀取中…</p>';
  const st = await load(S.ds);
  if (st.status !== 'CONFIRMED') { root.innerHTML = '<p>BLOCKED：' + esc(st.reason) + '</p>'; return; }
  const list = S.all ? st.anoms : focusFiner(st.anoms);
  const bad = st.recon.filter((x) => x.status === 'BREAK'), rnd = st.recon.filter((x) => x.status === 'ROUNDING');
  const mm = st.cross.filter((x) => x.status === 'MISMATCH'), nc = st.cross.filter((x) => x.status === 'NO_I2401_COUNTERPART');
  root.innerHTML = '<h3>稅收細表異常分析：按機關別（i2403）／按縣市別（i2404）</h3>' +
    '<div><select id="thtf-ds"><option value="i2403"' + (S.ds === 'i2403' ? ' selected' : '') + '>i2403 按機關別</option><option value="i2404"' + (S.ds === 'i2404' ? ' selected' : '') + '>i2404 按縣市別</option></select> <button type="button" id="thtf-all">' + (S.all ? '只看 11 個重點稅目' : '顯示全部稅目') + '</button> <button type="button" id="thtf-export">匯出報告（.md）</button> <button type="button" id="thtf-pdf">匯出 PDF</button></div>' +
    '<p id="thtf-status" data-status="' + esc(st.status) + '">資料來源：' + esc(st.source) + (st.backend ? '｜後端：' + esc(st.backend.status) + '（' + esc(st.backend.reason || '') + '）' : '｜後端計數：有數值 ' + st.backend_counts.numeric + '／無數值「－」' + st.backend_counts.no_value_dash) + '｜載入 ' + st.rows.length + ' 格（repo 原檔含「－」無數值格；後端模式只載入有數值格）' + '</p>' +
    '<p id="thtf-recon">勾稽（總計欄 vs 加總）：完全相等 ' + st.recon.filter((x) => x.status === 'EXACT').length + '，四捨五入內 ' + rnd.length + '，不符 ' + bad.length + '｜與 i2401 跨表：不一致 ' + mm.length + '、i2401 無對應 ' + nc.length + '</p>' +
    '<p id="thtf-verify">天衡自動查核（官方佐證：' + esc(st.evidence ? st.evidence.source || st.evidence.reason : '－') + '）：' + Object.entries(verdictCounts(list)).map(([k, n]) => k + ' ' + n).join('、') + '</p><p>異常候選（' + esc(LABEL) + '；' + (S.all ? '全部稅目' : '11 個重點稅目') + '）：共 ' + list.length + ' 筆，下列為前 30</p><ol id="thtf-list">' +
    list.slice(0, 30).map((a) => '<li><b>' + a.year_roc + ' 年 ' + a.month + ' 月｜' + esc(a.tax_item) + '｜' + esc(a.unit_name) + '｜' + fmt(a.value_thousand) + ' 千元</b>（' + a.severity + ' ' + a.score + '）<br>基準：' + esc(a.baseline ? a.baseline.kind + ' ' + fmt(a.baseline.value) : '－') + '；差異 ' + fmt(a.difference_thousand) + '；變動 ' + (a.change_pct == null ? '－' : (a.change_pct * 100).toFixed(1) + '%') + '<br>' + a.detectors.map((d) => '【' + esc(d.name) + '】' + esc(d.detail)).join('<br>') + '<br>' + verificationHtml(a.verification, esc) + stripGuesses(a.hypotheses, a.verification).map(esc).join('<br>') + '<br><small>來源：' + esc(a.trace.file) + ' 第' + a.trace.csv_line + '列第' + a.trace.csv_column + '欄，SHA-256 ' + esc(a.trace.sha256) + '</small></li>').join('') + '</ol>';
  root.querySelector('#thtf-ds').onchange = (e) => { S.ds = e.target.value; render(root); };
  root.querySelector('#thtf-all').onclick = () => { S.all = !S.all; render(root); };
  root.querySelector('#thtf-pdf').onclick = () => { if (window.__thbsExportPdf) window.__thbsExportPdf('tax', root); };
  root.querySelector('#thtf-export').onclick = () => { const b = new Blob([finerReport(list, st.recon, st.cross, 50)], { type: 'text/markdown' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = '天衡-稅收細表異常報告-' + S.ds + '.md'; a.click(); };
}
export function mount(root = document.getElementById('thtf-panel')) { if (root) render(root).catch((e) => { root.textContent = 'BLOCKED：' + (e.message || e); }); }
mount();
