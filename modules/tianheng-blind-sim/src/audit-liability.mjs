/**
 * 天衡第二階段｜審計責任分析引擎。
 * 嚴格區分：AI 風險線索／審計人員查證後事實／依法作成之審計判斷。
 * 不預設使用 AI 即違法；不把 AI 模型錯誤等同特定人員法律責任；不作成正式審計決定。
 */
import { findArticle, sourceRef, NOT_VERIFIED } from './legal-source.mjs';
import { subsume } from './legal-subsumption.mjs';

const quote = (law, no) => { const a = findArticle(law, no); return a ? { article: law.name + a.label, text: a.text, ref: sourceRef(law, no).ref, url: a.source_url } : { article: '第 ' + no + ' 條', status: NOT_VERIFIED }; };

/** 三層分類：只依輸入資料的 tier/驗證欄位歸類，引擎不會把線索升格為事實或判斷。 */
export function classifyTiers(items = []) {
  const ai_risk_clues = [], auditor_verified_facts = [], legal_audit_judgments = [];
  for (const it of items) {
    if (it.tier === 'judgment' && it.made_by_audit_authority && it.human_signoff) legal_audit_judgments.push(it);
    else if ((it.tier === 'fact' || it.tier === 'judgment') && it.verified_by_auditor) auditor_verified_facts.push({ ...it, tier: 'fact', note: it.tier === 'judgment' ? '缺審計機關簽核，降列為查證事實' : undefined });
    else ai_risk_clues.push({ ...it, tier: 'clue', note: it.tier && it.tier !== 'clue' ? '未經審計人員查證，僅列為風險線索' : undefined });
  }
  return { ai_risk_clues, auditor_verified_facts, legal_audit_judgments };
}

/** 把 AI 使用情境轉為第10條涵攝所需之事實與證據（純規則轉換，可追溯至輸入欄位）。 */
export function scenarioFacts(s) {
  const facts = [];
  facts.push({ id: 'F-subj', statement: '分析由' + (s.actor || '審計人員') + '執行', evidence: [{ id: 'E-assign', kind: s.assignment_record ? 'document' : 'none', verified_by_human: !!s.assignment_record, source: s.assignment_record || NOT_VERIFIED }], bears_on: { 'a10-subj': s.actor === '審計人員' ? 'supports' : 'contradicts' } });
  facts.push({ id: 'F-legal', statement: '資料取得依審計法第14、15、36條等職權規定' + (s.data_access_basis ? '（' + s.data_access_basis + '）' : '（未提供依據）'), evidence: s.data_access_basis ? [{ id: 'E-access', kind: 'document', verified_by_human: true, source: s.data_access_basis }] : [], bears_on: { 'a10-legal': 'supports' } });
  const reviewed = s.human_review && s.human_review.performed && s.human_review.documented;
  const indepEvidence = [];
  if (reviewed) indepEvidence.push({ id: 'E-review', kind: 'document', verified_by_human: true, source: s.human_review.record || '人工覆核紀錄' });
  if (s.final_judgment_by === 'auditor') indepEvidence.push({ id: 'E-sign', kind: 'document', verified_by_human: !!s.signed_workpaper, source: s.signed_workpaper || NOT_VERIFIED });
  if (s.ai_role === 'assist' || s.ai_role === 'replace') indepEvidence.push({ id: 'E-ai', kind: 'ai_output', source: s.ai_tool || 'AI 工具輸出' });
  const indepRel = s.ai_role === 'replace' || s.final_judgment_by === 'ai' || (s.human_review && s.human_review.performed === false) ? 'contradicts' : 'supports';
  facts.push({ id: 'F-indep', statement: indepRel === 'supports' ? 'AI 僅提供線索，結論由審計人員覆核後自行判斷' : 'AI 輸出未經覆核即被採為結論，審計判斷可能未由審計人員獨立形成', evidence: indepEvidence, bears_on: { 'a10-indep': indepRel } });
  if (s.external_interference != null) facts.push({ id: 'F-int', statement: s.external_interference ? '有外部（含工具供應者）對結論之指示或控制' : '未見外部對結論之指示或控制', evidence: s.interference_evidence ? [{ id: 'E-int', kind: 'document', verified_by_human: true, source: s.interference_evidence }] : [], bears_on: { 'a10-noint': s.external_interference ? 'contradicts' : 'supports' } });
  return facts;
}

