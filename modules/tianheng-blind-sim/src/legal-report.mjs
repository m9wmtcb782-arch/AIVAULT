/**
 * 天衡第二階段｜法律分析彙整與報告第18–25章。
 * 依實際引擎輸出組成章節；未取得官方來源者顯示 NOT VERIFIED，不以預設文字冒充。
 */
import { articleRecord, findArticle, sourceRef, NOT_VERIFIED } from './legal-source.mjs';
import { interpretArticle } from './legal-interpretation.mjs';
import { subsume } from './legal-subsumption.mjs';
import { ELEMENT_MAPS, TEST_ARTICLES } from './legal-elements.mjs';
import { analyzeAuditLiability, ARTICLE10_SCENARIOS } from './audit-liability.mjs';

export const LEGAL_CHAPTERS = [
  ['十八', '異常事實與法律問題整理'], ['十九', '適用法規及法條沿革'], ['二十', '法律解釋與學說見解'], ['二十一', '法律演繹及構成要件涵攝'],
  ['二十二', '司法裁判及相關解釋'], ['二十三', '審計職權與程序合法性'], ['二十四', 'AI 分析錯誤及責任歸屬'], ['二十五', '法律意見、證據缺口及人工覆核']
];

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const table = (h, rows) => '<table><thead><tr>' + h.map((x) => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' + rows.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';

/** 每條測試條文的兩個測試情境（明確標示為測試情境，非真實案件）：(a) 書證查證支持全部前提要件；(b) 僅有資料異常線索。 */
export function articleTestFacts(no) {
  const els = (ELEMENT_MAPS[String(no)] || []).filter((e) => e.type !== 'effect');
  const verified = els.map((e, i) => ({ id: 'T' + no + '-' + (i + 1), statement: '測試情境：已查證書證顯示「' + e.label + '」', evidence: [{ id: 'TE' + no + '-' + (i + 1), kind: 'document', verified_by_human: true, source: '測試情境書證（非真實案件）' }], bears_on: { [e.id]: 'supports' } }));
  const anomaly = els.slice(0, 1).map((e) => ({ id: 'TA' + no, statement: '測試情境：僅有資料異常（例如表內數字不符）', evidence: [{ id: 'TAE' + no, kind: 'data_anomaly', source: '天衡異常線索（測試情境）' }], bears_on: { [e.id]: 'supports' } }));
  return { verified, anomaly };
}

/** 由既有天衡發現（tianheng_findings / integrity_findings）整理為法律問題；異常只作為線索。 */
export function anomaliesToQuestions(lawSet, report = {}) {
  const law = lawSet.primary;
  const list = [...(report.integrity_findings || []), ...(report.tianheng_findings || [])].slice(0, 15);
  return list.map((f, i) => ({
    id: 'Q' + (i + 1),
    anomaly: (f.subject_key || f.title || '未命名') + (f.explanation || f.rationale_summary ? '：' + String(f.explanation || f.rationale_summary).slice(0, 80) : ''),
    tier: 'AI 風險線索（未經審計人員查證）',
    legal_question: '是否涉及審計法第67條第1款「違法失職或不當情事之有無」或第2款「預算數之超過或賸餘」，須經查證；資料異常本身不構成違法。',
    refs: [sourceRef(law, '67').ref, sourceRef(law, '65').ref],
    next_step: '依第14、42條查閱原始書表與憑證後，再由審計人員判斷。'
  }));
}

export function buildLegalAnalysis(lawSet, report = {}, now = new Date()) {
  const records = TEST_ARTICLES.map((no) => articleRecord(lawSet, 'audit-act', no, now));
  const interpretations = TEST_ARTICLES.map((no) => interpretArticle(lawSet, no));
  const subsumptions = TEST_ARTICLES.map((no) => {
    const f = articleTestFacts(no);
    return { no, verified_case: subsume(lawSet, no, f.verified), anomaly_only_case: subsume(lawSet, no, f.anomaly), no_fact_case: subsume(lawSet, no, []) };
  });
  const liability = ARTICLE10_SCENARIOS.map((s) => analyzeAuditLiability(lawSet, s));
  return {
    schema: 'aivault.tianheng.legal-analysis.v1',
    generated_at: now.toISOString(),
    engine: '天衡法律推理引擎 v1（確定性規則；未呼叫任何付費或外部模型）',
    laws: Object.values(lawSet.lawsById).map((l) => ({ name: l.name, pcode: l.pcode, url: l.source.law_all_url, fetched_at: l.source.law_all_fetched_at, page_sha256: l.source.law_all_page_sha256, latest_amendment: l.latest_amendment_date })),
    questions: anomaliesToQuestions(lawSet, report),
    records, interpretations, subsumptions, liability,
    judgments: { status: NOT_VERIFIED, items: [], note: '本次未自司法院或全國法規資料庫取得與審計法第10條等條文直接相關之判決或解釋；不列任何未經官方來源確認之判決、解釋或學說。', research_needed: ['司法院法學資料檢索：以「審計法」「審計人員 獨立」檢索判決', '司法院大法官解釋／憲法法庭裁判中涉及審計權者', '審計部函釋與審計實務見解', '學說（教科書、期刊）'] },
    doctrine: { status: NOT_VERIFIED, items: [], note: '學說見解尚未自可追溯來源取得，不予列示。' },
    disclaimer: 'AI 輔助法律分析，非正式審計決定、非違法認定、非責任認定；所有結論須經審計人員覆核並由審計機關依法核定。'
  };
}

const outcomeZh = { elements_supported: '要件均獲支持（待覆核）', elements_not_met: '要件不符合', undetermined: '無法判斷（證據不足）' };
const statusZh = { met: '符合', not_met: '不符合', unproven: '未證明', disputed: '有爭議' };

export function legalChaptersHtml(la) {
  if (!la) return LEGAL_CHAPTERS.map(([n, t]) => '<h2>' + n + '、' + esc(t) + '</h2><p class="warn">本次報告未產生法律分析（' + NOT_VERIFIED + '）。</p>').join('\n');
  const H = (i) => '<h2>' + LEGAL_CHAPTERS[i][0] + '、' + esc(LEGAL_CHAPTERS[i][1]) + '</h2>';
  const out = [];
  out.push('<p class="warn">以下第十八至二十五章由天衡法律推理引擎（確定性規則）於 ' + esc(la.generated_at) + ' 產生。' + esc(la.disclaimer) + '條文原文逐字引自全國法規資料庫，標示「引擎推論」者不是法條原文、不是學說。</p>');
  out.push(H(0));
  out.push(la.questions.length ? '<p>本次天衡發現 ' + la.questions.length + ' 項異常（風險線索），整理為待查法律問題如下。異常不等於違法。</p>' + table(['編號', '異常（AI 風險線索）', '法律問題', '來源編號', '下一步'], la.questions.map((q) => [q.id, q.anomaly, q.legal_question, q.refs.join('、'), q.next_step])) : '<p>本次報告沒有天衡異常輸入；法律問題整理為 0 項（不以預設文字填補）。</p>');
  out.push(H(1));
  out.push(table(['法規', '條號', '官方網址', '抓取時間', '最近修正', '生效日期', '適用期間', '提示'], la.records.map((r) => [r.law_name, r.article_no, r.official_url, r.fetched_at, (r.latest_amendment_date.iso || NOT_VERIFIED), (r.effective_date.value || '') + ' ' + r.effective_date.status, (r.applicable_period.from || NOT_VERIFIED) + '｜' + r.applicable_period.status, r.warnings.map((w) => w.text).join('；') || '無'])));
  const r10 = la.records.find((r) => /第 10 條/.test(r.article_no));
  const r41 = la.records.find((r) => /第 41 條/.test(r.article_no));
  for (const r of [r41, r10].filter(Boolean)) out.push('<p><strong>' + esc(r.law_name + r.article_no) + ' 版本比較：</strong>' + esc(r.history.comparisons.map((c) => c.from + '→' + c.to + '：' + (c.changed ? c.diff.filter((d) => d.type !== 'same').map((d) => (d.type === 'added' ? '＋' : '－') + d.text).join(' ') : '相同')).join('；')) + '。' + esc(r.history.older_text_status) + '</p>');
  out.push(H(2));
  for (const it of la.interpretations.filter((x) => x.status === 'COMPUTED')) {
    out.push('<h3 style="font-size:12px;margin:10px 0 4px">' + esc(it.article) + '</h3><p class="note">法條原文（官方，逐字）：' + esc(it.methods[0].article_text) + '　來源 ' + esc(it.methods[0].article_text_source.ref) + '</p>');
    out.push(table(['方法', '推理過程（引擎推論）', '可能的不同解釋', '限制', '待確認'], it.methods.map((m) => [m.method, m.reasoning.join(' '), m.alternatives.join(' '), m.limits.join(' '), m.to_confirm.join(' ')])));
  }
  out.push('<p class="warn">學說見解：' + esc(la.doctrine.status) + '。' + esc(la.doctrine.note) + '</p>');
  out.push(H(3));
  out.push('<p>每條以三個測試情境執行三段論（測試情境，非真實案件）：A＝書證查證支持、B＝僅資料異常、C＝無事實。</p>');
  out.push(table(['條文', '大前提要件', 'A 結論', 'B 結論', 'C 結論', 'B 要件比對'], la.subsumptions.filter((s) => s.verified_case.status === 'COMPUTED').map((s) => [s.verified_case.article, s.verified_case.major_premise.elements.map((e) => e.label).join('；'), outcomeZh[s.verified_case.conclusion.outcome], outcomeZh[s.anomaly_only_case.conclusion.outcome], outcomeZh[s.no_fact_case.conclusion.outcome], s.anomaly_only_case.element_matching.map((e) => e.label + '：' + statusZh[e.status]).join('；')])));
  out.push(H(4));
  out.push('<p class="warn">司法裁判及相關解釋：' + esc(la.judgments.status) + '。' + esc(la.judgments.note) + '</p>' + table(['尚待人工研究項目'], la.judgments.research_needed.map((x) => [x])));
  const L = la.liability;
  out.push(H(5));
  for (const l of L) out.push('<h3 style="font-size:12px;margin:10px 0 4px">' + esc(l.scenario.title) + '：' + esc(l.ai_role_assessment) + '</h3>' + table(['分析面向', '法律依據', '分析（引擎推論）', '待確認'], l.sections.slice(0, 5).map((s) => [s.title, s.legal_basis.map((b) => b.article + '（' + (b.ref || NOT_VERIFIED) + '）').join('、'), s.findings.join(' '), s.open_questions.join(' ') || '—'])) + '<p>第10條涵攝：' + esc(l.article10_subsumption.conclusion.text) + '；要件：' + esc(l.article10_subsumption.element_matching.map((e) => e.label + '＝' + statusZh[e.status]).join('；')) + '</p>');
  out.push(H(6));
  for (const l of L) out.push('<h3 style="font-size:12px;margin:10px 0 4px">' + esc(l.scenario.title) + '</h3>' + table(['分析面向', '法律依據', '分析（引擎推論）', '待確認'], l.sections.slice(5).map((s) => [s.title, s.legal_basis.map((b) => b.article).join('、'), s.findings.join(' '), s.open_questions.join(' ') || '—'])) + table(['AI 風險線索', '審計人員查證後事實', '依法作成之審計判斷'], [[l.tiers.ai_risk_clues.map((x) => x.text + (x.note ? '（' + x.note + '）' : '')).join('；') || '無', l.tiers.auditor_verified_facts.map((x) => x.text).join('；') || '無', l.tiers.legal_audit_judgments.map((x) => x.text).join('；') || '無（系統不作成審計判斷）']]));
  out.push(H(7));
  const gaps = la.subsumptions.flatMap((s) => (s.anomaly_only_case.unproven_facts || []).map((u) => [s.anomaly_only_case.article, u]));
  out.push('<p>法律意見（引擎草稿，非正式意見）：使用 AI 分析財政資料不預設違法；在情境一（有書面覆核、由審計人員作成結論）下，第10條各要件依輸入事實均獲支持；在情境二（未覆核即採用）下，「獨立行使」要件受反證，須人工查明。資料異常僅屬風險線索，不能單獨證明任何要件。</p>');
  out.push(table(['條文', '證據缺口（僅有異常線索時）'], gaps.slice(0, 30)));
  out.push(table(['人工覆核事項'], [...new Set(L.flatMap((l) => l.article10_subsumption.human_review_items))].map((x) => [x])));
  out.push('<p class="note">法規來源：' + esc(la.laws.map((l) => l.name + ' ' + l.url + '（抓取 ' + l.fetched_at + '，頁面 SHA-256 ' + String(l.page_sha256).slice(0, 16) + '…）').join('；')) + '</p>');
  return out.join('\n');
}

/** 獨立法律報告（不需資料庫）：供本頁「預覽第18–25章」與列印測試使用。 */
export function buildLegalReportHtml(la, css = '') {
  return '<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><title>天衡法律分析（第18–25章）</title><style>' + css + '</style></head><body><div class="stamp">AI 輔助法律分析・非正式審計決定・非違法認定</div><div class="toolbar no-print"><button type="button" onclick="window.print()">列印／儲存為 PDF</button></div><h1>天衡法律分析報告（第十八至二十五章）</h1>' + legalChaptersHtml(la) + '</body></html>';
}
