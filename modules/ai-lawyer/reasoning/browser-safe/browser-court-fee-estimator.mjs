/** Wave 18：browser-court-fee-estimator.mjs — 由 rules/tw-court-fee-estimator.mjs 逐行複製，只改為引用瀏覽器版快照核驗器。Wave 19 同步校準。 */
import { resolveFeeProcedureStatuteVerification } from "./browser-statute-snapshot-verifier.mjs";
/**
 * Wave 10：臺灣法院與程序費用純規則參考估算。
 *
 * - 只適用 TW；非 TW 時 tw_fee_calculation_blocked: true，不計算任何臺灣費用。
 * - 所有結果：RULE_ONLY、REQUIRES REVIEW、僅供參考，以司法院最新公告標準與法院裁定為準。
 * - 級距與費率是「可設定的參考級距」（DEFAULT_TW_FEE_SCHEDULE），待司法院最新公告與 Bot 02 核驗；
 *   呼叫端可用 fee_schedule 覆寫。不寫死條文正文。
 * - 擔保金由法院裁定，本模組不估算、不捏造。
 */
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";
import { checkTwFormulaApplicability } from "../jurisdictions/jurisdiction-registry.mjs";

export const REFERENCE_ONLY_NOTICE = "實際金額以司法院最新公告及法院裁定為準";
/** Wave 10 舊文字，保留供相容參考。 */
export const LEGACY_REFERENCE_ONLY_NOTICE = "僅供參考，以司法院最新公告標準與法院裁定為準";

export const TW_FEE_PROCEDURES = Object.freeze(["civil_first_instance", "civil_second_third_instance", "payment_order", "provisional_attachment", "mediation", "compulsory_execution"]);

/**
 * 參考級距（pending verification）。
 * civil_progressive：訴訟標的金額超過 from 的部分，每 100 元（不足 100 元以 100 元計）徵收 rate_per_100 元。
 */
export const DEFAULT_TW_FEE_SCHEDULE = Object.freeze({
  schedule_id: "tw-fee-reference-v1",
  schedule_status: "REFERENCE_PENDING_JUDICIAL_YUAN_PROMULGATION_AND_BOT02",
  civil_progressive: Object.freeze([
    Object.freeze({ from: 0, up_to: 100000, rate_per_100: 1.0, base_fee: 1000 }),
    Object.freeze({ from: 100000, up_to: 1000000, rate_per_100: 1.0 }),
    Object.freeze({ from: 1000000, up_to: 10000000, rate_per_100: 0.9 }),
    Object.freeze({ from: 10000000, up_to: 100000000, rate_per_100: 0.8 }),
    Object.freeze({ from: 100000000, up_to: 1000000000, rate_per_100: 0.7 }),
    Object.freeze({ from: 1000000000, up_to: null, rate_per_100: 0.6 }),
  ]),
  appeal_multiplier: Object.freeze({ second_instance: 1.5, third_instance: 1.5 }),
  payment_order_fee: 500,
  provisional_attachment_fee: 1000,
  // Wave 14：依《民事訴訟法》第 77-20 條校準。每級為「未滿 below」；below 為 null 表示以上。
  mediation: Object.freeze([
    Object.freeze({ below: 100000, fee: 0 }),
    Object.freeze({ below: 1000000, fee: 1000 }),
    Object.freeze({ below: 5000000, fee: 2000 }),
    Object.freeze({ below: 10000000, fee: 3000 }),
    Object.freeze({ below: null, fee: 5000 }),
  ]),
  // Wave 19：依 Bot 02 31506f6b 快照《強制執行法》第 28-2 條逐字：「每百元收七角，其畸零之數不滿百元者，以百元計算」。
  compulsory_execution: Object.freeze({ exempt_below: 5000, fee_per_100: 0.7, rounding_unit: 100, non_monetary_reference_fee: 3000 }),
});

const txt = (v) => (typeof v === "string" ? v.trim() : "");

const SURCHARGE_NOTE = "司法院得依《民事訴訟法》第 77-27 條訂定加徵標準；現行司法院公告加徵原定額數十分之一，實際以司法院最新公告為準。";
export const FEE_STATUTORY_BASIS = Object.freeze({
  civil_first_instance: "《民事訴訟法》第 77-13 條",
  civil_second_third_instance: "《民事訴訟法》第 77-16 條（依第一審徵收標準加徵十分之五）",
  payment_order: "《民事訴訟法》第 77-19 條",
  provisional_attachment: "《民事訴訟法》第 77-19 條",
  mediation: "《民事訴訟法》第 77-20 條",
  compulsory_execution: "《強制執行法》第 28-2 條",
});
function labels(procedure) {
  return {
    ...(procedure && FEE_STATUTORY_BASIS[procedure] ? { statutory_basis: FEE_STATUTORY_BASIS[procedure], judicial_yuan_surcharge_note: SURCHARGE_NOTE } : {}),
    execution_status: "RULE_ONLY",
    verification_status: "REQUIRES REVIEW",
    reference_only_notice: REFERENCE_ONLY_NOTICE,
    statute_text_pending_bot02: true,
    no_win_rate_prediction: true,
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    ai_reasoning_performed: false,
  };
}

