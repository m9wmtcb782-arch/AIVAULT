/** Wave 18：browser-statutory-periods.mjs — 由 rules/tw-statutory-periods.mjs 逐行複製，只改為引用瀏覽器版快照核驗器。 */
/**
 * Wave 3：純規則式臺灣法定期間／消滅時效計算器。
 *
 * - 不連網、不呼叫模型、不讀取資料庫。每筆結果固定 execution_status: "RULE_ONLY"、ai_reasoning_performed: false。
 * - 法條依據只列出條號作為「計算規則的出處標示」，verification_status 一律 "REQUIRES REVIEW"，
 *   不代表已向現行法規資料庫查證條文內容或現行版本。
 * - 計算結果只是「規則推算的候選日期」，一律 is_final_legal_deadline: false，不是最終法律期限結論。
 *
 * 曆法規則（依民法第 120–122 條的一般期間計算原則推算，仍待人工確認）：
 * - 以日定期間：始日不算入，末日 = 起算日 + 日數。
 * - 以月或年定期間：始日不算入；末日 = 起算日加計月／年後之相當日；最後之月無相當日者，以該月末日為末日。
 */

import { checkTwFormulaApplicability } from "../jurisdictions/jurisdiction-registry.mjs";
import { resolvePeriodRuleStatuteVerification } from "./browser-statute-snapshot-verifier.mjs";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const STATUTORY_PERIOD_NOTICE =
  "本結果為純規則推算的候選日期，不是最終法律期限結論；起算點、中斷、不完成、假日順延、在途期間與送達合法性均待人工及已驗證法源確認。";

export const REQUIRED_PENDING_CONDITIONS = Object.freeze([
  "起算點認定",
  "時效中斷事由",
  "時效不完成事由",
  "末日遇例假日／國定假日順延",
  "在途期間及送達合法性",
]);

const ref = (law, article) => Object.freeze({
  law,
  article,
  label: law + article,
  verification_status: "REQUIRES REVIEW",
  live_statutory_db_checked: false,
});

const per = (key, unit, amount, start_key, start_label) => Object.freeze({ key, unit, amount, start_key, start_label });

export const TW_STATUTORY_PERIOD_RULES = Object.freeze({
  civil_general_15y: Object.freeze({
    rule_id: "civil_general_15y", label: "民事一般消滅時效 15 年", kind: "limitation",
    periods: [per("general", "year", 15, "start_date", "請求權可行使之日")],
    statute_ref: [ref("民法", "第 125 條")],
  }),
  civil_tort_2y_10y: Object.freeze({
    rule_id: "civil_tort_2y_10y", label: "侵權行為損害賠償請求權：知悉起 2 年、侵權行為時起 10 年", kind: "limitation",
    periods: [
      per("since_knowledge", "year", 2, "knowledge_date", "知有損害及賠償義務人時"),
      per("since_act", "year", 10, "act_date", "有侵權行為時"),
    ],
    statute_ref: [ref("民法", "第 197 條第 1 項")],
  }),
  criminal_complaint_6m: Object.freeze({
    rule_id: "criminal_complaint_6m", label: "刑事告訴乃論之罪告訴期間 6 個月", kind: "procedural_deadline",
    periods: [per("complaint", "month", 6, "knowledge_date", "知悉犯人時")],
    statute_ref: [ref("刑事訴訟法", "第 237 條第 1 項")],
  }),
  civil_appeal_20d: Object.freeze({
    rule_id: "civil_appeal_20d", label: "民事上訴期間 20 日", kind: "procedural_deadline",
    periods: [per("appeal", "day", 20, "service_date", "第一審判決送達時")],
    statute_ref: [ref("民事訴訟法", "第 440 條")],
  }),
  criminal_appeal_20d: Object.freeze({
    rule_id: "criminal_appeal_20d", label: "刑事上訴期間 20 日", kind: "procedural_deadline",
    periods: [per("appeal", "day", 20, "service_date", "判決送達後")],
    statute_ref: [ref("刑事訴訟法", "第 349 條")],
  }),
  interlocutory_appeal_10d: Object.freeze({
    rule_id: "interlocutory_appeal_10d", label: "民事／刑事抗告期間 10 日", kind: "procedural_deadline",
    periods: [per("interlocutory", "day", 10, "service_date", "裁定送達後")],
    statute_ref: [ref("民事訴訟法", "第 487 條"), ref("刑事訴訟法", "第 406 條")],
  }),
  admin_appeal_30d: Object.freeze({
    rule_id: "admin_appeal_30d", label: "行政訴願期間 30 日", kind: "procedural_deadline",
    periods: [per("admin_appeal", "day", 30, "service_date", "行政處分達到或公告期滿之次日（實際起算待確認）")],
    statute_ref: [ref("訴願法", "第 14 條第 1 項")],
  }),
  admin_litigation_2m: Object.freeze({
    rule_id: "admin_litigation_2m", label: "行政訴訟起訴期間 2 個月", kind: "procedural_deadline",
    periods: [per("admin_litigation", "month", 2, "service_date", "訴願決定書送達之次日（實際起算待確認）")],
    statute_ref: [ref("行政訴訟法", "第 106 條第 1 項")],
  }),
});

