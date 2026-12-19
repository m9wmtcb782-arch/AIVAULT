/**
 * 藍圖對齊契約（唯讀常數與純函式）。
 *
 * - 第 3 章 三層知識架構：對齊 PR #157（modules/ai-lawyer/data-layer/core/legal-data-contract.mjs）
 *   的 DATA_LAYERS：FIXED_LEGAL_KNOWLEDGE / LIVE_RESEARCH / CASE_MEMORY。
 * - 第 4 章 20 個標準欄位：整合階段（Bot 01）已對齊權威共同契約
 *   modules/ai-lawyer/contracts/legal-version.schema.json 的 required 20 欄，順序一致。
 *   先前推定的 layer / case_id / issuing_authority / ingestion_allowed / excerpt 改列為
 *   OPTIONAL_COMPAT_FIELDS（選填相容欄位，不屬於第四章 20 欄）。
 * - 第 10 章 5 種查證狀態：CONFIRMED / NOT VERIFIED / REQUIRES REVIEW / REJECTED / PENDING。
 * - 第 13 章 5 種執行狀態：MODEL_AVAILABLE / MODEL_UNAVAILABLE / RULE_ONLY / STRUCTURAL_OFFLINE / REQUIRES_REVIEW。
 */
import { DATA_LAYERS } from "../../data-layer/core/legal-data-contract.mjs";

export { DATA_LAYERS };

/** 藍圖三層知識架構 → PR #157 層代碼。 */
export const KNOWLEDGE_LAYERS = Object.freeze({
  fixed_knowledge_base: DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE,
  live_web_search: DATA_LAYERS.LIVE_RESEARCH,
  case_memory: DATA_LAYERS.CASE_MEMORY,
});

/** 第四章 20 個標準欄位（權威：Bot 01 legal-version.schema.json required，順序一致）。 */
export const STANDARD_FIELDS_20 = Object.freeze([
  "record_id",
  "source_id",
  "jurisdiction",
  "document_type",
  "title",
  "citation",
  "source_url",
  "published_at",
  "retrieved_at",
  "effective_from",
  "effective_to",
  "version_label",
  "license_status",
  "verification_status",
  "content_sha256",
  "ingestion_status",
  "verified_at",
  "verified_by",
  "created_at",
  "updated_at",
]);

/** 選填相容欄位：PR #157 / 案件記憶 / 舊 Bot 03 推定清單使用，不屬於第四章 20 欄。 */
export const OPTIONAL_COMPAT_FIELDS = Object.freeze([
  "layer",
  "case_id",
  "issuing_authority",
  "ingestion_allowed",
  "excerpt",
]);

/** 生效區間標準：半開區間 [effective_from, effective_to)，結束日不含；effective_to 為 null 表示未記錄結束日。 */
export const EFFECTIVE_INTERVAL = "[effective_from, effective_to)";

/** 判斷 asOfDate 是否落在版本生效區間內（半開區間）。日期格式不正確時回傳 false。 */
export function isEffectiveAt(record, asOfDate) {
  const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!record || !isDate(asOfDate) || !isDate(record.effective_from)) return false;
  if (record.effective_from > asOfDate) return false;
  if (record.effective_to === null || record.effective_to === undefined) return true;
  return isDate(record.effective_to) && asOfDate < record.effective_to;
}

export const VERIFICATION_STATUSES = Object.freeze(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);

export const EXECUTION_STATUSES = Object.freeze([
  "MODEL_AVAILABLE",
  "MODEL_UNAVAILABLE",
  "RULE_ONLY",
  "STRUCTURAL_OFFLINE",
  "REQUIRES_REVIEW",
]);

export function isVerificationStatus(v) {
  return VERIFICATION_STATUSES.includes(v);
}

export function isExecutionStatus(v) {
  return EXECUTION_STATUSES.includes(v);
}

/**
 * 將 PR #157 / Phase 1 的來源查證狀態對應到藍圖第 10 章 5 種狀態。
 * 任何未知值一律對應為 NOT VERIFIED，絕不升級為 CONFIRMED。
 */
export function toBlueprintVerification(status, extra = {}) {
  if (status === "REJECTED" || extra.rejected === true) return "REJECTED";
  if (status === "REQUIRES_REVIEW" || status === "REQUIRES_VERIFIED_CITATION" || status === "REQUIRES REVIEW") return "REQUIRES REVIEW";
  if (status === "pending_data_integration" || status === "PENDING") return "PENDING";
  if (status === "VERIFIED_LOCAL_DATASET" || status === "VERIFIED" || status === "CONFIRMED") {
    // 已驗證來源仍須人工覆核適用性；只有呼叫端明確完成人工確認才可標 CONFIRMED。
    return extra.human_confirmed === true ? "CONFIRMED" : "REQUIRES REVIEW";
  }
  return "NOT VERIFIED";
}

/** 將舊的分析狀態對應到藍圖第 10 章狀態（REQUIRES TEST / BLOCKED 保留給流程狀態）。 */
export function analysisStatusToBlueprint(status) {
  if (VERIFICATION_STATUSES.includes(status)) return status;
  if (status === "REQUIRES TEST") return "PENDING";
  return "NOT VERIFIED";
}
