/**
 * 天衡｜全國稅收異常線索 → 報告 HTML（供 PDF 匯出使用）。純函式，不連網、不產生資料：
 * 只排版 tax-monthly-anomaly／tax-finer-anomaly 已算出的「待查核線索」，每筆附來源檔、第幾列第幾欄、原始值。
 * 查證結論只讀既有查證資料（lead-verdicts.json）；沒有就明說「查證資料尚未載入」，絕不自己編結論。
 * 所有線索皆為「待查核線索（統計異常，非違法或舞弊判定）」。
 */
export const VERDICT_PATH = './data/national-audit/tax-evidence-110-115/lead-verdicts.json';
export const NOT_LOADED = '查證資料尚未載入';
export const LEAD_LABEL = '待查核線索（統計異常，非違法或舞弊判定）';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const fmtN = (n) => (n == null ? '－' : Math.round(n).toLocaleString('en-US'));
export const fmtPct = (p) => (p == null ? '－' : (p * 100).toFixed(1) + '%');
export const DS_NAME = { i2401: 'i2401 全國按稅目', i2403: 'i2403 按機關別', i2404: 'i2404 按地區別' };

export function leadKey(ds, a) { return [ds, a.year_roc, a.month, a.tax_item, a.unit_name || ''].join('|'); }
/** 依分數（高→低）取前 n 筆；同分以差異絕對值、再以年月／稅目／單位穩定排序。 */
export function pickTop(list, n) {
  return [...list].sort((a, b) => (b.score - a.score) || (Math.abs(b.difference_thousand || 0) - Math.abs(a.difference_thousand || 0)) || (a.year_roc - b.year_roc) || (a.month - b.month) || String(a.tax_item).localeCompare(String(b.tax_item)) || String(a.unit_name || '').localeCompare(String(b.unit_name || ''))).slice(0, n);
}
/** 讀查證資料：{ verdicts:[{dataset,year_roc,month,tax_item,unit_name?,verdict,findings?,missing?}] }；格式不符就視為沒有，不猜。 */
export function indexVerdicts(doc) {
  if (!doc || !Array.isArray(doc.verdicts)) return null;
  const m = new Map();
  for (const v of doc.verdicts) { if (v && v.dataset && v.verdict) m.set(leadKey(v.dataset, v), v); }
  return m;
}
export function sourceLoc(a) { return a.trace.file + ' 第' + a.trace.csv_line + '列第' + a.trace.csv_column + '欄'; }
export function leadLine(a) { return a.year_roc + ' 年 ' + a.month + ' 月｜' + a.tax_item + (a.unit_name ? '｜' + a.unit_name : ''); }

