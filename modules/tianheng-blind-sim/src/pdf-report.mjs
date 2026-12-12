/**
 * 17-chapter A4 HTML used by HeadlessChrome print-to-PDF.
 * Layout, section order, headings, table styling and cover must match
 * modules/tianheng-blind-sim/tools/pdf_report.py / user-format-template.pdf.
 */
import { RISK_FORMULA_ZH } from './risk-index.mjs';

export const REPORT_TITLE = '天衡 AI × 審計部 AI 雙盲模擬報告';
export const STAMP_TEXT = '測試模型／示範資料・非正式審計結果・不得視為雙 AI 比對已完成';
export const OFFICIAL_PAGE_URL = 'https://m9wmtcb782-arch.github.io/AIVAULT/ai-tax-jarvis-command.html';

const CLASS_LABEL = {
  both: '雙方共同發現',
  tianheng_only: '只有天衡發現',
  nao_only: '只有審計部 AI 發現',
  conflict: '結論相反或不一致',
  insufficient: '證據不足或無法比對'
};
const RISK_LABEL = { low: '低', medium: '中', high: '高', critical: '重大' };

/** [113, 113] → '113'；[111, 112] → '111–112'。 */
export function yearRange(a) {
  const v = [...new Set(a || [])];
  return v.join('–');
}

export function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function short(text, n = 200) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

function pct(v) {
  return v == null ? '—' : (v * 100).toFixed(1) + '%';
}

export function table(headers, rows) {
  const thead = headers.map((h) => '<th>' + esc(h) + '</th>').join('');
  const body = (rows || []).map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('');
  return '<table><thead><tr>' + thead + '</tr></thead><tbody>' + body + '</tbody></table>';
}

export function bars(findings) {
  const counts = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const f of findings || []) {
    if (counts[f.risk_level] != null) counts[f.risk_level]++;
    else counts.low = counts.low; // ignore unknown in height max only
  }
  const order = [['low', '低'], ['medium', '中'], ['high', '高'], ['critical', '重大']];
  let mx = 1;
  for (const [k] of order) if (counts[k] > mx) mx = counts[k];
  const parts = order.map(([key, lab]) => {
    const v = counts[key] || 0;
    const h = Math.round(140 * v / mx);
    return '<div class="bar"><div class="col" style="height:' + h + 'px"></div><div class="lab">' + lab + '<br>' + v + '</div></div>';
  });
  return '<div class="chart"><div class="caption">天衡風險分級件數（不是處分統計）</div><div class="bars">' + parts.join('') + '</div></div>';
}

function narrativesHtml(findings, limit = 12) {
  const parts = [];
  for (const f of (findings || []).slice(0, limit)) {
    const narr = f.narrative || f.explanation || '';
    if (!narr) continue;
    const title = esc(f.title || f.subject_key);
    parts.push("<h3 style='font-size:12px;margin:10px 0 4px'>" + title + '</h3><p>' + esc(narr) + '</p>');
  }
  const more = (findings || []).length > limit
    ? '<p class="note">問題敘述共 ' + findings.length + ' 則，這裡列示前 ' + limit + ' 則，以免報告過長。</p>'
    : '';
  return parts.length ? more + parts.join('') : '<p>（本報告沒有引擎產生的問題敘述）</p>';
}

function integrityBlock(report) {
  const list = report.integrity_findings || [];
  if (!list.length) {
    return '<p>表內數字檢核（決算＋修正＝審定、合計與明細、跨表同一科目）：本批以本次匯入列重新加減後，沒有發現表內數字不符。此為實際重算結果，不是預先寫死的結論。</p>';
  }
  const rows = list.slice(0, 10).map((f) => [
    f.subject_key || f.title,
    (f.table_title || '') + (f.page_ref ? '／' + f.page_ref : ''),
    f.reported_value,
    f.computed_value,
    f.difference,
    short(f.explanation || f.narrative, 160)
  ]);
  return '<p>表內數字檢核共發現 ' + list.length + ' 件不符（研究議題，非違法結論）。下表列示前 ' + Math.min(10, list.length) + ' 件，其餘只計入危險指數。</p>' +
    table(['標的', '表／頁', '表列數', '重算數', '差額', '說明'], rows);
}

function riskIndexBlock(report) {
  const ri = report.risk_index || {};
  const g = ri.value == null ? '—' : ri.value;
  const n = ri.n == null ? 0 : ri.n;
  const note = ri.note || '';
  return '<p>表內數字檢核整體危險指數 G＝' + esc(g) + '（N＝' + esc(n) + '）。' + esc(note) + '</p>' +
    '<p class="note">計算公式：' + esc(ri.formula || RISK_FORMULA_ZH) + '</p>';
}

