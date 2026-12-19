/**
 * 藍圖對齊契約（唯讀常數與純函式）。
 *
 * - 第 3 章 三層知識架構：對齊 PR #157（modules/ai-lawyer/data-layer/core/legal-data-contract.mjs）
 *   的 DATA_LAYERS：FIXED_LEGAL_KNOWLEDGE / LIVE_RESEARCH / CASE_MEMORY。
 * - 第 4 章 20 個標準欄位：依 Bot 01 提供的權威清單（Wave 2）逐字對齊。
 * - 生效期間：一律採半開區間 [effective_from, effective_to)。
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

/** 藍圖第 4 章 20 個標準欄位（Bot 01 權威清單，順序一致）。 */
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

/** 必須有值（非 null、非空字串）的標準欄位；其餘欄位可為 null（未知時保持未知，不得推測）。 */
export const STANDARD_FIELDS_REQUIRED_NON_NULL = Object.freeze([
  "record_id",
  "source_id",
  "jurisdiction",
  "document_type",
  "title",
  "source_url",
  "retrieved_at",
  "version_label",
  "license_status",
  "verification_status",
  "content_sha256",
]);

/**
 * 檢查一筆紀錄是否符合 20 個標準欄位。
 * - 缺少任一標準欄位「鍵」→ 不符合。
 * - 必要欄位為 null 或空字串 → 不符合。
 * - 額外欄位允許存在，並列於 extra_fields。
 */
export function checkStandardFields(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { conformant: false, missing_fields: [...STANDARD_FIELDS_20], null_required_fields: [], extra_fields: [] };
  }
  const missing = STANDARD_FIELDS_20.filter((f) => !(f in record));
  const nullRequired = STANDARD_FIELDS_REQUIRED_NON_NULL.filter(
    (f) => f in record && (record[f] === null || record[f] === undefined || (typeof record[f] === "string" && record[f].trim() === "")),
  );
  const extra = Object.keys(record).filter((k) => !STANDARD_FIELDS_20.includes(k));
  return { conformant: missing.length === 0 && nullRequired.length === 0, missing_fields: missing, null_required_fields: nullRequired, extra_fields: extra };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(v) {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  const d = new Date(v + "T00:00:00.000Z");
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}

/**
 * 半開區間 [effective_from, effective_to) 判斷：
 * 在 targetDate 有效 ⟺ targetDate >= effective_from 且（effective_to 為 null／undefined 或 targetDate < effective_to）。
 * targetDate === effective_from → 有效；targetDate === effective_to → 無效。
 * 日期格式不正確時回傳 false（不推測）。
 */
export function isEffectiveOn(record, targetDate) {
  if (!record || typeof record !== "object") return false;
  if (!isIsoDate(targetDate) || !isIsoDate(record.effective_from)) return false;
  if (targetDate < record.effective_from) return false;
  const to = record.effective_to;
  if (to === null || to === undefined) return true;
  if (!isIsoDate(to)) return false;
  return targetDate < to;
}

/**
 * 在指定日期篩選有效版本。多個版本同時有效時標記 ambiguous，不自動選法。
 */
export function filterEffectiveVersions(records, targetDate) {
  const list = Array.isArray(records) ? records : [];
  const matches = list.filter((r) => isEffectiveOn(r, targetDate));
  return {
    interval: "[effective_from, effective_to)",
    target_date: targetDate,
    matches,
    ambiguous: matches.length > 1,
    status: matches.length === 1 ? "REQUIRES REVIEW" : matches.length === 0 ? "NOT VERIFIED" : "REQUIRES REVIEW",
  };
}

/** 選填相容欄位：PR #157 / 案件記憶 / 舊 Bot 03 推定清單使用，不屬於第四章 20 欄（Bot 01 整合階段加入，保留供跨模組整合測試）。 */
export const OPTIONAL_COMPAT_FIELDS = Object.freeze([
  "layer",
  "case_id",
  "issuing_authority",
  "ingestion_allowed",
  "excerpt",
]);

/** 生效區間標準：半開區間 [effective_from, effective_to)，結束日不含；effective_to 為 null 表示未記錄結束日。 */
export const EFFECTIVE_INTERVAL = "[effective_from, effective_to)";


/** Bot 01 整合階段相容別名：等同 Bot 03 之 isEffectiveOn（半開區間 [effective_from, effective_to)）。 */
export function isEffectiveAt(record, asOfDate) {
  return isEffectiveOn(record, asOfDate);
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
