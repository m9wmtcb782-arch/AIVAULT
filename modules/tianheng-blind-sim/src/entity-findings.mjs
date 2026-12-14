/** 天衡：企業單筆異常（一家企業一個指標一列）。資料全部來自 repo 內已驗證的 MOPS 財報快照與其規則引擎旗標，不編造、不寫死。
 * 目前只有「上市櫃企業」有逐家官方資料；基金會的財務資料與統一編號沒有匯入，頁面會明講。 */
import { RULES, LABEL, viewerUrl } from './company-tax-anomaly.mjs';

export const ACCOUNT_BY_RULE = {
  ETR_SELF: '所得稅費用（累計）', ETR_NEG_BASE: '所得稅費用（累計）', ETR_INDUSTRY: '所得稅費用（累計）',
  SIGN_FLIP: '所得稅費用（單季）', CASH_DIVERGE: '支付之所得稅（全年）', LARGE_REFUND: '退還之所得稅（累計，淨退還）',
  PBT_TAX_DIVERGE: '所得稅費用（單季）', YOY_MAD: '所得稅費用（單季）'
};
const SEV = { high: 3, medium: 2, low: 1 };
export const SEV_ZH = { high: '高', medium: '中', low: '低' };

/** flagsAll：[code, 西元年, 季, 規則, 金額, 基準, 嚴重度]；fin：company-financials 展開列；top：前 100 名完整旗標（含原因）；rocYears：['115',…]。 */
export function buildEntityRows(flagsAll, fin, top, rocYears) {
  const want = new Set((rocYears || []).map(String));
  const meta = new Map();
  for (const r of fin) meta.set(r.code + '|' + r.y + '|' + r.q, r);
  const byCode = new Map();
  for (const r of fin) if (!byCode.has(r.code)) byCode.set(r.code, r);
  const topById = new Map((top || []).map((t) => [t.id, t]));
  const out = [];
  for (const f of flagsAll) {
    const [code, y, q, rule, amount, baseline, severity] = f;
    const roc = String(y - 1911);
    if (!want.has(roc)) continue;
    const m = meta.get(code + '|' + y + '|' + q) || byCode.get(code);
    if (!m) continue; // 沒有公司資料就不列，不用空白冒充
    const diff = baseline === null || baseline === undefined ? null : amount - baseline;
    const pct = baseline === null || baseline === undefined || baseline === 0 ? null : (diff / Math.abs(baseline)) * 100;
    const t = topById.get(code + '-' + y + 'Q' + q + '-' + rule);
    out.push({
      entity_name: m.name, entity_type: '企業', entity_code: code, tax_id: null,
      market: m.market, industry: m.industry, roc_year: roc, quarter: q, rule,
      indicator: ACCOUNT_BY_RULE[rule] || rule, value: amount, baseline, difference: diff, pct,
      threshold: RULES[rule] || rule, severity, severity_zh: SEV_ZH[severity] || severity,
      cause: t ? t.cause || t.analysis || '' : '',
      source_dataset: 'MOPS-COMPANY-TAX-QUARTERLY-110-115（公開資訊觀測站 XBRL 財報）',
      source_row: code + ' ' + roc + 'Q' + q + (m.file ? '｜' + m.zip + ' → ' + m.file : ''),
      source_url: viewerUrl({ code, y, q, report: m.report })
    });
  }
  out.sort((a, b) => (SEV[b.severity] || 0) - (SEV[a.severity] || 0) || Math.abs(b.difference ?? b.value) - Math.abs(a.difference ?? a.value) || (a.entity_code < b.entity_code ? -1 : 1));
  return out;
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v) => (v === null || v === undefined ? '－' : Math.round(v).toLocaleString('zh-TW'));

export function rowsToCsv(rows) {
  const cols = [['entity_name', '名稱'], ['entity_type', '類型'], ['entity_code', '股票代號'], ['tax_id', '統一編號'], ['market', '市場'], ['industry', '產業'], ['roc_year', '民國年'], ['quarter', '季'], ['severity_zh', '嚴重度'], ['indicator', '異常指標'], ['value', '數值（千元）'], ['baseline', '基準（千元）'], ['difference', '差額（千元）'], ['pct', '差異%'], ['threshold', '門檻規則'], ['cause', '由財報數字計算的原因'], ['source_dataset', '來源資料集'], ['source_row', '來源列'], ['source_url', '來源網址']];
  const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '\ufeff' + cols.map((c) => c[1]).join(',') + '\n' + rows.map((r) => cols.map((c) => cell(r[c[0]])).join(',')).join('\n') + '\n';
}