export const TW_STATUTORY_PERIOD_RULE_IDS = Object.freeze(Object.keys(TW_STATUTORY_PERIOD_RULES));

export function isIsoDate(v) {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  const d = new Date(v + "T00:00:00.000Z");
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}

function toUtc(v) { return new Date(v + "T00:00:00.000Z"); }
function fmt(d) { return d.toISOString().slice(0, 10); }
function daysInMonth(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }

export function addDaysIso(date, days) {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return fmt(d);
}

/** 加計月數，無相當日者以該月末日。 */
export function addMonthsIso(date, months) {
  const d = toUtc(date);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(y, m + months, 1));
  const ty = target.getUTCFullYear();
  const tm = target.getUTCMonth();
  const clamped = Math.min(day, daysInMonth(ty, tm));
  return { date: fmt(new Date(Date.UTC(ty, tm, clamped))), clamped: clamped !== day };
}

function unitLabel(unit) { return unit === "day" ? "日" : unit === "month" ? "個月" : "年"; }

function computeOne(period, start) {
  if (period.unit === "day") {
    return {
      candidate_end_date: addDaysIso(start, period.amount),
      arithmetic: "始日不算入：末日 = 起算日 " + start + " + " + period.amount + " 日 = " + addDaysIso(start, period.amount),
      month_end_clamped: false,
    };
  }
  const months = period.unit === "year" ? period.amount * 12 : period.amount;
  const r = addMonthsIso(start, months);
  return {
    candidate_end_date: r.date,
    arithmetic: "始日不算入：末日 = 起算日 " + start + " 加計 " + period.amount + " " + unitLabel(period.unit) + "後之相當日 = " + r.date + (r.clamped ? "（最後之月無相當日，以該月末日為末日）" : ""),
    month_end_clamped: r.clamped,
  };
}

function baseEntry(rule) {
  return {
    rule_id: rule.rule_id,
    label: rule.label,
    kind: rule.kind,
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    statute_ref: rule.statute_ref.map((s) => ({ ...s })),
    pending_verification_conditions: [...REQUIRED_PENDING_CONDITIONS],
    is_final_legal_deadline: false,
    non_conclusive_notice: STATUTORY_PERIOD_NOTICE,
    verification_status: "REQUIRES REVIEW",
  };
}

/**
 * 計算單一規則。
 * @param {string} ruleId
 * @param {object} dates 例如 { start_date } / { knowledge_date, act_date } / { service_date }
 * @param {object} [opts] { as_of_date }：提供時，另外標示候選日期與基準日的先後（僅供參考）
 */
