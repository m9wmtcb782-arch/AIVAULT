/**
 * Wave 18：瀏覽器可用的純規則離線引擎組合（給 Bot 04 GitHub Pages 前端：iPhone Safari／桌面 ES Module）。
 * 從本檔出發的整個遞迴相依樹沒有任何 node:* 匯入、沒有 bare specifier、不連網。
 * 所有輸出都是規則式結果：execution_status 預設 RULE_ONLY、verification_status 預設 REQUIRES REVIEW，
 * 附非持牌律師聲明，不提供勝訴率預測。
 */

export * from "./browser-court-fee-estimator.mjs";
export * from "./browser-statutory-periods.mjs";
export * from "./browser-timeline-consistency.mjs";
export {
  computeStatuteTextSha256,
  verifyStatuteSnapshotRecord,
  verifyStatuteSnapshotBundle,
  verifyStatuteSnapshot,
  resolveFeeProcedureStatuteVerification,
  resolvePeriodRuleStatuteVerification,
  FEE_PROCEDURE_STATUTE_ARTICLES,
  PERIOD_STATUTE_ARTICLES,
  PERIOD_TARGET_STATUTE_ARTICLES,
  BOT02_WAVE10_AUDITED_COMMIT,
  BOT02_WAVE11_AUDITED_COMMIT,
  BOT02_WAVE13_AUDITED_COMMIT,
  normalizeArticleNo,
} from "./browser-statute-snapshot-verifier.mjs";
export { sha256Hex, sha256HexSubtle } from "./pure-sha256.mjs";

export * from "../rules/tw-issue-taxonomy.mjs";
export * from "../analysis/contract-redflag-reviewer.mjs";
export * from "../analysis/opponent-brief-analyzer.mjs";
export * from "../simulation/hearing-drill-controller.mjs";
export * from "../templates/document-export-formatter.mjs";
export * from "../templates/tw-legal-documents.mjs";
export * from "../i18n/legal-disclaimers.mjs";

import { estimateTwCourtFees, TW_FEE_PROCEDURES } from "./browser-court-fee-estimator.mjs";
import { calculateTwStatutoryPeriod, calculateTwStatutoryPeriods } from "./browser-statutory-periods.mjs";
import { analyzeTimelineConsistency } from "./browser-timeline-consistency.mjs";
import { verifyStatuteSnapshot } from "./browser-statute-snapshot-verifier.mjs";
import { matchIssueTaxonomy, listIssueTaxonomies } from "../rules/tw-issue-taxonomy.mjs";
import { reviewContractRedFlags } from "../analysis/contract-redflag-reviewer.mjs";
import { analyzeOpponentBrief } from "../analysis/opponent-brief-analyzer.mjs";
import { runHearingDrill, HEARING_DRILL_ROLES } from "../simulation/hearing-drill-controller.mjs";
import { exportLegalDocument } from "../templates/document-export-formatter.mjs";
import { TW_DOCUMENT_TEMPLATES, resolveTemplateId, buildTemplateSections, ATTORNEY_DEMAND_LETTER_NOTICE } from "../templates/tw-legal-documents.mjs";
import { getLegalDisclaimers } from "../i18n/legal-disclaimers.mjs";

export const verifyStatuteSnapshotBrowser = (snapshot) => verifyStatuteSnapshot(snapshot);

export const BROWSER_OFFLINE_BUNDLE_CAPABILITIES = Object.freeze([
  "tw_court_and_execution_fee_estimator_6_procedures",
  "tw_statutory_period_calculator",
  "tw_issue_taxonomy_9_categories",
  "tw_contract_redflag_reviewer_10_categories",
  "timeline_consistency_checker",
  "opponent_brief_rebuttal_analyzer",
  "hearing_drill_4_roles",
  "legal_document_5_types_3_formats_export",
  "legal_disclaimers_5_jurisdictions",
]);

export const BROWSER_OFFLINE_BUNDLE_META = Object.freeze({
  bundle_id: "aivault-ai-lawyer-browser-offline-rule-bundle",
  bundle_version: "wave18",
  browser_safe: true,
  node_builtin_imports: 0,
  external_network_calls: 0,
  default_execution_status: "RULE_ONLY",
  default_verification_status: "REQUIRES REVIEW",
  win_rate_prediction: false,
  capabilities: BROWSER_OFFLINE_BUNDLE_CAPABILITIES,
  fee_procedures: TW_FEE_PROCEDURES,
});

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === "string" ? v : v && typeof v === "object" ? String(v.statement ?? v.description ?? "") : v === undefined || v === null ? "" : String(v));

