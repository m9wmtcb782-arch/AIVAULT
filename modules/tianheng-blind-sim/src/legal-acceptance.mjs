/**
 * 九項驗收需求的「實際檢查函式」。每項都重新執行引擎並檢查輸出；結果與使用者勾選無關。
 */
import { articleRecord, traceSource, findArticle } from './legal-source.mjs';
import { interpretArticle } from './legal-interpretation.mjs';
import { subsume } from './legal-subsumption.mjs';
import { ELEMENT_MAPS } from './legal-elements.mjs';
import { buildLegalAnalysis, legalChaptersHtml, LEGAL_CHAPTERS, articleTestFacts } from './legal-report.mjs';

export const ACCEPTANCE_ITEMS = [
  ['law-version', '能辨識法條版本、生效日期及適用範圍'], ['law-text', '能區分法條原文與模型自己的解釋'], ['methods', '能提供文義、體系、歷史及目的解釋'],
  ['syllogism', '能建立法律大前提與事實小前提'], ['subsumption', '能逐項進行構成要件涵攝'], ['counterargument', '能提出相反解釋及不利證據'],
  ['traceability', '能追溯每項法律主張的資料來源'], ['uncertainty', '能指出證據不足及尚待人工判斷事項'], ['report', '能將法律分析匯出至完整審計報告']
];
const FIELDS = ['object', 'article_text', 'method', 'reasoning', 'legal_basis', 'alternatives', 'limits', 'to_confirm'];

export async function runAcceptanceChecks(lawSet, buildFullReport) {
  const law = lawSet.primary;
  const res = {};
  const set = (id, pass, detail, fn) => { res[id] = { id, pass: !!pass, detail, function: fn }; };
  const rec41 = articleRecord(lawSet, 'audit-act', '41');
  set('law-version', rec41.latest_amendment_date.iso && rec41.applicable_period.status === 'VERIFIED_FETCHED' && rec41.effective_date.value && rec41.history.comparisons.some((c) => c.changed),
    '第41條：最近修正 ' + rec41.latest_amendment_date.iso + '；適用起點 ' + rec41.applicable_period.from + '（' + rec41.applicable_period.status + '）；生效 ' + rec41.effective_date.value + '（' + rec41.effective_date.status + '）', 'legal-source.articleRecord');
  const it10 = interpretArticle(lawSet, '10');
  const a10 = findArticle(law, '10');
  const spansOk = Object.entries(ELEMENT_MAPS).every(([no, els]) => els.every((e) => findArticle(law, no).text.includes(e.span)));
  set('law-text', it10.methods.every((m) => m.article_text === a10.text && m.generated_by && !m.reasoning.includes(a10.text)) && spansOk,
    '四種解釋的 article_text 與官方原文逐字相同；推理另列並標示 generated_by；' + Object.keys(ELEMENT_MAPS).length + ' 條要件片段皆為原文子字串＝' + spansOk, 'legal-interpretation.interpretArticle');
  set('methods', it10.methods.map((m) => m.method).join() === '文義解釋,體系解釋,歷史解釋,目的解釋' && it10.methods.every((m) => FIELDS.every((f) => m[f] != null && (!Array.isArray(m[f]) || m[f].length))),
    '第10條輸出：' + it10.methods.map((m) => m.method).join('、') + '，每種含八欄', 'legal-interpretation.interpretArticle');
  const f = articleTestFacts('41');
  const s = subsume(lawSet, '41', f.verified);
  set('syllogism', s.major_premise.norm_text === findArticle(law, '41').text && s.major_premise.elements.length && s.minor_premise.facts.length && s.conclusion.outcome === 'elements_supported' && s.conclusion.is_audit_decision === false,
    '第41條：大前提 ' + s.major_premise.elements.length + ' 要件；小前提 ' + s.minor_premise.facts.length + ' 事實；結論＝' + s.conclusion.text, 'legal-subsumption.subsume');
  const sa = subsume(lawSet, '41', f.anomaly);
  set('subsumption', s.element_matching.length === ELEMENT_MAPS['41'].length && sa.conclusion.outcome !== 'elements_supported' && sa.element_matching[0].status === 'unproven',
    '逐項比對 ' + s.element_matching.length + ' 項；僅資料異常時第一要件＝' + sa.element_matching[0].status + '（不判違法）', 'legal-subsumption.subsume');
  const la = buildLegalAnalysis(lawSet, {});
  const s2 = la.liability.find((l) => l.scenario.id === 'S2');
  set('counterargument', s2.article10_subsumption.counter_arguments.length > 0 && s2.article10_subsumption.unfavourable_evidence.length > 0 && it10.methods.every((m) => m.alternatives.length),
    '情境二反方論證 ' + s2.article10_subsumption.counter_arguments.length + ' 則、不利證據 ' + s2.article10_subsumption.unfavourable_evidence.length + ' 項；四種解釋均列不同解釋', 'legal-subsumption.subsume / audit-liability');
  const refs = [...new Set(it10.methods.flatMap((m) => m.legal_basis).filter((r) => /#/.test(r)))];
  const traced = await Promise.all(refs.map((r) => traceSource(lawSet, r)));
  set('traceability', traced.length > 0 && traced.every((t) => t.ok), '第10條解釋引用之 ' + traced.length + ' 個來源編號全部重算 SHA-256 相符＝' + traced.every((t) => t.ok), 'legal-source.traceSource');
  const s0 = subsume(lawSet, '10', []);
  set('uncertainty', s0.conclusion.outcome === 'undetermined' && s0.human_review_items.length > 0 && s0.unproven_facts.length === ELEMENT_MAPS['10'].length,
    '無事實輸入時結論＝無法判斷；列出 ' + s0.unproven_facts.length + ' 項未證明及 ' + s0.human_review_items.length + ' 項人工判斷', 'legal-subsumption.subsume');
  let html = legalChaptersHtml(la), full = '';
  if (typeof buildFullReport === 'function') full = buildFullReport(la);
  const heads = LEGAL_CHAPTERS.map(([n, t]) => n + '、' + t);
  const posOk = heads.every((h, i) => html.indexOf(h) >= 0 && (i === 0 || html.indexOf(h) > html.indexOf(heads[i - 1])));
  const fullOk = !full || (full.indexOf('十七、限制與免責聲明') >= 0 && full.indexOf('十七、限制與免責聲明') < full.indexOf('十八、異常事實與法律問題整理'));
  set('report', posOk && fullOk && html.length > 5000, '第18–25章依序存在，內容 ' + html.length + ' 字元' + (full ? '；完整報告第17章後接第18章＝' + fullOk : ''), 'legal-report.legalChaptersHtml / pdf-report.buildReportHtml');
  return ACCEPTANCE_ITEMS.map(([id, label]) => ({ label, ...res[id] }));
}
