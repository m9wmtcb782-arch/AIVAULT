/**
 * 天衡第二階段｜法律演繹與涵攝引擎（三段論）。
 * 大前提＝條文（官方原文）＋規則化要件；小前提＝使用者／審計人員輸入之事實與證據；
 * 結論＝各要件是否獲證據支持及可能法律效果。引擎從不輸出「違法」定論，也不作成審計決定。
 */
import { findArticle, sourceRef, NOT_VERIFIED } from './legal-source.mjs';
import { ELEMENT_MAPS, RULE_SOURCE } from './legal-elements.mjs';

/** 證據權重（規則，非機率）：已經人工查證之文件最高；AI 輸出及資料異常僅能作為線索。 */
export const EVIDENCE_WEIGHT = { document_verified: 3, document: 2, testimony_recorded: 2, testimony: 1, ai_output: 0.5, data_anomaly: 0.5, none: 0 };
export const SUPPORT_LABEL = { strong: '強（已查證書證）', moderate: '中', weak: '弱（僅線索）', none: '無' };

function weightOf(ev) {
  let k = ev.kind || 'none';
  if (k === 'document' && ev.verified_by_human) k = 'document_verified';
  if (k === 'testimony' && ev.recorded) k = 'testimony_recorded';
  return EVIDENCE_WEIGHT[k] != null ? EVIDENCE_WEIGHT[k] : 0;
}
function level(score) { return score >= 3 ? 'strong' : score >= 2 ? 'moderate' : score > 0 ? 'weak' : 'none'; }

/**
 * @param lawSet  loadLawSet() 結果
 * @param no      條號
 * @param facts   [{ id, statement, verified_by_auditor?, evidence:[{id,kind,description,source,verified_by_human?}], bears_on:{ elementId:'supports'|'contradicts' } }]
 */
export function subsume(lawSet, no, facts = []) {
  const law = lawSet.primary; const a = findArticle(law, no);
  const elements = ELEMENT_MAPS[String(no)];
  if (!a || !elements) return { status: NOT_VERIFIED, reason: '無官方條文或尚無規則化要件拆解', article: '第 ' + no + ' 條' };
  const ref = sourceRef(law, no).ref;
  const rows = elements.map((el) => {
    const pro = [], con = [];
    for (const f of facts) {
      const rel = (f.bears_on || {})[el.id];
      if (!rel) continue;
      const score = (f.evidence || []).reduce((s, e) => s + weightOf(e), 0);
      const onlyClues = (f.evidence || []).length > 0 && (f.evidence || []).every((e) => e.kind === 'ai_output' || e.kind === 'data_anomaly');
      const item = { fact_id: f.id, statement: f.statement, score, only_clues: onlyClues, evidence: (f.evidence || []).map((e) => ({ id: e.id, kind: e.kind, source: e.source || NOT_VERIFIED, weight: weightOf(e) })) };
      (rel === 'contradicts' ? con : pro).push(item);
    }
    const ps = pro.reduce((s, x) => s + x.score, 0), cs = con.reduce((s, x) => s + x.score, 0);
    let status, why;
    if (!pro.length && !con.length) { status = 'unproven'; why = '沒有任何事實對應本要件'; }
    else if (ps >= 3 && cs === 0) { status = 'met'; why = '支持證據權重 ' + ps + '≥3，且無反證'; }
    else if (cs >= 3 && ps === 0) { status = 'not_met'; why = '反證權重 ' + cs + '≥3，且無支持證據'; }
    else if (ps > 0 && cs > 0) { status = 'disputed'; why = '支持（' + ps + '）與反證（' + cs + '）並存'; }
    else if (pro.length && pro.every((x) => x.only_clues)) { status = 'unproven'; why = '僅有 AI 輸出或資料異常等線索，不能單獨證明要件'; }
    else { status = 'unproven'; why = '證據權重不足（支持 ' + ps + '，反證 ' + cs + '）'; }
    return { element: el, article_span: el.span, span_in_text: a.text.includes(el.span), status, why, support_level: level(ps), favourable: pro, unfavourable: con };
  });
  const unmet = rows.filter((r) => r.status === 'not_met');
  const unproven = rows.filter((r) => r.status === 'unproven' || r.status === 'disputed');
  const effectEls = elements.filter((e) => e.type === 'effect');
  const condRows = rows.filter((r) => r.element.type !== 'effect');
  let outcome;
  if (condRows.some((r) => r.status === 'not_met')) outcome = 'elements_not_met';
  else if (condRows.length && condRows.every((r) => r.status === 'met')) outcome = 'elements_supported';
  else outcome = 'undetermined';
  const OUT = { elements_not_met: '至少一項要件不符合：本條法律效果不發生（依輸入事實）', elements_supported: '各要件均獲證據支持：本條法律效果可能發生（仍須人工覆核，非正式審計決定）', undetermined: '證據不足或有爭議：無法判斷，須補證並由審計人員判斷' };
  const counter = [];
  for (const r of rows) {
    if (r.status === 'met') {
      const weakest = r.favourable.slice().sort((x, y) => x.score - y.score)[0];
      counter.push('反方可主張「' + r.element.label + '」之證據不足：最弱一項為事實 ' + weakest.fact_id + '（權重 ' + weakest.score + '），可質疑其來源或查證程序。');
    }
    for (const c of r.unfavourable) counter.push('不利證據：事實 ' + c.fact_id + '「' + c.statement + '」與要件「' + r.element.label + '」相反。');
    if (r.favourable.some((x) => x.only_clues)) counter.push('「' + r.element.label + '」部分依據僅為 AI 輸出或資料異常，反方可主張其僅屬風險線索，不構成事實證明。');
  }
  if (!counter.length) counter.push('未輸入任何事實，反方可主張全部要件均未證明。');
  return {
    status: 'COMPUTED',
    article: law.name + a.label,
    rule_source: RULE_SOURCE,
    major_premise: { norm_text: a.text, source_ref: ref, url: a.source_url, elements: elements.map((e) => ({ id: e.id, type: e.type, label: e.label, span: e.span })) },
    minor_premise: { facts: facts.map((f) => ({ id: f.id, statement: f.statement, verified_by_auditor: !!f.verified_by_auditor, evidence: f.evidence || [] })) },
    element_matching: rows.map((r) => ({ id: r.element.id, label: r.element.label, type: r.element.type, span: r.article_span, span_in_text: r.span_in_text, status: r.status, why: r.why, support_level: r.support_level, favourable: r.favourable.map((x) => x.fact_id), unfavourable: r.unfavourable.map((x) => x.fact_id) })),
    unmet_elements: unmet.map((r) => r.element.label),
    unproven_facts: unproven.map((r) => r.element.label + '：' + r.why),
    favourable_evidence: rows.flatMap((r) => r.favourable.flatMap((x) => x.evidence.map((e) => e.id + '→' + r.element.id))),
    unfavourable_evidence: rows.flatMap((r) => r.unfavourable.flatMap((x) => x.evidence.map((e) => e.id + '→' + r.element.id))),
    counter_arguments: counter,
    conclusion: { outcome, text: OUT[outcome], legal_effect_spans: effectEls.map((e) => e.span), is_audit_decision: false, is_illegality_finding: false },
    uncertainty: ['要件拆解為' + RULE_SOURCE + '，可能與實務見解不同。', '證據權重為固定規則，不代表法院或審計機關之證據評價。'],
    human_review_items: [...unproven.map((r) => '補證或判斷：' + r.element.label), '由審計人員確認事實認定與法律適用，並由該管審計機關依法核定（審計法第43條）。']
  };
}