function parseAmount(v) {
  if (v === undefined || v === null || v === "") return { ok: false, reason: "claim_amount_missing" };
  const n = typeof v === "number" ? v : typeof v === "string" && /^[\d,]+(\.\d+)?$/.test(v.trim()) ? Number(v.replace(/,/g, "")) : NaN;
  if (!Number.isFinite(n)) return { ok: false, reason: "claim_amount_invalid" };
  if (n < 0) return { ok: false, reason: "claim_amount_negative" };
  return { ok: true, amount: n };
}

function twBlocked(jurisdiction, procedure) {
  const g = checkTwFormulaApplicability(jurisdiction);
  if (jurisdiction === "TW" && !g.tw_formula_blocked) return null;
  return {
    procedure,
    jurisdiction,
    tw_fee_calculation_blocked: true,
    cross_border_notice: g.cross_border_jurisdiction_warning || "非臺灣法域：不計算臺灣法院費用，須依該法域規定由專業人員確認。",
    estimated_fee_twd: null,
    breakdown: [],
    ...labels(procedure),
  };
}

function amountError(procedure, reason, jurisdiction) {
  return {
    procedure,
    jurisdiction,
    tw_fee_calculation_blocked: false,
    calculation_status: reason,
    estimated_fee_twd: null,
    breakdown: [],
    message: reason === "claim_amount_missing" ? "未提供訴訟標的金額，未計算費用，也不代為假設金額。" : reason === "claim_amount_negative" ? "金額為負數，無法計算。" : "金額格式無法解析，未計算費用。",
    ...labels(procedure),
  };
}

function scheduleOf(options) {
  return options && options.fee_schedule && typeof options.fee_schedule === "object" ? { ...DEFAULT_TW_FEE_SCHEDULE, ...options.fee_schedule } : DEFAULT_TW_FEE_SCHEDULE;
}

function progressive(amount, tiers) {
  const breakdown = [];
  let total = 0;
  for (const [i, t] of tiers.entries()) {
    if (amount <= t.from) break;
    const upper = t.up_to === null || t.up_to === undefined ? amount : Math.min(amount, t.up_to);
    const portion = upper - t.from;
    if (portion <= 0) continue;
    if (i === 0 && typeof t.base_fee === "number") {
      breakdown.push({ tier: i + 1, range: "0 – " + t.up_to, portion, units_of_100: null, rate_per_100: null, subtotal: t.base_fee, formula: "基本費用 " + t.base_fee + " 元" });
      total += t.base_fee;
      continue;
    }
    // Wave 19：第 77-13 條以「萬元」為單位，「其畸零之數不滿萬元者，以萬元計算」。每萬元費率 = rate_per_100 × 100。
    const ratePer10000 = Math.round(t.rate_per_100 * 100 * 100) / 100;
    const units = Math.ceil(portion / 10000);
    const sub = Math.round(units * ratePer10000 * 100) / 100;
    breakdown.push({ tier: i + 1, range: t.from + " – " + (t.up_to ?? "以上"), portion, units_of_10000: units, rate_per_10000: ratePer10000, subtotal: sub, formula: "ceil(" + portion + " / 10000) × " + ratePer10000 + " = " + sub });
    total += sub;
  }
  return { total: Math.round(total), breakdown };
}

function prep(procedure, input, options) {
  const jurisdiction = txt(options.jurisdiction) || txt(input.jurisdiction) || "TW";
  const blocked = twBlocked(jurisdiction, procedure);
  if (blocked) return { error: blocked };
  return { jurisdiction, schedule: scheduleOf(options) };
}

function estimateCivilFirstInstanceFeeBase(input = {}, options = {}) {
  const p = prep("civil_first_instance", input, options);
  if (p.error) return p.error;
  const a = parseAmount(input.claim_amount_twd ?? input.dispute_amount_twd);
  if (!a.ok) return amountError("civil_first_instance", a.reason, p.jurisdiction);
  const r = progressive(a.amount, p.schedule.civil_progressive);
  return { procedure: "civil_first_instance", jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, calculation_status: "COMPUTED_REFERENCE_ONLY", claim_amount_twd: a.amount, estimated_fee_twd: r.total, breakdown: r.breakdown, rounding_basis: civilRoundingBasis(a.amount, r.breakdown), schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...labels("civil_first_instance") };
}