export function entityNotice(years) {
  const has115 = (years || []).map(String).includes('115');
  return '<p class="thbs-note">類型說明：目前逐家官方資料只有<b>上市櫃企業</b>（公開資訊觀測站財報）。<b>基金會</b>沒有匯入財報或統一編號，所以本表沒有基金會列；資料庫內只有「政府對財團法人的捐助預算科目」，那是機關預算彙總，不是基金會自己的異常。統一編號：來源財報資料不含統編，欄位留空，不猜測。' +
    (has115 ? '<br>115 年的國家審計資料（national_audit_parsed_rows）只有財政部全國賦稅收入彙總與 2 份專案審計報告，屬彙總資料，不含企業或基金會名稱；下表的 115 年企業列來自公開資訊觀測站財報（至 115 年 Q3）。' : '') +
    '<br>若要加入基金會或統編：可免費取得的公開來源有 ①內政部／教育部等目的事業主管機關公告的財團法人名冊與年度報告書（各部會網站，多為 PDF／CSV，格式不一）；②財政部「財政統計資料庫／全國營業登記資料集」（政府資料開放平臺 data.gov.tw，含統一編號、名稱，不含財務）；③TWSE／TPEX OpenAPI t187ap03_L／_O 上市櫃公司基本資料（含統一編號）。這些都免費，但需另行匯入並做名稱／統編比對，尚未做。</p>';
}

export function renderEntityHtml(rows, years, shown = 100) {
  const head = '<h4>企業單筆異常（一家企業一個指標一列，依嚴重度排序）</h4><p class="thbs-note">' + esc(LABEL) + '。資料：MOPS 公開財報，金額單位千元；個別納稅人申報資料依稅捐稽徵法第 33 條保密，不使用。</p>' + entityNotice(years);
  if (!rows.length) return head + '<p>所選年度（' + esc((years || []).join('、')) + ' 年）沒有企業層級的異常旗標；可能是該年度財報尚未涵蓋。未用其他年度或假資料補。</p>';
  const cnt = { high: 0, medium: 0, low: 0 }; for (const r of rows) cnt[r.severity] = (cnt[r.severity] || 0) + 1;
  const body = rows.slice(0, shown).map((r) => '<tr><td>' + esc(r.severity_zh) + '</td><td>' + esc(r.entity_name) + '<br><span class="thbs-meta">' + esc(r.entity_type) + '｜' + esc(r.entity_code) + '｜' + esc(r.market) + '・' + esc(r.industry) + '｜統編：—</span></td><td>' + esc(r.roc_year) + ' 年 Q' + r.quarter + '</td><td>' + esc(r.indicator) + '</td><td>' + fmt(r.value) + '</td><td>' + fmt(r.baseline) + '</td><td>' + fmt(r.difference) + (r.pct === null ? '' : '<br>' + (r.pct >= 0 ? '+' : '') + r.pct.toFixed(1) + '%') + '</td><td>' + esc(r.rule) + '：' + esc(r.threshold) + '</td><td><a class="thbs-link" href="' + esc(r.source_url) + '" target="_blank" rel="noopener">財報</a><br><span class="thbs-meta">' + esc(r.source_row) + '</span></td></tr>').join('');
  return head + '<p id="thbs-entity-count">共 ' + rows.length + ' 筆（高 ' + cnt.high + '／中 ' + cnt.medium + '／低 ' + cnt.low + '），畫面列出前 ' + Math.min(shown, rows.length) + ' 筆；完整清單請按「匯出稅收異常線索 CSV」。</p>' +
    '<button type="button" class="thbs-btn" id="thbs-entity-csv">匯出稅收異常線索 CSV</button>' +
    (rows.length > shown ? ' <button type="button" class="thbs-btn" id="thbs-entity-more">再顯示 100 筆</button>' : '') +
    '<div style="overflow-x:auto"><table class="thbs-table"><thead><tr><th>嚴重度</th><th>企業（名稱／類型／代號）</th><th>期間</th><th>異常指標</th><th>數值</th><th>基準</th><th>差額</th><th>門檻（規則）</th><th>來源</th></tr></thead><tbody>' + body + '</tbody></table></div>';
}