export function calculateStatutoryPeriod(ruleId, dates = {}, opts = {}) {
  const jcheck = checkTwFormulaApplicability(opts.jurisdiction);
  if (jcheck.tw_formula_blocked) return blockedEntry(ruleId, jcheck);
  const rule = TW_STATUTORY_PERIOD_RULES[ruleId];
  if (!rule) {
    return {
      rule_id: ruleId ?? null, label: "未知的期間規則", kind: "other",
      execution_status: "RULE_ONLY", ai_reasoning_performed: false,
      statute_ref: [], pending_verification_conditions: [...REQUIRED_PENDING_CONDITIONS],
      is_final_legal_deadline: false, non_conclusive_notice: STATUTORY_PERIOD_NOTICE,
      verification_status: "NOT VERIFIED", calculation_status: "UNKNOWN_RULE",
      calculation_basis: { formula: "未計算", start_dates: {}, calendar_arithmetic: [] },
      candidate_periods: [], candidate_end_date: null,
    };
  }
  const d = dates && typeof dates === "object" ? dates : {};
  const candidates = [];
  const arithmetic = [];
  const startDates = {};
  const missing = [];
  for (const p of rule.periods) {
    const start = typeof d[p.start_key] === "string" ? d[p.start_key].trim() : "";
    startDates[p.start_key] = isIsoDate(start) ? start : null;
    if (!isIsoDate(start)) {
      missing.push(p.start_key);
      candidates.push({ key: p.key, period: p.amount + " " + unitLabel(p.unit), start_key: p.start_key, start_label: p.start_label, start_date: null, candidate_end_date: null, calculation_status: "NOT_COMPUTED_MISSING_START_DATE" });
      arithmetic.push(p.start_key + " 未提供或格式不正確，未計算");
      continue;
    }
    const c = computeOne(p, start);
    const item = { key: p.key, period: p.amount + " " + unitLabel(p.unit), start_key: p.start_key, start_label: p.start_label, start_date: start, candidate_end_date: c.candidate_end_date, month_end_clamped: c.month_end_clamped, calculation_status: "COMPUTED_RULE_ONLY" };
    if (isIsoDate(opts.as_of_date)) item.candidate_end_before_as_of = c.candidate_end_date < opts.as_of_date;
    candidates.push(item);
    arithmetic.push(c.arithmetic);
  }
  const computed = candidates.filter((c) => c.candidate_end_date);
  // 多個期間（例如侵權 2 年／10 年）時，只列出各候選，不挑選單一定論。
  const single = rule.periods.length === 1 && computed.length === 1 ? computed[0].candidate_end_date : null;
  const earliest = computed.length > 1 ? computed.map((c) => c.candidate_end_date).sort()[0] : null;
  return {
    ...baseEntry(rule),
    calculation_status: missing.length === 0 ? "COMPUTED_RULE_ONLY" : computed.length ? "PARTIALLY_COMPUTED_MISSING_START_DATE" : "NOT_COMPUTED_MISSING_START_DATE",
    missing_start_dates: missing,
    calculation_basis: {
      formula: rule.periods.map((p) => p.start_label + "（" + p.start_key + "）起算 " + p.amount + " " + unitLabel(p.unit)).join("；"),
      start_dates: startDates,
      calendar_arithmetic: arithmetic,
      calendar_rule: "民法第 120–122 條一般期間計算原則（始日不算入；月／年以相當日為末日，無相當日以月末日）；假日順延未套用",
    },
    candidate_periods: candidates,
    candidate_end_date: single,
    earliest_candidate_end_date: earliest,
    as_of_date: isIsoDate(opts.as_of_date) ? opts.as_of_date : null,
  };
}

/**
 * 批次計算。requests: [{ rule_id, dates }] 或 [{ rule_id, start_date, knowledge_date, act_date, service_date }]。
 */
export function calculateStatutoryPeriods(requests = [], opts = {}) {
  const jcheck = checkTwFormulaApplicability(opts.jurisdiction);
  if (jcheck.tw_formula_blocked) return (Array.isArray(requests) ? requests : []).map((r) => blockedEntry(r && typeof r === "object" ? r.rule_id : null, jcheck));
  return (Array.isArray(requests) ? requests : []).map((r) => {
    const req = r && typeof r === "object" ? r : {};
    const dates = req.dates && typeof req.dates === "object" ? req.dates : req;
    return calculateStatutoryPeriod(req.rule_id, dates, opts);
  });
}