export const DISCLAIMER_ITEM_6 =
  '六、本次運算列來自第一基地後端已匯入的公開審計解析資料庫；本 PDF 依本頁本次執行結果產生，正式網址為 ' +
  OFFICIAL_PAGE_URL +
  '。本檔僅供驗證，每頁均標示測試／示範，不構成正式審計結果。';

export function reportCss() {
  return `@page {
    size: A4;
    margin: 20mm 16mm 18mm 16mm;
    @top-center {
      content: "AIVAULT 第一基地｜天衡 AI × 審計部 AI 雙盲模擬報告";
      font-family: "Noto Sans CJK TC", "PingFang TC", "Heiti TC", sans-serif;
      font-size: 9px;
      color: #0a1628;
    }
    @bottom-left {
      content: "報告編號 " var(--report-no) " ｜ SHA-256 " var(--sha-short) "…";
      font-family: "Noto Sans CJK TC", "PingFang TC", "Heiti TC", sans-serif;
      font-size: 8px;
      color: #334;
    }
    @bottom-right {
      content: "第 " counter(page) " 頁";
      font-family: "Noto Sans CJK TC", "PingFang TC", "Heiti TC", sans-serif;
      font-size: 8px;
      color: #334;
    }
  }
  html, body { background: #ffffff !important; color: #112233 !important; }
  body { font-family: "Noto Sans CJK TC", "PingFang TC", "Heiti TC", "Noto Serif CJK TC", sans-serif; font-size: 10.5px; line-height: 1.55; margin: 0; padding: 0; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  h1 { font-size: 22px; text-align: center; color: #0a1628; margin: 24px 0 8px; }
  h2 { font-size: 14px; color: #0a1628; border-bottom: 1.5px solid #0d4f6b; padding-bottom: 3px; margin: 18px 0 8px; page-break-after: avoid; }
  .sub { text-align: center; color: #0d4f6b; }
  .cover { page-break-after: always; padding-top: 28mm; }
  table { border-collapse: collapse; width: 100%; margin: 6px 0 12px; font-size: 9px; background: #ffffff; }
  th, td { border: 0.4px solid #1a3a5c; padding: 3px 5px; vertical-align: top; word-break: break-word; background: #ffffff; color: #112233; }
  th { background: #0d4f6b; color: #ffffff; text-align: left; }
  tr:nth-child(even) td { background: #e8eef5; }
  .warn { background: #fff6e0; border: 1px solid #c9a227; padding: 6px 8px; color: #6a4b00; }
  .note, .foot { font-size: 8.5px; color: #334455; }
  .chart { margin: 8px 0 14px; }
  .caption { font-weight: bold; margin-bottom: 6px; }
  .bars { display: flex; align-items: flex-end; gap: 18px; height: 170px; padding: 8px 12px 0; border: 0.5px solid #1a3a5c; background: #f4f7fb; }
  .bar { width: 48px; text-align: center; }
  .col { background: #0d4f6b; width: 32px; margin: 0 auto; }
  .lab { font-size: 9px; margin-top: 4px; }
  p { margin: 0 0 7px; }
  .stamp { position: fixed; top: 0; left: 0; right: 0; text-align: center; font-size: 8px; font-weight: 700; color: #8e1b10; background: #fff4d6; border-bottom: 1px solid #d68910; padding: 2px 4px; z-index: 999; }
  .toolbar { position: relative; margin: 22px 12px 8px; padding: 10px 12px; background: #f4f7fb; border: 1px solid #0d4f6b; color: #0a1628; }
  .toolbar button { font-size: 16px; padding: 8px 16px; background: #0d4f6b; color: #ffffff; border: 0; border-radius: 4px; }
  @media print {
    html, body { background: #ffffff !important; color: #112233 !important; }
    .toolbar, .no-print { display: none !important; }
  }`;
}


