/**
 * Wave 4：可擴充的全球法域登錄表。
 *
 * - TW 為 Phase 1 預設法域，已有臺灣法定期間規則與臺灣文書模板。
 * - US / JP / EU / SG 目前只是可擴充骨架（SKELETON_ONLY），沒有任何法定期間規則或模板，
 *   不代表已收錄這些法域的法律內容。
 * - 跨境誤用防護：只有明確為 TW 的法域才可套用臺灣法定期間公式；其他法域、多法域或未知法域一律阻擋。
 * 本模組不連網、不含任何法律資料內容。
 */

export const DEFAULT_JURISDICTION = "TW";

const skeleton = (code, name, legal_system, primary_languages, pending) => Object.freeze({
  code,
  name,
  phase_status: "SKELETON_ONLY",
  statutory_period_rules_available: false,
  legal_system,
  primary_languages: Object.freeze(primary_languages),
  supported_templates: Object.freeze([]),
  pending_data_sources: Object.freeze(pending),
  verification_status: "PENDING",
});

export const JURISDICTION_REGISTRY = Object.freeze({
  TW: Object.freeze({
    code: "TW",
    name: "臺灣",
    phase_status: "PHASE1_ACTIVE",
    statutory_period_rules_available: true,
    legal_system: "civil_law",
    primary_languages: Object.freeze(["zh-TW"]),
    statutory_period_rules_module: "modules/ai-lawyer/reasoning/rules/tw-statutory-periods.mjs",
    templates_module: "modules/ai-lawyer/reasoning/templates/tw-legal-documents.mjs",
    supported_templates: Object.freeze(["civil_complaint", "answer_brief", "legal_attest_letter", "attorney_demand_letter", "settlement_agreement"]),
    pending_data_sources: Object.freeze(["Bot 02 真實法規／判決版本資料"]),
    verification_status: "REQUIRES REVIEW",
  }),
  US: skeleton("US", "美國", "common_law", ["en"], ["美國聯邦與各州法規資料來源（尚未選定）"]),
  JP: skeleton("JP", "日本", "civil_law", ["ja"], ["日本法令資料來源（尚未選定）"]),
  EU: skeleton("EU", "歐盟", "mixed_supranational", ["en", "fr", "de"], ["歐盟法規資料來源（尚未選定）"]),
  SG: skeleton("SG", "新加坡", "common_law", ["en"], ["新加坡法規資料來源（尚未選定）"]),
});

export const REGISTERED_JURISDICTIONS = Object.freeze(Object.keys(JURISDICTION_REGISTRY));

export function getJurisdiction(code) {
  const c = typeof code === "string" ? code.trim().toUpperCase() : "";
  return JURISDICTION_REGISTRY[c] || null;
}

export function listJurisdictions() {
  return REGISTERED_JURISDICTIONS.map((c) => JURISDICTION_REGISTRY[c]);
}

/** 註冊新法域骨架（記憶體內；不覆寫既有法域）。 */
export function registerJurisdictionSkeleton(entry) {
  if (!entry || typeof entry !== "object" || typeof entry.code !== "string" || !entry.code.trim()) {
    throw new TypeError("法域骨架必須提供 code");
  }
  const code = entry.code.trim().toUpperCase();
  if (JURISDICTION_REGISTRY[code]) return { registered: false, reason: "ALREADY_REGISTERED", code };
  return {
    registered: true,
    code,
    entry: skeleton(code, entry.name || code, entry.legal_system || "unknown", Array.isArray(entry.primary_languages) ? entry.primary_languages : [], Array.isArray(entry.pending_data_sources) ? entry.pending_data_sources : []),
    note: "骨架僅供呼叫端保存；內建登錄表維持不變。",
  };
}

export const CROSS_BORDER_JURISDICTION_WARNING =
  "跨境管轄權提示：本案法域不是臺灣（或為多法域／未知法域），不得套用臺灣法定期間與時效公式，也不計算任何臺灣期限日期；須由熟悉該法域法律的專業人士確認適用法律與期間。";

export const GOVERNING_LAW_NOTICE =
  "準據法提示：跨境或非臺灣案件的準據法、管轄法院與程序期間，須依涉外民事法律適用法、契約準據法約定及各該法域規定判斷；本系統不會以臺灣法代替其他法域的法律。";

/**
 * 判斷是否可以使用臺灣法定期間公式。
 * 未提供 jurisdiction（undefined / null / 空字串）時，沿用 Phase 1 預設 TW。
 */
export function checkTwFormulaApplicability(jurisdiction) {
  let codes;
  if (jurisdiction === undefined || jurisdiction === null || (typeof jurisdiction === "string" && !jurisdiction.trim())) {
    codes = [DEFAULT_JURISDICTION];
  } else if (Array.isArray(jurisdiction)) {
    codes = jurisdiction.map((j) => (typeof j === "string" ? j.trim().toUpperCase() : "")).filter(Boolean);
    if (!codes.length) codes = ["UNKNOWN"];
  } else if (typeof jurisdiction === "string") {
    codes = jurisdiction.split(/[,;/、+\s]+/).map((j) => j.trim().toUpperCase()).filter(Boolean);
  } else {
    codes = ["UNKNOWN"];
  }
  const multi = codes.length > 1;
  const twOnly = !multi && codes[0] === "TW";
  const known = codes.every((c) => !!JURISDICTION_REGISTRY[c]);
  return {
    jurisdiction_input: jurisdiction ?? null,
    jurisdiction_codes: codes,
    multi_jurisdiction: multi,
    registered: known,
    tw_formula_allowed: twOnly,
    tw_formula_blocked: !twOnly,
    reason: twOnly ? null : multi ? "MULTI_JURISDICTION" : known ? "NON_TW_JURISDICTION" : "UNKNOWN_JURISDICTION",
    cross_border_jurisdiction_warning: twOnly ? null : CROSS_BORDER_JURISDICTION_WARNING,
    governing_law_notice: twOnly ? null : GOVERNING_LAW_NOTICE,
  };
}