/** Wave 4：非臺灣法域時，拒絕套用臺灣公式，且不計算任何日期。 */
function blockedEntry(ruleId, check) {
  const rule = TW_STATUTORY_PERIOD_RULES[ruleId];
  return {
    rule_id: ruleId ?? null,
    label: rule ? rule.label : "未知的期間規則",
    kind: rule ? rule.kind : "other",
    jurisdiction_codes: check.jurisdiction_codes,
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    tw_formula_blocked: true,
    blocked_reason: check.reason,
    applied: false,
    statute_ref: [],
    pending_verification_conditions: [...REQUIRED_PENDING_CONDITIONS, "確認準據法與管轄法域", "確認該法域的法定期間規定"],
    is_final_legal_deadline: false,
    non_conclusive_notice: STATUTORY_PERIOD_NOTICE,
    cross_border_jurisdiction_warning: check.cross_border_jurisdiction_warning,
    governing_law_notice: check.governing_law_notice,
    verification_status: "REQUIRES REVIEW",
    calculation_status: "BLOCKED_NON_TW_JURISDICTION",
    calculation_basis: { formula: "未套用（非臺灣法域）", start_dates: {}, calendar_arithmetic: [] },
    candidate_periods: [],
    candidate_end_date: null,
    earliest_candidate_end_date: null,
  };
}

const _calculateStatutoryPeriodTw = calculateStatutoryPeriod;
const _calculateStatutoryPeriodsTw = calculateStatutoryPeriods;

/**
 * Wave 4 包裝：opts.jurisdiction 不是 TW（含多法域、未知）時拒絕計算。
 * 未提供 jurisdiction 時沿用 Phase 1 預設 TW。
 */
export function calculateStatutoryPeriodForJurisdiction(ruleId, dates = {}, opts = {}) {
  const check = checkTwFormulaApplicability(opts.jurisdiction);
  if (check.tw_formula_blocked) return blockedEntry(ruleId, check);
  return { ..._calculateStatutoryPeriodTw(ruleId, dates, opts), jurisdiction_codes: ["TW"], tw_formula_blocked: false, applied: true };
}

export function calculateStatutoryPeriodsForJurisdiction(requests = [], opts = {}) {
  const check = checkTwFormulaApplicability(opts.jurisdiction);
  const reqs = Array.isArray(requests) ? requests : [];
  if (check.tw_formula_blocked) return reqs.map((r) => blockedEntry(r && typeof r === "object" ? r.rule_id : null, check));
  return _calculateStatutoryPeriodsTw(reqs, opts).map((s) => ({ ...s, jurisdiction_codes: ["TW"], tw_formula_blocked: false, applied: true }));
}

/**
 * Wave 17：opts.verified_period_snapshot 提供時，依 SHA-256 核驗結果附加 statute_text_pending_bot02 等欄位。
 * 未提供時輸出完全不變。非 TW 被封鎖的結果不附加核驗欄位。
 */
function withPeriodSnapshot(result, opts) {
  if (!opts || opts.verified_period_snapshot === undefined || opts.verified_period_snapshot === null) return result;
  if (!result || typeof result !== "object" || result.tw_formula_blocked === true) return result;
  const v = resolvePeriodRuleStatuteVerification(result.rule_id, opts.verified_period_snapshot);
  const out = {
    ...result,
    statute_text_pending_bot02: v.statute_snapshot_verified ? false : true,
    statute_snapshot_verified: v.statute_snapshot_verified,
    verified_statute_source: v.verified_statute_source,
    execution_status: "RULE_ONLY",
    verification_status: "REQUIRES REVIEW",
  };
  if (!v.statute_snapshot_verified) out.verification_failure_reason = v.verification_failure_reason;
  return out;
}

export function calculateTwStatutoryPeriod(ruleId, dates = {}, opts = {}) {
  return withPeriodSnapshot(calculateStatutoryPeriod(ruleId, dates, opts), opts);
}

export function calculateTwStatutoryPeriods(requests = [], opts = {}) {
  return calculateStatutoryPeriods(requests, opts).map((r) => withPeriodSnapshot(r, opts));
}

/** Wave 20：Bot 02 Wave 13 期間快照（12 條）唯讀盤點 commit。 */
export { BOT02_WAVE13_AUDITED_COMMIT } from "./browser-statute-snapshot-verifier.mjs";