function leadTable(ds, leads) {
  const head = ['序', '民國年月', '稅目', ds === 'i2401' ? '上層' : '機關／縣市', '金額（千元）', '比較基準', '差異（千元）', '變動', '分數／級別', '來源位置（檔案 第列第欄）', '原始值'];
  const rows = leads.map((a, i) => [i + 1, a.year_roc + ' 年 ' + a.month + ' 月', a.tax_item, ds === 'i2401' ? (a.parent || '－') : (a.unit_name || '－'), fmtN(a.value_thousand), a.baseline ? a.baseline.kind + ' ' + fmtN(a.baseline.value) : '－', fmtN(a.difference_thousand), fmtPct(a.change_pct), a.score + '／' + a.severity, sourceLoc(a), a.trace.original_value]);
  return '<table><thead><tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
}
function leadDetails(leads) {
  return '<ul>' + leads.map((a, i) => '<li>線索 ' + (i + 1) + '（' + esc(leadLine(a)) + '）偵測器：' + esc(a.detectors.map((d) => '【' + d.name + '】' + d.detail).join('；')) + '。可能解釋：' + esc((a.hypotheses || []).join('；')) + '</li>').join('') + '</ul>';
}
function reconBlock(ds, recon, cross) {
  const c = (s) => recon.filter((x) => x.status === s).length;
  let h = '<p>勾稽（總計欄 vs 加總）：共 ' + recon.length + ' 組，完全相等 ' + c('EXACT') + '，四捨五入內 ' + c('ROUNDING') + '，不符 ' + c('BREAK') + '。</p>';
  const br = recon.filter((x) => x.status === 'BREAK');
  if (br.length) h += '<table><thead><tr><th>民國年月</th><th>稅目</th><th>總計欄</th><th>加總</th><th>差</th><th>來源位置</th></tr></thead><tbody>' + br.slice(0, 20).map((x) => '<tr><td>' + x.y + ' 年 ' + x.m + ' 月</td><td>' + esc(x.item) + '</td><td>' + fmtN(x.total) + '</td><td>' + fmtN(x.sum) + '</td><td>' + fmtN(x.difference) + '</td><td>第' + x.row.line + '列第' + x.row.ci + '欄</td></tr>').join('') + '</tbody></table>' + (br.length > 20 ? '<p>不符共 ' + br.length + ' 組，僅列前 20 組。</p>' : '');
  if (cross) { const mm = cross.filter((x) => x.status === 'MISMATCH'), nc = cross.filter((x) => x.status === 'NO_I2401_COUNTERPART'); h += '<p>與 i2401 跨表核對（總計欄 vs i2401 同稅目）：不一致 ' + mm.length + '，i2401 無對應稅目 ' + nc.length + '。</p>'; }
  return h;
}
function verdictBlock(ds, leads, vix, counter) {
  if (!leads.length) return '';
  let h = '<h3>' + esc(DS_NAME[ds]) + '</h3>';
  if (!vix) return h + '<table><thead><tr><th>序</th><th>線索</th><th>查證結論</th></tr></thead><tbody>' + leads.map((a, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(leadLine(a)) + '</td><td>' + NOT_LOADED + '</td></tr>').join('') + '</tbody></table>';
  leads.forEach((a, i) => {
    const v = vix.get(leadKey(ds, a));
    h += '<h4>' + (i + 1) + '. ' + esc(leadLine(a)) + '</h4>';
    if (!v) { counter.none++; h += '<p>查證結論：此線索不在查證資料內（尚未被查證處理，不視為已查明）。</p>'; return; }
    counter[v.verdict] = (counter[v.verdict] || 0) + 1;
    h += '<p>查證結論：' + esc(v.verdict) + '</p><ul>' + (v.findings || []).map((f) => '<li>依據：' + esc(f) + '</li>').join('') + (v.verdict === '已查明' ? '' : (v.missing || []).map((f) => '<li>仍缺：' + esc(f) + '</li>').join('')) + '</ul>';
  });
  return h;
}

/**
 * @param {{sections:{ds:string,source:string,file:string,sha:string,total:number,leads:object[],recon?:object[],cross?:object[]}[], verdictDoc:object|null, topN:number}} o
 * sections 的 leads 已是「重點稅目」過濾後的全部線索；本函式只取前 topN。
 */
export function buildTaxLeadsHtml(o) {
  const topN = o.topN || 60; const vix = indexVerdicts(o.verdictDoc);
  const picked = o.sections.map((s) => ({ ...s, top: pickTop(s.leads, topN) }));
  let h = '<h2>二十六、全國稅收逐月異常線索（財政部 i2401／i2403／i2404，民國 110–115 年）</h2>';
  h += '<p class="stamp">' + LEAD_LABEL + '。以下為規則引擎依財政部官方統計表算出的統計偏離，不是違法、舞弊或稅務違規判定；原因欄只是待查證的可能解釋，必須由審計人員調閱原始明細覆核。</p>';
  h += '<p>每個資料集依「分數」由高到低列出前 ' + topN + ' 筆（11 個重點稅目）；完整清單可在天衡面板匯出。每筆都附來源檔、第幾列第幾欄與官方原始值，可回到財政部統計資料庫逐格核對。</p>';
  h += '<table><thead><tr><th>資料集</th><th>資料來源</th><th>來源檔 SHA-256</th><th>重點稅目線索總數</th><th>本報告列出</th></tr></thead><tbody>' + picked.map((s) => '<tr><td>' + esc(DS_NAME[s.ds]) + '</td><td>' + esc(s.source) + '</td><td>' + esc(s.file + ' ' + s.sha) + '</td><td>' + s.total + '</td><td>' + s.top.length + '</td></tr>').join('') + '</tbody></table>';
  picked.forEach((s, k) => {
    h += '<h3>' + (k + 1) + '. ' + esc(DS_NAME[s.ds]) + '：前 ' + s.top.length + ' 筆線索（共 ' + s.total + ' 筆）</h3>';
    h += s.top.length ? leadTable(s.ds, s.top) + leadDetails(s.top) : '<p>此資料集沒有達到門檻的線索。</p>';
    if (s.recon) h += reconBlock(s.ds, s.recon, s.cross);
  });
  const counter = { none: 0 };
  h += '<h2>二十七、線索查證結論（已查明／部分查明／仍待查）</h2>';
  h += '<p class="stamp">' + (vix ? '以下結論只來自查證資料檔，未列入的線索不視為已查明。' : NOT_LOADED + '：目前沒有可讀的查證資料檔（' + VERDICT_PATH + '），因此不顯示任何查證結論，也不以推測代替。') + '</p>';
  picked.forEach((s) => { h += verdictBlock(s.ds, s.top, vix, counter); });
  if (vix) h += '<p>本報告所列線索的查證結論統計：已查明 ' + (counter['已查明'] || 0) + '，部分查明 ' + (counter['部分查明'] || 0) + '，仍待查 ' + (counter['仍待查'] || 0) + '，不在查證資料內 ' + counter.none + '。</p>';
  return h;
}
export function wrapDoc(title, bodyHtml) { return '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(title) + '</title></head><body><h1>' + esc(title) + '</h1>' + bodyHtml + '</body></html>'; }