/**
 * 以 5 種臺灣模板之一建立文件草稿骨架（不執行引擎 11 的引用一致性檢查，因此引用一律標示待查證）。
 */
export function renderLegalDocumentTemplate(input = {}, options = {}) {
  const x = input && typeof input === "object" ? input : {};
  const requested = options.document_type ?? options.documentType ?? x.requested_document_type ?? x.document_type ?? x.template_id ?? null;
  const templateId = resolveTemplateId(typeof requested === "string" ? requested : null);
  const citationsText = "法律依據尚待查證（REQUIRES_VERIFIED_CITATION），本草稿不引用任何未經查證的法條或判決。";
  const facts = list(x.facts).map(text).filter(Boolean);
  const adverse = list(x.adverse_facts ?? x.adverse).map(text).filter(Boolean);
  let sections;
  if (templateId) {
    sections = buildTemplateSections(templateId, {
      input: x,
      facts,
      claims: list(x.claims).map(text).filter(Boolean),
      evidence: list(x.evidence).map(text).filter(Boolean),
      adverse,
      citationsText,
      deadlineBasis: typeof x.deadline_basis === "string" ? x.deadline_basis : undefined,
    });
    sections.push({ key: "adverse_facts", heading: "對當事人不利事項", content: adverse.length ? adverse.map((a, i) => (i + 1) + ". " + a).join("\n") : "（無）", required: true });
  } else {
    sections = [
      { heading: "一、案件概要", content: typeof x.case_summary === "string" ? x.case_summary : "（未提供）" },
      { heading: "二、事實", content: facts.length ? facts.map((f, i) => (i + 1) + ". " + f).join("\n") : "（未提供事實）" },
      { heading: "三、主張", content: list(x.claims).map(text).filter(Boolean).map((c, i) => (i + 1) + ". " + c).join("\n") || "（未提供主張）" },
      { heading: "四、對當事人不利事項", content: adverse.map((a, i) => (i + 1) + ". " + a).join("\n") || "（無）" },
      { heading: "五、法律依據", content: citationsText },
    ];
  }
  const type = templateId ? TW_DOCUMENT_TEMPLATES[templateId].name : (typeof requested === "string" && requested) || "案件分析意見草稿";
  const jurisdiction = options.jurisdiction ?? x.jurisdiction ?? "TW";
  return {
    document_type: type,
    template_id: templateId,
    title: type + "（AI 輔助草稿，待人工覆核）",
    sections,
    source_citations: [],
    jurisdiction,
    jurisdiction_disclaimer_bundle: getLegalDisclaimers(jurisdiction),
    citation_verification_notice: citationsText,
    ...(templateId === "attorney_demand_letter" ? { attorney_letter_notice: ATTORNEY_DEMAND_LETTER_NOTICE, requires_licensed_attorney_signature: true } : {}),
    requires_human_review: true,
    verification_status: "REQUIRES REVIEW",
    execution_status: "RULE_ONLY",
    external_calls: 0,
    win_rate_prediction: null,
  };
}

export function createBrowserOfflineRuleEngine() {
  return Object.freeze({
    meta: BROWSER_OFFLINE_BUNDLE_META,
    estimateCourtFee: (input = {}, options = {}) => estimateTwCourtFees(input, options),
    calculateStatutoryPeriod: (ruleId, dates = {}, opts = {}) => calculateTwStatutoryPeriod(ruleId, dates, opts),
    calculateStatutoryPeriods: (requests = [], opts = {}) => calculateTwStatutoryPeriods(requests, opts),
    classifyIssueTaxonomy: (queryOrCase, options = {}) => matchIssueTaxonomy(queryOrCase, options),
    listIssueTaxonomies: (options = {}) => listIssueTaxonomies(options),
    reviewContractRedFlags: (input = "", options = {}) => reviewContractRedFlags(input, options),
    checkTimelineConsistency: (input = {}, options = {}) => analyzeTimelineConsistency(input, options),
    analyzeOpponentBrief: (input = {}, options = {}) => analyzeOpponentBrief(input, options),
    generateHearingDrill: (input = {}, options = {}) => runHearingDrill(input, options),
    hearingDrillRoles: HEARING_DRILL_ROLES,
    renderLegalDocumentTemplate: (input = {}, options = {}) => renderLegalDocumentTemplate(input, options),
    exportLegalDocument: (doc, options = {}) => exportLegalDocument(doc, options),
    getLegalDisclaimers: (jurisdiction) => getLegalDisclaimers(jurisdiction),
    verifyStatuteSnapshot: (snapshot) => verifyStatuteSnapshot(snapshot),
  });
}