function legalAnalysisHtml(analysis) {
  if (!analysis) {
    return '<p class="warn">本次報告未附法律分析資料。法律解釋功能尚未接入本次執行流程。</p>';
  }
  const laws = analysis.legal_sources || [];
  const facts = analysis.facts || [];
  const evidence = analysis.evidence || [];
  const cases = analysis.case_sources || [];
  const elements = analysis.syllogism?.application || [];
  const gaps = analysis.review_gaps || {};
  const lawRows = laws.map((x) => [
    x.title, x.article, x.version,
    x.effective_from || '—',
    x.official_url || '未提供官方網址',
    x.text || '未提供條文原文'
  ]);
  const factRows = facts.map((x) => [
    x.id, x.statement, x.status,
    (x.evidence_ids || []).join('、') || '未連結證據'
  ]);
  const evidenceRows = evidence.map((x) => [
    x.id, x.title, x.status, x.source_url || '未提供網址',
    x.sha256 || '未提供指紋', x.page_or_location || '—'
  ]);
  const elementRows = elements.map((x) => [
    x.article, x.element, (x.fact_ids || []).join('、') || '—',
    (x.evidence_ids || []).join('、') || '—', x.status
  ]);
  const caseRows = cases.map((x) => [
    x.court, x.case_number, x.date, x.title,
    x.official_url || '未提供官方網址', x.status
  ]);
  const interpretationRows = (analysis.interpretation || []).map((x) => [
    x.method, x.position, (x.source_ids || []).join('、'), x.status
  ]);
  const counterRows = (analysis.counter_arguments || []).map((x) => [
    x.position, (x.source_ids || []).join('、'), x.status
  ]);
  const gapRows = [
    ['法規來源缺漏', JSON.stringify(gaps.incomplete_law_sources || [])],
    ['事實缺少證據連結', (gaps.facts_without_linked_evidence || []).join('、') || '無'],
    ['未完成涵攝要件', JSON.stringify(gaps.unresolved_elements || [])],
    ['裁判缺少官方來源', String(gaps.cases_without_official_trace || 0)]
  ];
  return '<p class="warn">法律分析狀態：' + esc(analysis.status) +
    '。結論：' + esc(analysis.conclusion || 'NOT_DETERMINED') +
    '。本章是法律工作底稿，不是正式法律意見或違法認定。</p>' +
    '<p><strong>法律問題：</strong>' + esc(analysis.question || '未提供') + '</p>' +
    '<p><strong>引擎狀態：</strong>' + esc((analysis.engine || {}).version || '—') +
    '；模型狀態：' + esc((analysis.engine || {}).model_status || 'BLOCKED') + '</p>' +
    '<h3>法規原文及版本</h3>' + (lawRows.length ? table(
      ['法規', '條次', '版本', '生效日', '官方來源', '原文'], lawRows
    ) : '<p>未提供經核驗的法規原文、版本及官方網址，因此不得產生法條解釋結論。</p>') +
    '<h3>事實與證據對照</h3>' + (factRows.length ? table(
      ['事實編號', '事實敘述', '狀態', '證據編號'], factRows
    ) : '<p>尚未輸入可供涵攝的具體事實。</p>') +
    (evidenceRows.length ? table(['證據編號', '名稱', '狀態', '來源網址', 'SHA-256', '頁碼／位置'], evidenceRows) : '<p>尚未提供證據。</p>') +
    '<h3>法律解釋方法</h3>' + (interpretationRows.length ? table(
      ['方法', '解釋主張', '來源編號', '狀態'], interpretationRows
    ) : '<p>文義、體系、歷史及目的解釋均待依官方法規、立法資料及可查證來源建立；目前不自動補寫。</p>') +
    '<h3>法律演繹及構成要件涵攝</h3>' +
    '<p><strong>法律大前提：</strong>' + esc((analysis.syllogism || {}).major_premise || '待建立') + '</p>' +
    '<p><strong>事實小前提：</strong>' + esc((analysis.syllogism || {}).minor_premise || '待建立') + '</p>' +
    (elementRows.length ? table(['條次', '構成要件', '事實編號', '證據編號', '審查狀態'], elementRows) : '<p>尚未建立可核驗的構成要件與事實證據連結。</p>') +
    '<p><strong>法律效果：</strong>' + esc((analysis.syllogism || {}).legal_effect || '尚未判定') + '</p>' +
    '<h3>裁判及反方論證</h3>' + (caseRows.length ? table(
      ['法院', '案號', '日期', '標題', '官方來源', '狀態'], caseRows
    ) : '<p>尚未提供可核驗的司法裁判。</p>') +
    (counterRows.length ? table(['反方主張', '來源編號', '狀態'], counterRows) : '<p>尚未提供有來源支持的反方論證。</p>') +
    '<h3>證據缺口與人工覆核</h3>' + table(['項目', '待處理事項'], gapRows) +
    '<p class="warn">' + esc(analysis.conclusion_note || '不得以本工作底稿代替人工法律判斷。') + '</p>';
}