/**
 * 第10條特別測試＋九項責任分析。
 * scenario：{ id, title, actor, ai_role:'assist'|'replace', ai_tool, data_access_basis, human_review:{performed,documented,record,reviewer},
 *   final_judgment_by:'auditor'|'ai', signed_workpaper, assignment_record, external_interference, ai_error:{occurred,detected_by_review,description}, items:[tier items] }
 */
export function analyzeAuditLiability(lawSet, scenario) {
  const law = lawSet.primary;
  const s = scenario;
  const sub10 = subsume(lawSet, '10', scenarioFacts(s));
  const reviewed = !!(s.human_review && s.human_review.performed && s.human_review.documented);
  const replaced = s.ai_role === 'replace' || s.final_judgment_by === 'ai';
  const tiers = classifyTiers(s.items || []);
  const aiErr = s.ai_error || { occurred: false };
  const section = (key, title, arts, findings, open) => ({ key, title, legal_basis: arts.map((n) => quote(law, n)), findings, open_questions: open });
  const sections = [
    section('powers', '一、審計機關法定職權', ['2', '3'], ['第2條列舉審計職權；第3條規定審計職權由審計機關行使。AI 工具本身並非審計機關，不具審計職權。'], []),
    section('independence', '二、審計人員依法獨立行使職權（第10條）', ['10'], [
      replaced ? '依輸入事實，AI 輸出未經人工覆核即被採為結論：審計判斷是否仍由審計人員獨立形成存有疑義（要件涵攝結果：' + sub10.conclusion.text + '）。這不是違法認定。' : '依輸入事實，AI 僅作輔助，結論由審計人員覆核後自行判斷：未見使用 AI 本身影響獨立行使職權之事實（' + sub10.conclusion.text + '）。',
      '使用 AI 不預設違法；判斷重點在「誰形成審計判斷」與「是否受干涉」。'
    ], ['AI 工具供應者能否影響輸出（模型更新、參數設定）是否構成「干涉」：' + NOT_VERIFIED + '，需人工研究。']),
    section('access', '三、資料調取及查核權限', ['14', '15', '16', '42'], [s.data_access_basis ? '資料取得依據：' + s.data_access_basis + '（輸入資料）。' : '未提供資料取得依據：' + NOT_VERIFIED + '。', '第14至16條、第42條規範查閱、查詢、筆錄、封鎖提取與就地查核；條文未規定 AI 工具，AI 處理之資料應來自上述合法取得之資料。'], ['將受查資料提供給外部 AI 服務是否符合保密規範：' + NOT_VERIFIED + '（相關法規未抓取）。']),
    section('procedure', '四、審計程序合法性', ['41', '43'], ['第41條要求評核內部控制有效程度以決定審核詳簡範圍；第43條要求審核結果報由該管審計機關核定。AI 結果不能取代該核定程序。', s.final_judgment_by === 'auditor' ? '依輸入，結論由審計人員作成並送核：符合「人作成、機關核定」之流程要求（待人工確認）。' : '依輸入，結論未由審計人員作成：未見第43條核定程序之紀錄，須人工確認。'], []),
    section('evidence', '五、證據評價', ['14', '16'], ['AI 輸出與資料異常僅列為風險線索（證據權重 0.5），不得單獨證明任何要件；需以查證後書證（權重 3）支持。', '本案輸入之風險線索 ' + tiers.ai_risk_clues.length + ' 項、查證後事實 ' + tiers.auditor_verified_facts.length + ' 項、依法作成之審計判斷 ' + tiers.legal_audit_judgments.length + ' 項。'], []),
    section('ai-limits', '六、AI 輔助判斷的界限', ['9', '10', '43'], ['第9條：涉及特殊技術事項得諮詢或委託專門技術人員，「其結果仍由原委託之審計機關決定之」。引擎以此作為體系類比（非直接適用）：外部技術協助之結果仍須由審計機關決定。'], ['第9條能否類推適用於 AI 工具：' + NOT_VERIFIED + '，屬引擎推論，需人工判斷。']),
    section('review', '七、人工覆核義務及程序', ['43'], [reviewed ? '有書面人工覆核紀錄：' + (s.human_review.record || '') + '（覆核人：' + (s.human_review.reviewer || NOT_VERIFIED) + '）。' : '缺少書面人工覆核紀錄：AI 結果不得作為審計結論之依據，須補行覆核。'], ['審計部內部覆核作業規定：' + NOT_VERIFIED + '（未取得官方來源）。']),
    section('algo-error', '八、演算法錯誤的影響', ['10', '43'], [aiErr.occurred ? ('發生 AI 錯誤：' + (aiErr.description || '') + '；' + (aiErr.detected_by_review ? '已由人工覆核發現並排除，未進入審計結論。' : '未被覆核發現：受影響之結論須重新查證。')) : '未輸入 AI 錯誤事件。', 'AI 錯誤本身是工具或資料問題，不等於任何特定人員之法律責任。'], []),
    section('liability', '九、機關及相關人員責任的法律分析', ['71', '72'], ['第71、72條規範的是「各機關人員對於財務上行為應負之責任」及受查機關長官、主管人員之損害賠償責任，對象是受查機關人員，不是 AI 工具，也不是因使用 AI 而直接課予審計人員責任。', '審計人員因 AI 錯誤是否負行政、懲戒或賠償責任，審計法本身未規定；公務員服務法、公務員懲戒法、國家賠償法等條文未抓取：' + NOT_VERIFIED + '。本引擎不對任何特定人員作責任判斷。'], ['責任歸屬須由權責機關依法調查，並給予當事人陳述意見機會（相關程序法規 ' + NOT_VERIFIED + '）。'])
  ];
  return {
    status: 'COMPUTED',
    scenario: { id: s.id, title: s.title },
    question: '審計人員使用 AI 分析政府財政資料，是否影響其依法獨立行使職權？',
    ai_role_assessment: replaced ? 'AI 實際取代審計人員判斷（依輸入事實）' : 'AI 為輔助工具（依輸入事實）',
    human_review: { performed: !!(s.human_review && s.human_review.performed), documented: reviewed },
    article10_subsumption: sub10,
    tiers,
    sections,
    presumes_ai_illegal: false,
    equates_ai_error_with_personal_liability: false,
    is_audit_decision: false,
    disclaimer: '本分析為 AI 輔助之法律分析草稿，不是依法作成之審計判斷，也不是違法或責任認定。'
  };
}