function estimateCivilAppealFeeBase(input = {}, options = {}) {
  const instance = options.instance === "third" || input.instance === "third" ? "third_instance" : "second_instance";
  const p = prep("civil_second_third_instance", input, options);
  if (p.error) return p.error;
  const first = estimateCivilFirstInstanceFee(input, options);
  if (first.estimated_fee_twd === null) return { ...first, procedure: "civil_second_third_instance", instance };
  const mult = p.schedule.appeal_multiplier[instance];
  const fee = Math.round(first.estimated_fee_twd * mult);
  return {
    procedure: "civil_second_third_instance", instance, jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, calculation_status: "COMPUTED_REFERENCE_ONLY",
    claim_amount_twd: first.claim_amount_twd, first_instance_reference_fee_twd: first.estimated_fee_twd, multiplier: mult, estimated_fee_twd: fee,
    breakdown: [...first.breakdown, { tier: "appeal", formula: "一審參考費用 " + first.estimated_fee_twd + " × " + mult + " = " + fee, subtotal: fee }],
    rounding_basis: { ...(first.rounding_basis || {}), appeal_rule: "《民事訴訟法》第 77-16 條：依第 77-13 條規定加徵十分之五；沿用第 77-13 條以萬元為單位、畸零不滿萬元以萬元計算之規則。" },
    schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...labels("civil_second_third_instance"),
  };
}

function fixedFee(procedure, input, options, key, extra = {}) {
  const p = prep(procedure, input, options);
  if (p.error) return p.error;
  const fee = p.schedule[key];
  return { procedure, jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, calculation_status: "COMPUTED_REFERENCE_ONLY", estimated_fee_twd: fee, breakdown: [{ tier: "fixed", formula: "參考固定聲請費 " + fee + " 元", subtotal: fee }], schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...extra, ...labels(procedure) };
}

function estimatePaymentOrderFeeBase(input = {}, options = {}) {
  return fixedFee("payment_order", input, options, "payment_order_fee", { latest_promulgation_disclaimer: REFERENCE_ONLY_NOTICE });
}

function estimateProvisionalAttachmentFeeBase(input = {}, options = {}) {
  return fixedFee("provisional_attachment", input, options, "provisional_attachment_fee", {
    latest_promulgation_disclaimer: REFERENCE_ONLY_NOTICE,
    security_deposit_twd: null,
    security_deposit_notice: "假扣押擔保金由法院裁定，本估算不計算也不推測擔保金金額。",
  });
}

function estimateMediationFeeBase(input = {}, options = {}) {
  const p = prep("mediation", input, options);
  if (p.error) return p.error;
  const raw = input.claim_amount_twd ?? input.dispute_amount_twd;
  const a = parseAmount(raw);
  const base = { procedure: "mediation", jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, latest_promulgation_disclaimer: REFERENCE_ONLY_NOTICE, schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status };
  if (!a.ok) {
    if (a.reason === "claim_amount_missing") {
      return { ...base, calculation_status: "COMPUTED_REFERENCE_ONLY", claim_amount_twd: null, estimated_fee_twd: 0, breakdown: [{ tier: "no_amount", formula: "未表明訴訟標的金額或價額之調解：0 元（免徵，待最新公告確認）", subtotal: 0 }], ...labels("mediation") };
    }
    return amountError("mediation", a.reason, p.jurisdiction);
  }
  const tiers = p.schedule.mediation;
  const idx = tiers.findIndex((t) => {
    if (t.below !== undefined) return t.below === null || a.amount < t.below;
    return t.up_to === null || t.up_to === undefined || a.amount <= t.up_to; // 舊格式 fee_schedule 相容
  });
  const tier = tiers[idx < 0 ? tiers.length - 1 : idx];
  const range = tier.below !== undefined ? "未滿 " + (tier.below ?? "（無上限）") : "上限 " + (tier.up_to ?? "以上");
  return { ...base, calculation_status: "COMPUTED_REFERENCE_ONLY", claim_amount_twd: a.amount, estimated_fee_twd: tier.fee, exempt: tier.fee === 0, breakdown: [{ tier: (idx < 0 ? tiers.length : idx + 1), range, formula: "金額 " + a.amount + " 屬「" + range + "」級距，參考費用 " + tier.fee + " 元" + (tier.fee === 0 ? "（免徵）" : ""), subtotal: tier.fee }], ...labels("mediation") };
}