export function buildReportHtml(report) {
  const sha = report.sha256 || '（尚未計算）';
  const reportNo = report.report_no || ('TH-BLIND-' + String(sha).slice(0, 12).toUpperCase());
  const findings = report.tianheng_findings || [];
  const cmpRows = report.comparison || [];
  const metrics = report.metrics || {};
  const sources = report.sources || [];
  const naoCases = cmpRows.map((r) => r.nao).filter(Boolean);
  const fixtureBanner = report.nao_is_test_fixture
    ? '<p class="warn">審計部 AI 側本輪使用「測試模型」（TEST_FIXTURE），不是審計部真實模擬結果，也不是審計成果。</p>'
    : '';

  const srcPreview = sources.slice(0, 12);
  const srcNote = sources.length > 12
    ? '<p class="note">本次共 ' + sources.length + ' 個來源，下表列示前 12 個，其餘只計入筆數與指紋統計。</p>'
    : (sources.length ? '<p class="note">本次共 ' + sources.length + ' 個來源。</p>' : '');
  const srcTable = srcNote + table(
    ['資料名稱', '機關', '期間', '官方頁面'],
    srcPreview.map((s) => [s.title || s.source_id, s.agency, s.period, s.dataset_page || s.official_url])
  );
  const shaTable = (sources.length > 12 ? '<p class="note">完整來源共 ' + sources.length + ' 筆，下表列示前 12 筆指紋。</p>' : '') + table(
    ['來源識別', 'SHA-256', '筆數'],
    srcPreview.map((s) => [s.source_id, s.content_sha256, s.record_count])
  );
  const thTable = findings.length
    ? '<p class="note">共 ' + findings.length + ' 件，下表列示前 ' + Math.min(20, findings.length) + ' 件；完整敘述見下方摘要，不以原始列全數傾印。</p>' + table(
      ['標的', '維度', '風險', '摘要'],
      findings.slice(0, 20).map((f) => [
        f.subject_key,
        f.dimension,
        RISK_LABEL[f.risk_level] || f.risk_level,
        short(f.title || f.rationale_summary, 80)
      ])
    )
    : '<p>（無）</p>';

  function classTable(cls) {
    const rows = cmpRows.filter((r) => r.class === cls);
    if (!rows.length) return '<p>共 0 件。下表至多列示 30 件。</p><p>（本類為空）</p>';
    return '<p>共 ' + rows.length + ' 件。下表列示前 ' + Math.min(12, rows.length) + ' 件。</p>' +
      table(['標的', '說明'], rows.slice(0, 12).map((r) => [r.subject_key, r.reason]));
  }

  const majors = findings.filter((f) => f.risk_level === 'high' || f.risk_level === 'critical');
  const evRows = [];
  for (const f of majors.slice(0, 10)) {
    const ev = (f.evidence || []).map((e) => ((e.source_id || '') + ' ' + (e.dataset_page || '')).trim()).join('；');
    evRows.push([f.subject_key, short(((f.facts && f.facts[0]) || '') + ' ' + ev, 180)]);
  }
  const recRows = [];
  for (const f of findings) {
    for (const r of f.recommendations || []) recRows.push([f.subject_key, r]);
  }
  const allLog = (report.operation_log || []).map((e) => [
    e.at, e.action, short((e.version || '') + ' ' + String(e.detail || ''), 80)
  ]);
  const logRows = allLog.slice(0, 12);
  const miss = metrics.miss_rate || {};
  const fp = metrics.false_positive_rate || {};

  // Chrome @page bottom-left cannot read CSS variables reliably; bake values like the Python template.
  const css = reportCss()
    .replace('var(--report-no)', reportNo)
    .replace('var(--sha-short)', String(sha).slice(0, 16));

  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<title>${esc(REPORT_TITLE)}</title>
<style>
${css}
</style>
</head>
<body>
<div class="stamp">${esc(STAMP_TEXT)}</div>
<div class="toolbar no-print">
  <p>這是淺色專案報告（文字＋表格），不是指揮中心操作畫面。請在本頁點「列印／儲存為 PDF」，於對話框選擇儲存或列印。請勿列印原本的深色網頁。</p>
  <button type="button" onclick="window.print()">列印／儲存為 PDF</button>
</div>
<section class="cover">
  <p class="sub">AIVAULT 第一基地　National Audit Public Dataset Repository</p>
  <h1>天衡 AI × 審計部 AI<br>雙盲審計模擬與交叉驗證報告</h1>
  <p class="sub">報告編號：${esc(reportNo)}</p>
  <p class="sub">生成時間：${esc(report.generated_at)}</p>
  <p class="sub">執行指紋 SHA-256：${esc(sha)}</p>
  <p class="sub">天衡引擎：${esc((report.engine || {}).name)} ${esc((report.engine || {}).version)}</p>
  <p class="sub">模型狀態：${esc((report.engine || {}).model_status)}　${esc((report.engine || {}).model_note)}</p>
  ${fixtureBanner}
  <p class="warn">本報告僅供第一基地內部驗證。AI 對異常與風險的判斷不構成違法認定，亦不能取代審計人員或主管機關的正式審核。</p>
</section>

<h2>一、封面、報告編號、生成時間</h2>
<p>本頁前述封面已載明報告編號、生成時間與 SHA-256 指紋。全文頁碼見頁尾。</p>

<h2>二、目的與範圍</h2>
<p>本報告驗證「天衡獨立讀取真實公開財稅與審計資料並完成推理，推理完成前無法讀取審計部 AI 結論，其後再依八個維度交叉比對」之流程。範圍限於本次已匯入、已封存 SHA-256 的公開資料版本，不進入政府內部系統，也不使用付費 API。</p>

<h2>三、資料來源、年度、網址</h2>
<p>以下來源均為本次實際下載或由官方目錄匯入的資料，網址可回溯至原發布機關。</p>
${srcTable}
<p class="foot">來源註腳：財政部與主計總處資料依政府資料開放授權條款第1版（https://data.gov.tw/license）使用，須顯名原提供機關。審計部公務統計與審核報告依各該公開頁之條件使用。</p>

<h2>四、原始檔清單與 SHA-256</h2>
<p>原始檔存放於 data/national-audit/raw，解析結果在 parsed。下表為本次模擬實際使用的內容指紋。</p>
${shaTable}

<h2>五、天衡的結果</h2>
<p>天衡以確定性規則引擎獨立完成推理，共提出 ${findings.length} 件結果。大型模型推理狀態為 BLOCKED，未呼叫付費服務。</p>
${thTable}
${integrityBlock(report)}
<p>以下為引擎依實際數字產生的問題敘述（研究議題，非違法結論）。</p>
${narrativesHtml(findings)}

<h2>六、審計部 AI 的結果</h2>
${fixtureBanner}
<p>本側案件數：${naoCases.length}。來源標記：${esc(report.nao_origin || '未提供')}。匯入後原樣封存，未被覆寫。</p>

<h2>七、交叉比對結果</h2>
<p>可比對案件 ${esc(metrics.comparable_count)} 件。共同發現率 ${pct(metrics.joint_discovery_rate)}；風險分級一致率 ${pct(metrics.risk_level_agreement_rate)}；證據完整率 ${pct(metrics.evidence_completeness_rate)}。天衡獨立發現 ${esc(metrics.tianheng_independent_count)} 件，審計部 AI 側獨立發現 ${esc(metrics.nao_independent_count)} 件，結論相反 ${esc(metrics.conflict_count)} 件，證據不足 ${esc(metrics.insufficient_count)} 件。</p>
<p class="note">${esc(metrics.note)}</p>

<h2>八、雙方共同發現</h2>
${classTable('both')}

<h2>九、只有天衡發現</h2>
${classTable('tianheng_only')}

<h2>十、只有審計部 AI 發現</h2>
${classTable('nao_only')}

<h2>十一、重大差異</h2>
${classTable('conflict')}

<h2>十二、漏查、誤判與資料不足</h2>
<p>漏查率：${esc(miss.status || 'BLOCKED')}。${esc(miss.reason)}</p>
<p>誤判率：${esc(fp.status || 'BLOCKED')}。${esc(fp.reason)}</p>
<p>資料不足或無法比對：${esc(metrics.insufficient_count)} 件。沒有人工覆核基準時，漏查率與誤判率依法標示為 BLOCKED，不以模擬數字填補。</p>

<h2>十三、風險分級圖表</h2>
<p>下圖僅統計天衡獨立推理的風險分級件數，不是審計處分統計。</p>
${bars(findings)}
${riskIndexBlock(report)}

<h2>十四、重大案件的證據與引用</h2>
<p>以下列出天衡評為「高」或「重大」的案件及其官方來源。</p>
${evRows.length ? table(['標的', '證據與引用'], evRows) : '<p>（無）</p>'}

<h2>十五、改善建議與人工覆核清單</h2>
<p>下列建議僅供人工覆核，AI 不得自動結案或消除雙方分歧。</p>
${recRows.length ? (recRows.length > 12 ? '<p class="note">共 ' + recRows.length + ' 則建議，下表列示前 12 則。</p>' : '') + table(['標的', '改善建議（待人工覆核）'], recRows.slice(0, 12)) : '<p>（無）</p>'}

<h2>十六、模型版本、參數、執行紀錄</h2>
<p>治理規則版本：${esc((report.governance || {}).version)}。推理引擎不得將異常判定為違法，也不得把資料送到未授權的外部服務。</p>
${report.weights ? '<p>權重模式：' + esc(({ fixed: '固定', mutable: '變動', on_demand: '應需求變動', recall_priority: '抓出問題優先（使用者選擇）' })[report.weights.mode] || report.weights.mode) + '；權重版本 SHA-256：' + esc(report.weights.version_sha256) + (report.weights.overlay ? '；疊加層：' + esc(report.weights.overlay.id) : '') + '。選擇理由：' + esc(report.weights.reason) + '</p>' + (report.weights.tradeoff ? '<p><strong>' + esc(report.weights.tradeoff) + '</strong>。' + esc(report.weights.measured_summary || '') + '</p>' : '') : ''}
${report.monthly_ranking ? (function (mr) {
  const g = mr.gate || {};
  const head = '<p><strong>按月年中預警排序（' + esc(mr.label) + '）</strong></p>' +
    '<p>資料截至：' + esc(mr.as_of || '—') + '；狀態：' + esc(mr.status) + (mr.reason ? '（' + esc(mr.reason) + '）' : '') + '；模型權重版本 SHA-256：' + esc(mr.model_version_sha256) + '；權重檔 SHA-256：' + esc(mr.artifact_sha256) + '。</p>' +
    '<p>閘門證據：' + esc(g.decision === 'adjust' ? '通過驗證閘門、採用' : '未通過') + '；驗證 ' + esc(yearRange(g.validation_years)) + ' 年 AUC ' + esc(g.validation_auc) + '（固定步調規則 ' + esc(g.fixed_pace_rule_validation_auc) + '，校正區間 [' + esc((g.validation_diff_ci || []).join(', ')) + ']）；決定後測試 ' + esc(yearRange(g.test_years)) + ' 年 AUC ' + esc(g.test_auc_after_decision) + '（固定 ' + esc(g.fixed_pace_rule_test_auc) + '，區間 [' + esc((g.test_diff_ci95 || []).join(', ')) + ']）。' + esc(g.limitation || '') + '</p>';
  const rows = (mr.items || []).slice(0, 15).map(function (x) { return [String(x.rank), x.item + (x.is_aggregate ? '（合計列）' : ''), (Math.round(x.p * 1000) / 10) + '%', x.pace_achievement_pct + '%', 'MODEL_PREDICTION']; });
  return head + (rows.length ? table(['排名', '稅目', '模型分數', '步調推估全年達成率', '標示'], rows) : '');
})(report.monthly_ranking) : ''}
${allLog.length ? (allLog.length > 12 ? '<p class="note">共 ' + allLog.length + ' 筆執行紀錄，下表列示前 12 筆。</p>' : '') + table(['時間', '動作', '版本／細節'], logRows) : '<p>（無執行紀錄）</p>'}

<h2>十七、限制與免責聲明</h2>
<p>一、本報告使用已公開資料與測試模型夾具，不能代表審計部、財政部、主計總處或任何政府機關的立場。</p>
<p>二、審計部 AI 真實模擬結果目前沒有公開或授權管道。凡標示「測試模型」的內容只用於驗證程式，不是審計成果。</p>
<p>三、天衡第一期使用規則引擎；免費專用模型尚未接線。不得把規則輸出稱為已部署的大型模型推理。</p>
<p>四、部分官方數字為「億餘元」約數，或年度可能尚未全年完整（例如 115 年）。跨資料集不得在口徑未對齊時直接加總。</p>
<p>五、AI 發現的異常、風險分級與改善建議都必須經過人工覆核。系統不會把異常自動寫成違法，也不會自動消除雙方重大分歧。</p>
<p>${esc(DISCLAIMER_ITEM_6)}</p>

<h2>十八、法律問題、法規來源與法律涵攝工作底稿</h2>
${legalAnalysisHtml(report.legal_analysis)}
</body>
</html>
`;
}

export { CLASS_LABEL, RISK_LABEL };