/** 第10條測試用兩個事實情境（明確標示為測試情境，不是任何真實案件）。 */
export const ARTICLE10_SCENARIOS = [
  { id: 'S1', title: '測試情境一：AI 輔助＋有書面人工覆核', actor: '審計人員', ai_role: 'assist', ai_tool: '天衡規則引擎（風險線索）', data_access_basis: '審計法第14條查閱之決算書表（測試情境）', human_review: { performed: true, documented: true, record: '覆核工作底稿（測試情境）', reviewer: '覆核審計人員（測試情境）' }, final_judgment_by: 'auditor', signed_workpaper: '簽核工作底稿（測試情境）', assignment_record: '派查紀錄（測試情境）', external_interference: false, interference_evidence: '無外部指示之聲明（測試情境）', ai_error: { occurred: true, detected_by_review: true, description: 'AI 將合計列誤判為異常（測試情境）' }, items: [{ id: 'I1', tier: 'clue', text: 'AI 標示某科目決算＋修正≠審定' }, { id: 'I2', tier: 'fact', verified_by_auditor: true, text: '審計人員核對原始書表，確認差額為四捨五入' }] },
  { id: 'S2', title: '測試情境二：AI 輸出未經覆核即被採用', actor: '審計人員', ai_role: 'replace', ai_tool: '外部 AI 模型（測試情境）', data_access_basis: null, human_review: { performed: false, documented: false }, final_judgment_by: 'ai', signed_workpaper: null, assignment_record: '派查紀錄（測試情境）', external_interference: null, ai_error: { occurred: true, detected_by_review: false, description: 'AI 錯誤未被發現（測試情境）' }, items: [{ id: 'I3', tier: 'judgment', text: 'AI 直接寫成「違失」結論', made_by_audit_authority: false, human_signoff: false }] }
];
