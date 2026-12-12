/**
 * 天衡｜報告 PDF 匯出（iPhone Safari 可用）。
 * 報告內容一律取自頁面既有的報告 HTML（執行模擬後的完整報告），並附上稅收異常線索與查證結論章節；在瀏覽器內轉成真正的 PDF 檔。
 * 交付方式（重點：iOS Safari 只承認「使用者點擊當下」的分享／開新分頁）：
 *   產生 PDF 需要 await 好幾秒，之後再呼叫 navigator.share／window.open／a.click 會被 iOS 擋掉（這就是「執行後匯出不了」的根因）。
 *   所以 iOS 一律分兩步：第一次點擊只負責產生；產生完成後顯示「分享／儲存 PDF」按鈕，由這顆按鈕的『新一次點擊』同步呼叫 navigator.share，
 *   同時提供可點的「在新分頁開啟 PDF」連結與「改用列印版」備援。非 iOS 桌面瀏覽器產生後直接下載。
 */
import { buildPdfFromReportHtml } from './pdf-export.mjs';

const box = (kind, title, body) => '<div class="' + (kind === 'fail' ? 'thbs-fail' : 'thbs-ok') + '"><strong>' + title + '</strong><br>' + body + '</div>';
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function statusEl(host) {
  if (host) { let s = host.querySelector('.thbs-pdf-inline'); if (!s) { s = document.createElement('div'); s.className = 'thbs-pdf-inline thbs-status'; host.appendChild(s); } return s; }
  return document.getElementById('thbs-pdf-status') || document.getElementById('thbs-import-status');
}
function setStatus(html, host) { const s = statusEl(host); if (s) { s.innerHTML = html; try { s.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* ignore */ } } return s; }

async function legalReportHtml() {
  const src = await import('../src/legal-source.mjs');
  const rep = await import('../src/legal-report.mjs');
  const pdf = await import('../src/pdf-report.mjs');
  const la = rep.buildLegalAnalysis(await src.loadLawSet(), window.__thbsLastReport || {});
  return rep.buildLegalReportHtml(la, pdf.reportCss());
}
async function fullReportHtml() {
  if (typeof window.__thbsBuildFullReportHtml === 'function') return window.__thbsBuildFullReportHtml();
  return '';
}
/** 把稅收異常線索章節接在報告最後面（插在 </body> 前）。 */
function appendBody(html, extra) { return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => extra + '</body>') : html + extra; }

/** 交付：必須由「新的使用者點擊」直接呼叫，函式內不可在 share 之前 await 任何事。 */
function shareNow(file, name, statusHost) {
  if (!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] }))) { setStatus(box('fail', '此瀏覽器不支援分享檔案', '請改點「在新分頁開啟 PDF」連結，再用瀏覽器的分享選單選「儲存到檔案」。'), statusHost); return; }
  navigator.share({ files: [file], title: name }).catch((e) => { if (e && e.name === 'AbortError') return; setStatus(box('fail', '分享沒有成功（' + (e && e.name || '錯誤') + '）', '請改點「在新分頁開啟 PDF」連結，或用「列印版（備用）」。'), statusHost); });
}

