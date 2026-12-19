/**
 * 09 程序、時效及法律風險引擎。
 * 硬性規則：任何程序期限或時效計算都必須附 calculation_basis（計算依據）
 * 與 pending_verification_conditions（待確認條件）。本引擎不自行提供法定期間長度。
 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { calculateStatutoryPeriods, TW_STATUTORY_PERIOD_RULE_IDS } from "../rules/tw-statutory-periods.mjs";
import { checkTwFormulaApplicability } from "../jurisdictions/jurisdiction-registry.mjs";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function addDays(date, days) {
  const d = new Date(date + "T00:00:00.000Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const engine = await defineEngine({
  engineId: "09-procedure-limitation-risk",
  name: "09 程序、時效及法律風險引擎",
  description: "列出程序檢核事項、期限／時效計算與訴訟風險；每項計算都附計算依據與待確認條件，法定期間須依已驗證法源確認。",
  analyze(input, h) {
    const sources = new Map(h.legalSources.map((s) => [s.source_id, s]));
    const kd = input.key_dates || {};
    const calculations = list(input.procedural_deadlines).map((dl, i) => {
      const id = txt(dl && dl.id) || "deadline-" + (i + 1);
      const start = txt(dl && dl.start_date);
      const days = dl && Number.isInteger(dl.period_days) ? dl.period_days : null;
      const basisSrc = dl && dl.basis_source_id ? sources.get(dl.basis_source_id) : null;
      const basisVerified = !!(basisSrc && basisSrc.verification_status === "VERIFIED_LOCAL_DATASET");
      const pending = [];
      if (!DATE.test(start)) pending.push("起算日未提供或格式不正確");
      if (days === null || days <= 0) pending.push("期間長度未提供；須依已驗證法源確認，本引擎不推定天數");
      if (!basisVerified) pending.push("計算依據的法源尚未驗證");
      pending.push("是否有中斷、不完成、扣除在途期間或過渡規定，須人工確認");
      const canCompute = DATE.test(start) && days !== null && days > 0;
      return {
        deadline_id: id,
        label: txt(dl && dl.label) || id,
        kind: (dl && dl.kind) || "other",
        start_date: DATE.test(start) ? start : null,
        period_days: days,
        computed_end_date: canCompute ? addDays(start, days) : null,
        calculation_status: canCompute ? (basisVerified ? "COMPUTED_REQUIRES_REVIEW" : "COMPUTED_FROM_UNVERIFIED_BASIS") : "NOT_COMPUTED_PENDING_VERIFICATION",
        calculation_basis: {
          source_id: basisSrc ? basisSrc.source_id : null,
          basis_description: basisSrc
            ? "呼叫端指定之依據來源 " + basisSrc.source_id + "（" + basisSrc.verification_status + "）"
            : "未提供已驗證的計算依據；期間長度由呼叫端提供或待查證",
          method: "起算日加計期間日數（未處理假日順延與特殊規則）",
        },
        pending_verification_conditions: pending,
        verification_status: basisVerified && canCompute ? "REQUIRES REVIEW" : "NOT VERIFIED",
      };
    });
    if (!calculations.length) {
      calculations.push({
        deadline_id: "deadline-unknown",
        label: "時效／程序期限（尚未提供）",
        kind: "limitation",
        start_date: txt(kd.limitation_start_date) || txt(kd.knowledge_date) || null,
        period_days: null,
        computed_end_date: null,
        calculation_status: "NOT_COMPUTED_PENDING_VERIFICATION",
        calculation_basis: { source_id: null, basis_description: "尚未取得已驗證的時效／期限法源", method: "未計算" },
        pending_verification_conditions: ["確認適用的時效或期限規定及其版本", "確認起算日", "確認是否有中斷或不完成事由"],
        verification_status: "PENDING",
      });
    }
    const checklist = [
      { item: "當事人程序地位", status: txt(input.client_role) ? "PROVIDED" : "MISSING" },
      { item: "管轄法院", status: "REQUIRES_VERIFIED_SOURCE" },
      { item: "法定期間／時效", status: "REQUIRES_VERIFIED_SOURCE", note: "本引擎不自行推定任何期間天數。" },
      { item: "舉證責任分配", status: "REQUIRES_VERIFIED_SOURCE" },
      { item: "證據保全與取得", status: list(input.evidence).some((e) => e.available === false) ? "RISK_EVIDENCE_UNAVAILABLE" : "REQUIRES_REVIEW" },
    ];
    // Wave 3：純規則式臺灣法定期間計算。輸入 statutory_period_requests: [{ rule_id, dates | start_date/knowledge_date/act_date/service_date }]。
    const jurisdictionCheck = checkTwFormulaApplicability(input.jurisdiction);
    const statutory = calculateStatutoryPeriods(list(input.statutory_period_requests), { as_of_date: txt(kd.as_of_date) || undefined, jurisdiction: input.jurisdiction });
    if (jurisdictionCheck.tw_formula_blocked) {
      for (const c of calculations) {
        c.computed_end_date = null;
        c.calculation_status = "BLOCKED_NON_TW_JURISDICTION";
        c.tw_formula_blocked = true;
        c.verification_status = "REQUIRES REVIEW";
        c.pending_verification_conditions = [...list(c.pending_verification_conditions), "非臺灣法域：不套用臺灣期間計算，須確認準據法與該法域期間規定"];
      }
    }
    if (jurisdictionCheck.tw_formula_blocked) h.trace.add("cross_border_jurisdiction_guard", "法域 " + jurisdictionCheck.jurisdiction_codes.join("/") + " 非臺灣：拒絕套用臺灣法定期間公式。");
    for (const s of statutory) h.trace.add("statutory_period_rule", "規則 " + s.rule_id + "：" + s.calculation_status + "（RULE_ONLY，非最終期限）。");
    const risks = h.extractedAdverse
      .filter((a) => a.adverse_id !== "adv-gap-sources")
      .map((a) => ({ risk_id: "risk-" + a.adverse_id, description: a.description, severity: a.severity, source_adverse_id: a.adverse_id }));
    risks.push({ risk_id: "risk-procedure-unverified", description: "程序要件、法定期間與時效尚未以已驗證法源確認", severity: "high", source_adverse_id: null });
    h.trace.add("procedure_checklist", "建立程序檢核 " + checklist.length + " 項。");
    h.trace.add("deadline_calculation", "期限／時效計算 " + calculations.length + " 項，皆附 calculation_basis 與 pending_verification_conditions。");
    h.trace.add("risk_list", "列出風險 " + risks.length + " 項。");
    return {
      output: {
        procedural_checklist: checklist,
        deadline_calculations: calculations,
        risks,
        statutory_period_calculations: statutory,
        available_statutory_period_rules: jurisdictionCheck.tw_formula_blocked ? [] : [...TW_STATUTORY_PERIOD_RULE_IDS],
        jurisdiction_check: jurisdictionCheck,
        tw_formula_blocked: jurisdictionCheck.tw_formula_blocked,
        statutory_period_status: jurisdictionCheck.tw_formula_blocked ? "BLOCKED_NON_TW_JURISDICTION" : statutory.length ? "APPLIED_RULE_ONLY" : "NO_REQUESTS",
        cross_border_jurisdiction_warning: jurisdictionCheck.cross_border_jurisdiction_warning,
        governing_law_notice: jurisdictionCheck.governing_law_notice,
      },
      adverse_facts: [
        {
          adverse_id: "adv-09-procedure",
          kind: "procedural_risk",
          description: "程序要件、管轄與法定期間／時效尚未經已驗證法源確認，存在程序風險。",
          basis: "structural_gap",
          related_ids: [],
          severity: "high",
          verification_status: "NOT VERIFIED",
        },
      ],
      uncertainties: calculations.some((c) => !c.computed_end_date)
        ? [{ uncertainty_id: "09-u-deadline", kind: "missing_legal_data", description: "部分期限或時效無法計算，起算日或期間尚待確認。", severity: "high" }]
        : [],
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
