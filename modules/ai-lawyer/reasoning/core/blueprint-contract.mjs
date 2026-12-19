/**
 * 藍圖對齊契約（唯讀常數與純函式）。
 *
 * - 第 3 章 三層知識架構：對齊 PR #157（modules/ai-lawyer/data-layer/core/legal-data-contract.mjs）
 *   的 DATA_LAYERS：FIXED_LEGAL_KNOWLEDGE / LIVE_RESEARCH / CASE_MEMORY。
 * - 第 4 章 20 個標準欄位：PR #157 契約中出現的資料欄位共 18 個，加上既有暗星法律資料表使用的
 *   content_hash_sha256 與架構文件列出的 issuing_authority，合成 20 個標準欄位。
 *   藍圖原文未在 repo 內，此清單待 Bot 01 對照藍圖原文確認。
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

export const STANDARD_FIELDS_20 = Object.freeze([
  "record_id",
  "source_id",
  "layer",
  "case_id",
  "jurisdiction",
  "document_type",
  "title",
  "citation",
  "issuing_authority",
  "source_url",
  "retrieved_at",
  "published_at",
  "effective_from",
  "effective_to",
  "version_label",
  "license_status",
  "ingestion_allowed",
  "verification_status",
  "content_sha256",
  "excerpt",
]);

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