async function exportPdf(kind, host) {
  let html = '', name = '', label = '';
  try {
    if (kind === 'legal') { setStatus(box('ok', '正在產生 PDF…', '第18–25章法律分析報告'), host); html = await legalReportHtml(); name = '天衡-法律分析報告-第18-25章.pdf'; label = '第18–25章法律分析報告'; }
    else if (kind === 'tax') {
      setStatus(box('ok', '正在產生 PDF…', '稅收異常線索與查證結論（讀取財政部官方原始檔並驗 SHA-256，約數秒）'), host);
      const td = await import('./tax-leads-data.mjs'); const rep = await import('../src/tax-leads-report.mjs');
      html = rep.wrapDoc('天衡｜全國稅收異常線索與查證結論', await td.taxLeadsHtml((m) => setStatus(box('ok', '正在產生 PDF…', m), host)));
      name = '天衡-稅收異常線索與查證結論.pdf'; label = '稅收異常線索與查證結論';
    } else {
      html = await fullReportHtml();
      if (!html) {
        setStatus(box('fail', '尚未執行模擬，完整報告還沒有內容', '請先按「匯入官方資料」，再按「執行模擬」，完成後再按「匯出 PDF」。只要稅收異常線索，可在「稅收」面板按「匯出 PDF」；只要第18–25章，可按「匯出第18–25章 PDF」。不會用空白或示範內容代替。'), host);
        return;
      }
      setStatus(box('ok', '正在產生 PDF…', '完整報告第1–25章，加上稅收異常線索與查證結論（第26–27章）'), host);
      let taxNote = '';
      try {
        const td = await import('./tax-leads-data.mjs');
        html = appendBody(html, await td.taxLeadsHtml((m) => setStatus(box('ok', '正在產生 PDF…', m), host)));
      } catch (e) { taxNote = '【稅收異常線索章節未能附上：' + (e && e.message || e) + '】'; html = appendBody(html, '<h2>二十六、全國稅收逐月異常線索</h2><p class="stamp">' + taxNote + '（沒有以任何示範資料代替）</p>'); }
      name = '天衡-完整報告-第1-27章.pdf'; label = '完整報告（第1–27章）';
    }
    setStatus(box('ok', '正在產生 PDF…', label + '：排版中文字型（第一次約 3 MB）'), host);
    const r = await buildPdfFromReportHtml(html, { footer: '天衡 ' + label });
    window.__thbsLastPdf = { bytes: r.bytes, pages: r.pages, name, kind, missing: r.missing, stream: r.stream };
    const blob = new Blob([r.bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const file = typeof File !== 'undefined' ? new File([blob], name, { type: 'application/pdf' }) : null;
    const kb = Math.round(r.bytes.length / 1024);
    const miss = r.missing.length ? '<br>注意：字型缺少 ' + r.missing.length + ' 個字元，已以 □ 標示：' + r.missing.slice(0, 20).join('') : '';
    const link = '<a class="thbs-link thbs-pdf-open" href="' + url + '" target="_blank" rel="noopener">在新分頁開啟 PDF（再用分享選單「儲存到檔案」）</a>';
    const info = '共 ' + r.pages + ' 頁，' + kb + ' KB。';
    if (isIOS()) {
      const s = setStatus(box('ok', 'PDF 已產生：' + label, info + 'iPhone 請再點一次下面的按鈕，才能開啟分享選單並「儲存到檔案」。<br><button type="button" class="thbs-btn thbs-pdf-share">分享／儲存 PDF</button> ' + link + miss), host);
      const b = s && s.querySelector('.thbs-pdf-share');
      if (b) b.addEventListener('click', () => { if (file) shareNow(file, name, host); }); // 同步呼叫，無任何 await
    } else {
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      const s = setStatus(box('ok', 'PDF 已產生：' + label, info + '已開始下載；若沒有反應請點：' + link + miss + (file && navigator.canShare && navigator.canShare({ files: [file] }) ? '<br><button type="button" class="thbs-btn thbs-pdf-share">分享／儲存 PDF</button>' : '')), host);
      const b = s && s.querySelector('.thbs-pdf-share'); if (b) b.addEventListener('click', () => shareNow(file, name, host));
    }
  } catch (err) {
    setStatus(box('fail', 'PDF 產生失敗', String(err && err.message || err)), host);
  }
}
window.__thbsExportPdf = exportPdf;

function mkBtn(id, text) { const b = document.createElement('button'); b.type = 'button'; b.className = 'thbs-btn'; b.id = id; b.textContent = text; return b; }
function install() {
  const anchor = document.getElementById('thbs-btn-export-pdf');
  if (anchor && !document.getElementById('thbs-btn-pdf-file')) {
    const b0 = mkBtn('thbs-btn-pdf-tax', '匯出稅收異常線索 PDF');
    const b1 = mkBtn('thbs-btn-pdf-file', '匯出 PDF 檔（完整報告）');
    const b2 = mkBtn('thbs-btn-pdf-legal', '匯出第18–25章 PDF');
    anchor.insertAdjacentElement('afterend', b1); b1.insertAdjacentElement('afterend', b2); b2.insertAdjacentElement('afterend', b0);
    const st = document.createElement('div'); st.id = 'thbs-pdf-status'; st.className = 'thbs-status'; b0.insertAdjacentElement('afterend', st);
    b1.addEventListener('click', () => exportPdf('full'));
    b2.addEventListener('click', () => exportPdf('legal'));
    b0.addEventListener('click', () => exportPdf('tax'));
  }
  const legal = document.getElementById('thle-report');
  if (legal && !document.getElementById('thle-pdf')) {
    const b = document.createElement('button'); b.type = 'button'; b.id = 'thle-pdf'; b.textContent = '匯出第18–25章 PDF';
    legal.insertAdjacentElement('afterend', b);
    b.addEventListener('click', () => { exportPdf('legal'); const s = document.getElementById('thbs-pdf-status'); if (s) s.scrollIntoView({ block: 'center' }); });
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
// 法律引擎面板是非同步插入的，稍後再補一次
setTimeout(install, 4000); setTimeout(install, 12000);
