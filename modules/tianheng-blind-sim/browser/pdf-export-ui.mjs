/**
 * 天衡｜報告 PDF 匯出（iPhone Safari 可用）。
 * 報告內容一律取自頁面既有的報告 HTML（執行模擬後的完整報告；或第18–25章法律報告），在瀏覽器內轉成真正的 PDF 檔。
 * 交付方式：iPhone 用系統「分享」面板（可「儲存到檔案」），其他瀏覽器開新分頁或下載。
 */
import { buildPdfFromReportHtml, deliverPdf } from './pdf-export.mjs';

const box = (kind, title, body) => '<div class="' + (kind === 'fail' ? 'thbs-fail' : 'thbs-ok') + '"><strong>' + title + '</strong><br>' + body + '</div>';
function statusEl() { return document.getElementById('thbs-pdf-status') || document.getElementById('thbs-import-status'); }
function setStatus(html) { const s = statusEl(); if (s) { s.innerHTML = html; try { s.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* ignore */ } } }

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

async function exportPdf(kind) {
  let html = '', name = '', label = '';
  try {
    if (kind === 'legal') { setStatus(box('ok', '正在產生 PDF…', '第18–25章法律分析報告')); html = await legalReportHtml(); name = '天衡-法律分析報告-第18-25章.pdf'; label = '第18–25章法律分析報告'; }
    else {
      html = await fullReportHtml();
      if (!html) {
        setStatus(box('fail', '尚未執行模擬，完整報告（第1–25章）還沒有內容', '請先按「匯入官方資料」，再按「執行模擬」，完成後再按「匯出 PDF」。若只要第18–25章法律分析報告，可按「匯出第18–25章 PDF」。不會用空白或示範內容代替。'));
        return;
      }
      name = '天衡-完整報告-第1-25章.pdf'; label = '完整報告（第1–25章）';
    }
    setStatus(box('ok', '正在產生 PDF…', label + '（第一次會載入中文字型，約 3 MB）'));
    const r = await buildPdfFromReportHtml(html, { footer: '天衡 ' + label });
    const d = await deliverPdf(r.bytes, name, null);
    const kb = Math.round(r.bytes.length / 1024);
    const miss = r.missing.length ? '<br>注意：字型缺少 ' + r.missing.length + ' 個字元，已以 □ 標示：' + r.missing.slice(0, 20).join('') : '';
    const link = '<a class="thbs-link" href="' + d.url + '" target="_blank" rel="noopener" download="' + name + '">開啟／下載 PDF：' + name + '</a>';
    const how = d.how === 'share' ? '已開啟系統分享面板，可選「儲存到檔案」。' : d.how === 'share-cancelled' ? '已取消分享，可用下方連結開啟。' : 'iPhone 若沒有自動開啟，請點下方連結，再開啟分享選單選「儲存到檔案」。';
    setStatus(box('ok', 'PDF 已產生：' + label, '共 ' + r.pages + ' 頁，' + kb + ' KB。' + how + '<br>' + link + miss));
  } catch (err) {
    setStatus(box('fail', 'PDF 產生失敗', String(err && err.message || err)));
  }
}
window.__thbsExportPdf = exportPdf;

function mkBtn(id, text) { const b = document.createElement('button'); b.type = 'button'; b.className = 'thbs-btn'; b.id = id; b.textContent = text; return b; }
function install() {
  const anchor = document.getElementById('thbs-btn-export-pdf');
  if (anchor && !document.getElementById('thbs-btn-pdf-file')) {
    const b1 = mkBtn('thbs-btn-pdf-file', '匯出 PDF 檔（完整報告）');
    const b2 = mkBtn('thbs-btn-pdf-legal', '匯出第18–25章 PDF');
    anchor.insertAdjacentElement('afterend', b1); b1.insertAdjacentElement('afterend', b2);
    const st = document.createElement('div'); st.id = 'thbs-pdf-status'; st.className = 'thbs-status'; b2.insertAdjacentElement('afterend', st);
    b1.addEventListener('click', () => exportPdf('full'));
    b2.addEventListener('click', () => exportPdf('legal'));
  }
  const legal = document.getElementById('thle-report');
  if (legal && !document.getElementById('thle-pdf')) {
    const b = document.createElement('button'); b.type = 'button'; b.id = 'thle-pdf'; b.textContent = '匯出第18–25章 PDF';
    legal.insertAdjacentElement('afterend', b);
    b.addEventListener('click', () => { exportPdf('legal'); const s = document.getElementById('thbs-pdf-status'); if (s) s.scrollIntoView({ block: 'center' }); });
  }
  // 既有「匯出 PDF」按鈕：保留原本的淺色報告預覽，另外直接產生 PDF 檔
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
// 法律引擎面板是非同步插入的，稍後再補一次
setTimeout(install, 4000); setTimeout(install, 12000);
