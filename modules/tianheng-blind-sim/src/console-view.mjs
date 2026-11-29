/**
 * 模擬控制台畫面輔助：乾淨會計年度、第七章交叉比對文案。
 * 不含 Node 內建模組，瀏覽器與測試皆可匯入。
 */

/** 民國會計年度：兩至三碼純數字（如 110、114）。排除「110度」「1141-12月」「民國90至115」。 */
export function isCleanFiscalYear(value) {
  return /^\d{2,3}$/.test(String(value ?? '').trim());
}

/**
 * 從 parsed 文件（含 records[].fiscal_year）收集實際存在的乾淨會計年度，遞增排序。
 */
export function collectCleanFiscalYears(docs) {
  const years = new Set();
  for (const doc of docs || []) {
    if (!doc || typeof doc !== 'object') continue;
    const vals = [];
    if (doc.fiscal_year != null) vals.push(doc.fiscal_year);
    if (Array.isArray(doc.records)) {
      for (const rec of doc.records) {
        if (rec && rec.fiscal_year != null) vals.push(rec.fiscal_year);
      }
    }
    for (const v of vals) {
      const s = String(v).trim();
      if (isCleanFiscalYear(s)) years.add(s);
    }
  }
  return [...years].sort((a, b) => Number(a) - Number(b));
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ratePct(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return (Math.round(Number(v) * 1000) / 10) + '%';
}

/**
 * 第七章「交叉比對結果」HTML：比對指標、漏查率、誤判率、審計部側測試模型標示。
 */
export function renderChapter7Html(metrics, options = {}) {
  const naoIsTest = options.naoIsTestFixture !== false;
  const err = options.error;
  let html = '';
  if (naoIsTest) {
    html += '<p><span class="thbs-tag test">測試模型／BLOCKED</span> 審計部 AI 真實結果尚未公開，交叉比對只能用來驗證程式流程；不能稱為雙 AI 比對已完成。</p>';
  }
  if (err) {
    html += '<div class="thbs-fail"><strong>交叉比對未完成</strong><p>' + esc(err.message || err) + '</p></div>';
    return html;
  }
  const m = metrics || {};
  html += '<p>比對指標：共同 ' + esc(m.both_count ?? 0)
    + '、僅天衡 ' + esc(m.tianheng_independent_count ?? 0)
    + '、僅審計部 AI ' + esc(m.nao_independent_count ?? 0)
    + '、相反 ' + esc(m.conflict_count ?? 0)
    + '、資料不足 ' + esc(m.insufficient_count ?? 0) + '。</p>';
  const miss = m.miss_rate || {};
  if (miss.status === 'COMPUTED') {
    html += '<p>漏查率：<span class="thbs-tag official">COMPUTED</span> 天衡 '
      + esc(ratePct(miss.tianheng))
      + '（對官方 ' + esc(miss.baseline_anomaly_count) + ' 筆審核意見正例）。'
      + (miss.note ? ' ' + esc(miss.note) : '') + '</p>';
  } else {
    html += '<p>漏查率：<span class="thbs-tag test">BLOCKED</span> '
      + esc(miss.reason || '尚無官方審核意見基準。') + '</p>';
  }
  const fp = m.false_positive_rate || {};
  if (fp.status === 'COMPUTED') {
    html += '<p>誤判率：<span class="thbs-tag official">COMPUTED</span> 天衡 ' + esc(ratePct(fp.tianheng)) + '。</p>';
  } else {
    html += '<p>誤判率：<span class="thbs-tag test">BLOCKED</span> '
      + esc(fp.reason || '無官方負例。') + '</p>';
  }
  if (m.note) html += '<p class="thbs-meta">' + esc(m.note) + '</p>';
  return html;
}
