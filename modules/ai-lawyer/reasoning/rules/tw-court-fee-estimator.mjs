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

export const REFERENCE_ONLY_NOTICE = "僅供參考，以司法院最新公告標準與法院裁定為準";

export const TW_FEE_PROCEDURES = Object.freeze(["civil_first_instance", "civil_second_third_instance", "payment_order", "provisional_attachment", "mediation"]);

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
  mediation: Object.freeze([
    Object.freeze({ up_to: 100000, fee: 1000 }),
    Object.freeze({ up_to: 500000, fee: 2000 }),
    Object.freeze({ up_to: 1000000, fee: 3000 }),
    Object.freeze({ up_to: null, fee: 5000 }),
  ]),
});

const txt = (v) => (typeof v === "string" ? v.trim() : "");

function labels() {
  return {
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
    ...labels(),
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
    ...labels(),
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
    const units = Math.ceil(portion / 100);
    const sub = Math.round(units * t.rate_per_100 * 100) / 100;
    breakdown.push({ tier: i + 1, range: t.from + " – " + (t.up_to ?? "以上"), portion, units_of_100: units, rate_per_100: t.rate_per_100, subtotal: sub, formula: "ceil(" + portion + " / 100) × " + t.rate_per_100 + " = " + sub });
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

export function estimateCivilFirstInstanceFee(input = {}, options = {}) {
  const p = prep("civil_first_instance", input, options);
  if (p.error) return p.error;
  const a = parseAmount(input.claim_amount_twd ?? input.dispute_amount_twd);
  if (!a.ok) return amountError("civil_first_instance", a.reason, p.jurisdiction);
  const r = progressive(a.amount, p.schedule.civil_progressive);
  return { procedure: "civil_first_instance", jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, calculation_status: "COMPUTED_REFERENCE_ONLY", claim_amount_twd: a.amount, estimated_fee_twd: r.total, breakdown: r.breakdown, schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...labels() };
}

export function estimateCivilAppealFee(input = {}, options = {}) {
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
    schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...labels(),
  };
}

function fixedFee(procedure, input, options, key, extra = {}) {
  const p = prep(procedure, input, options);
  if (p.error) return p.error;
  const fee = p.schedule[key];
  return { procedure, jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, calculation_status: "COMPUTED_REFERENCE_ONLY", estimated_fee_twd: fee, breakdown: [{ tier: "fixed", formula: "參考固定聲請費 " + fee + " 元", subtotal: fee }], schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...extra, ...labels() };
}

export function estimatePaymentOrderFee(input = {}, options = {}) {
  return fixedFee("payment_order", input, options, "payment_order_fee", { latest_promulgation_disclaimer: REFERENCE_ONLY_NOTICE });
}

export function estimateProvisionalAttachmentFee(input = {}, options = {}) {
  return fixedFee("provisional_attachment", input, options, "provisional_attachment_fee", {
    latest_promulgation_disclaimer: REFERENCE_ONLY_NOTICE,
    security_deposit_twd: null,
    security_deposit_notice: "假扣押擔保金由法院裁定，本估算不計算也不推測擔保金金額。",
  });
}

export function estimateMediationFee(input = {}, options = {}) {
  const p = prep("mediation", input, options);
  if (p.error) return p.error;
  const raw = input.claim_amount_twd ?? input.dispute_amount_twd;
  const a = parseAmount(raw);
  if (!a.ok) {
    if (a.reason === "claim_amount_missing") {
      return { procedure: "mediation", jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, calculation_status: "COMPUTED_REFERENCE_ONLY", claim_amount_twd: null, estimated_fee_twd: 0, breakdown: [{ tier: "no_amount", formula: "未表明金額之調解參考：0 元（待最新公告確認）", subtotal: 0 }], latest_promulgation_disclaimer: REFERENCE_ONLY_NOTICE, schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...labels() };
    }
    return amountError("mediation", a.reason, p.jurisdiction);
  }
  const tier = p.schedule.mediation.find((t) => t.up_to === null || a.amount <= t.up_to);
  return { procedure: "mediation", jurisdiction: p.jurisdiction, tw_fee_calculation_blocked: false, calculation_status: "COMPUTED_REFERENCE_ONLY", claim_amount_twd: a.amount, estimated_fee_twd: tier.fee, breakdown: [{ tier: "mediation", range_up_to: tier.up_to, formula: "金額 " + a.amount + " 落在級距上限 " + (tier.up_to ?? "以上") + "，參考費用 " + tier.fee + " 元", subtotal: tier.fee }], latest_promulgation_disclaimer: REFERENCE_ONLY_NOTICE, schedule_id: p.schedule.schedule_id, schedule_status: p.schedule.schedule_status, ...labels() };
}

/** 一次估算全部 5 種程序。 */
export function estimateTwCourtFees(input = {}, options = {}) {
  const i = input && typeof input === "object" ? input : {};
  const procedures = {
    civil_first_instance: estimateCivilFirstInstanceFee(i, options),
    civil_second_third_instance: estimateCivilAppealFee(i, options),
    payment_order: estimatePaymentOrderFee(i, options),
    provisional_attachment: estimateProvisionalAttachmentFee(i, options),
    mediation: estimateMediationFee(i, options),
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
    ...labels(),
  };
}