export const EXECUTION_ROUNDING_RULE = Object.freeze({
  statutory_basis: "《強制執行法》第 28-2 條",
  verbatim_rule: "民事強制執行，其執行標的金額或價額未滿新臺幣五千元者，免徵執行費；新臺幣五千元以上者，每百元收七角，其畸零之數不滿百元者，以百元計算。",
  exempt_below_twd: 5000,
  fee_per_100_twd: 0.7,
  rounding_unit_twd: 100,
  rounding_method: "ceil_to_100",
  verbatim_source: "Bot 02 verified-fee-statutes-snapshot.json @ 31506f6b",
});

function civilRoundingBasis(amount, breakdown) {
  return {
    statutory_basis: "《民事訴訟法》第 77-13 條",
    rule: "以萬元為計算單位；其畸零之數不滿萬元者，以萬元計算。",
    rounding_unit_twd: 10000,
    rounding_method: "ceil_per_10000_within_each_bracket",
    claim_amount_twd: amount,
    units_by_tier: breakdown.filter((b) => b.units_of_10000 !== undefined && b.units_of_10000 !== null).map((b) => ({ tier: b.tier, portion: b.portion, units_of_10000: b.units_of_10000 })),
    verbatim_source: "Bot 02 verified-fee-statutes-snapshot.json @ 31506f6b",
  };
}

/**
 * 民事強制執行費（《強制執行法》第 28-2 條，Bot 02 31506f6b 逐字）：
 * 執行標的金額或價額未滿新臺幣五千元者免徵；五千元以上者每百元收七角，其畸零之數不滿百元者，以百元計算。
 * 執行非財產案件徵收三千元。
 */
function estimateCompulsoryExecutionFeeBase(input = {}, options = {}) {
  const p = prep("compulsory_execution", input, options);
  if (p.error) return p.error;
  const cfg = p.schedule.compulsory_execution || DEFAULT_TW_FEE_SCHEDULE.compulsory_execution;
  const nonMonetary = { non_monetary_execution_reference_fee_twd: cfg.non_monetary_reference_fee, non_monetary_execution_note: "《強制執行法》第 28-2 條第 3 項：執行非財產案件，徵收執行費新臺幣三千元。實際金額以司法院最新公告及法院裁定為準。" };
  if (input.non_monetary_execution === true) {
    return { procedure: "compulsory_execution", jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, calculation_status: "COMPUTED_REFERENCE_ONLY", estimated_fee_twd: cfg.non_monetary_reference_fee, breakdown: [{ tier: "non_monetary", formula: "執行非財產案件，徵收執行費 " + cfg.non_monetary_reference_fee + " 元", subtotal: cfg.non_monetary_reference_fee }], rounding_basis: { ...EXECUTION_ROUNDING_RULE, applied: false, reason: "執行非財產案件為固定金額，不適用百元進位。" }, ...nonMonetary, schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...labels("compulsory_execution") };
  }
  const a = parseAmount(input.execution_amount_twd ?? input.claim_amount_twd ?? input.dispute_amount_twd);
  if (!a.ok) return { ...amountError("compulsory_execution", a.reason, p.jurisdiction), rounding_basis: { ...EXECUTION_ROUNDING_RULE, applied: false, reason: "未提供有效金額，未計算。" }, ...nonMonetary, ...labels("compulsory_execution") };
  const exempt = a.amount < cfg.exempt_below;
  const per100 = typeof cfg.fee_per_100 === "number" ? cfg.fee_per_100 : typeof cfg.rate === "number" ? Math.round(cfg.rate * 100 * 1000) / 1000 : DEFAULT_TW_FEE_SCHEDULE.compulsory_execution.fee_per_100;
  const unit = typeof cfg.rounding_unit === "number" && cfg.rounding_unit > 0 ? cfg.rounding_unit : 100;
  const units = exempt ? 0 : Math.ceil(a.amount / unit);
  const roundedBasis = units * unit;
  const fee = exempt ? 0 : Math.round(units * per100 * 100) / 100;
  const rounding_basis = {
    ...EXECUTION_ROUNDING_RULE,
    applied: !exempt,
    execution_amount_twd: a.amount,
    rounding_unit_twd: unit,
    units_of_100: units,
    rounded_basis_amount_twd: exempt ? null : roundedBasis,
    fee_per_100_twd: per100,
    formula: exempt ? "標的金額 " + a.amount + " 未滿 " + cfg.exempt_below + " 元，免徵" : "ceil(" + a.amount + " / " + unit + ") × " + per100 + " = " + units + " × " + per100 + " = " + fee,
    ...(exempt ? { reason: "未滿免徵門檻，不計算執行費。" } : {}),
  };
  return {
    procedure: "compulsory_execution", jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, calculation_status: "COMPUTED_REFERENCE_ONLY",
    execution_amount_twd: a.amount, estimated_fee_twd: fee, exempt, rounding_basis,
    breakdown: [{ tier: exempt ? "exempt" : "rate", formula: rounding_basis.formula, subtotal: fee }],
    ...nonMonetary, schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...labels("compulsory_execution"),
  };
}

/** 一次估算全部 6 種程序。 */

function estimateTwCourtFeesBase(input = {}, options = {}) {
  const i = input && typeof input === "object" ? input : {};
  const procedures = {
    civil_first_instance: estimateCivilFirstInstanceFee(i, options),
    civil_second_third_instance: estimateCivilAppealFee(i, options),
    payment_order: estimatePaymentOrderFee(i, options),
    provisional_attachment: estimateProvisionalAttachmentFee(i, options),
    mediation: estimateMediationFee(i, options),
    compulsory_execution: estimateCompulsoryExecutionFee(i, options),
  };
  const jurisdiction = txt(options.jurisdiction) || txt(i.jurisdiction) || "TW";
  const blocked = Object.values(procedures).some((p) => p.tw_fee_calculation_blocked);
  return {
    estimator_version: "tw-court-fee-estimator-v1",
    jurisdiction,
    tw_fee_calculation_blocked: blocked,
    cross_border_notice: blocked ? Object.values(procedures).find((p) => p.cross_border_notice)?.cross_border_notice ?? null : null,
    procedures,
    schedule_note: "級距與費率為可設定的參考級距，待司法院最新公告與 Bot 02 核驗；可用 options.fee_schedule 覆寫。",
    external_calls: 0,
    statutory_basis_by_procedure: { ...FEE_STATUTORY_BASIS },
    ...labels(),
  };
}

/** Wave 16：若提供 options.verified_statute_snapshot，依 SHA-256 驗證結果更新該程序的 statute_text_pending_bot02。 */
function withSnapshot(result, procedure, options) {
  if (!options || options.verified_statute_snapshot === undefined || options.verified_statute_snapshot === null) return result;
  if (!result || typeof result !== "object") return result;
  const v = resolveFeeProcedureStatuteVerification(procedure, options.verified_statute_snapshot);
  const out = { ...result, statute_snapshot_verified: v.statute_snapshot_verified, verified_statute_source: v.verified_statute_source };
  if (v.statute_snapshot_verified) out.statute_text_pending_bot02 = false;
  else { out.statute_text_pending_bot02 = true; out.verification_failure_reason = v.verification_failure_reason; out.verification_status = "REQUIRES REVIEW"; }
  return out;
}
export function estimateCivilFirstInstanceFee(input = {}, options = {}) { return withSnapshot(estimateCivilFirstInstanceFeeBase(input, options), "civil_first_instance", options); }
export function estimateCivilAppealFee(input = {}, options = {}) { return withSnapshot(estimateCivilAppealFeeBase(input, options), "civil_second_third_instance", options); }
export function estimatePaymentOrderFee(input = {}, options = {}) { return withSnapshot(estimatePaymentOrderFeeBase(input, options), "payment_order", options); }
export function estimateProvisionalAttachmentFee(input = {}, options = {}) { return withSnapshot(estimateProvisionalAttachmentFeeBase(input, options), "provisional_attachment", options); }
export function estimateMediationFee(input = {}, options = {}) { return withSnapshot(estimateMediationFeeBase(input, options), "mediation", options); }
export function estimateCompulsoryExecutionFee(input = {}, options = {}) { return withSnapshot(estimateCompulsoryExecutionFeeBase(input, options), "compulsory_execution", options); }
export function estimateTwCourtFees(input = {}, options = {}) {
  const base = estimateTwCourtFeesBase(input, options);
  if (!options || options.verified_statute_snapshot === undefined || options.verified_statute_snapshot === null) return base;
  const procedures = {};
  for (const [k, v] of Object.entries(base.procedures)) procedures[k] = withSnapshot(v, k, options);
  const allVerified = Object.values(procedures).every((p) => p.statute_snapshot_verified === true);
  return { ...base, procedures, statute_snapshot_verified: allVerified, statute_text_pending_bot02: !allVerified };
}
