import { toEngineCitationCompat } from "./status-adapter.mjs";
/**
 * AIVAULT AI LAWYER — immutable legal-source and case-scope contracts.
 * Pure validation helpers only: no database writes, network access, or secrets.
 */

const SHA256 = /^[a-f0-9]{64}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export const DATA_LAYERS = Object.freeze({
  FIXED_LEGAL_KNOWLEDGE: "FIXED_LEGAL_KNOWLEDGE",
  LIVE_RESEARCH: "LIVE_RESEARCH",
  CASE_MEMORY: "CASE_MEMORY",
});

export const LICENSE_STATES = Object.freeze([
  "PUBLIC_DOMAIN",
  "OPEN_LICENSE",
  "LICENSE_REVIEW_REQUIRED",
  "RESTRICTED",
  "UNKNOWN",
]);

export const VERIFICATION_STATES = Object.freeze([
  "VERIFIED",
  "NOT_VERIFIED",
  "REQUIRES_REVIEW",
  "REJECTED",
]);

export class LegalDataContractError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "LegalDataContractError";
    this.code = code;
    this.details = details;
  }
}

function isDate(value) {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const d = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === value;
}

function isInstant(value) {
  return typeof value === "string" && ISO_INSTANT.test(value) && !Number.isNaN(Date.parse(value));
}

/**
 * Validates one immutable source-version record.
 * effective_to is exclusive; null means the version has no recorded end date.
 */
export function validateLegalRecord(record) {
  const errors = [];
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new LegalDataContractError("INVALID_RECORD", "法律資料必須是物件");
  }
  const required = [
    "record_id", "source_id", "layer", "jurisdiction", "document_type",
    "title", "source_url", "retrieved_at", "version_label",
    "license_status", "verification_status", "content_sha256",
  ];
  for (const key of required) {
    if (record[key] === undefined || record[key] === null || record[key] === "") errors.push(key);
  }
  if (errors.length) {
    throw new LegalDataContractError("MISSING_METADATA", "缺少必要來源或版本欄位", { fields: errors });
  }
  if (![DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE, DATA_LAYERS.LIVE_RESEARCH].includes(record.layer)) {
    throw new LegalDataContractError("INVALID_LAYER", "法律來源版本紀錄只允許固定知識庫或即時檢索層");
  }
  if (!isInstant(record.retrieved_at)) {
    throw new LegalDataContractError("INVALID_RETRIEVED_AT", "retrieved_at 必須是含時區的 ISO 8601 時間");
  }
  if (record.layer === DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE && !isDate(record.effective_from)) {
    throw new LegalDataContractError("INVALID_EFFECTIVE_DATE", "固定法律知識庫必須提供 effective_from（YYYY-MM-DD）");
  }
  if (record.effective_from !== null && record.effective_from !== undefined && !isDate(record.effective_from)) {
    throw new LegalDataContractError("INVALID_EFFECTIVE_DATE", "effective_from 必須是 YYYY-MM-DD 或 null");
  }
  if (record.effective_to !== null && record.effective_to !== undefined && !isDate(record.effective_to)) {
    throw new LegalDataContractError("INVALID_EFFECTIVE_DATE", "effective_to 必須是 YYYY-MM-DD 或 null");
  }
  if (record.effective_to && record.effective_from && record.effective_to <= record.effective_from) {
    throw new LegalDataContractError("INVALID_EFFECTIVE_RANGE", "effective_to 必須晚於 effective_from；結束日採不含端點");
  }
  if (record.published_at !== null && record.published_at !== undefined && !isDate(record.published_at)) {
    throw new LegalDataContractError("INVALID_PUBLISHED_AT", "published_at 必須是 YYYY-MM-DD 或 null");
  }
  let sourceUrl;
  try { sourceUrl = new URL(record.source_url); } catch { sourceUrl = null; }
  if (!sourceUrl || sourceUrl.protocol !== "https:") {
    throw new LegalDataContractError("INVALID_SOURCE_URL", "source_url 必須是有效 HTTPS 網址");
  }
  if (!SHA256.test(record.content_sha256)) {
    throw new LegalDataContractError("INVALID_CONTENT_HASH", "content_sha256 必須是 64 位 SHA-256");
  }
  if (!LICENSE_STATES.includes(record.license_status)) {
    throw new LegalDataContractError("INVALID_LICENSE_STATE", "未識別的授權狀態");
  }
  if (!VERIFICATION_STATES.includes(record.verification_status)) {
    throw new LegalDataContractError("INVALID_VERIFICATION_STATE", "未識別的查證狀態");
  }
  if (record.ingestion_allowed === true && !["PUBLIC_DOMAIN", "OPEN_LICENSE"].includes(record.license_status)) {
    throw new LegalDataContractError("LICENSE_BLOCK", "只有已確認公有領域或開放授權資料可標示為允許匯入");
  }
  return Object.freeze({ ...record });
}

/**
 * Append-only in-memory merge rule for testing and ingestion planning.
 * Existing version rows are never updated or replaced.
 */
export function appendLegalVersion(existingRecords, candidate) {
  const next = validateLegalRecord(candidate);
  if (next.layer !== DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE) {
    throw new LegalDataContractError("NOT_A_LEGAL_VERSION", "appendLegalVersion 僅接受固定法律知識庫版本");
  }
  const current = Array.isArray(existingRecords) ? existingRecords : [];
  const sameRecord = current.find((r) => r.record_id === next.record_id);
  if (sameRecord) {
    if (sameRecord.content_sha256 === next.content_sha256) {
      return { records: current.slice(), action: "IDEMPOTENT_DUPLICATE" };
    }
    throw new LegalDataContractError("IMMUTABLE_VERSION_CONFLICT", "同一 record_id 不允許覆寫不同內容；請建立新的版本 record_id");
  }
  const sameVersion = current.find((r) =>
    r.source_id === next.source_id &&
    r.jurisdiction === next.jurisdiction &&
    r.version_label === next.version_label &&
    r.document_type === next.document_type
  );
  if (sameVersion && sameVersion.content_sha256 !== next.content_sha256) {
    throw new LegalDataContractError("VERSION_COLLISION", "同一來源版本標籤出現不同雜湊，必須先人工查證，不能覆蓋");
  }
  return { records: [...current, next], action: "APPENDED_NEW_VERSION" };
}

/** Resolve the legal text effective on a specified date; ambiguity blocks selection. */
export function selectApplicableLegalVersion(records, asOfDate) {
  if (!isDate(asOfDate)) {
    throw new LegalDataContractError("INVALID_AS_OF_DATE", "asOfDate 必須是 YYYY-MM-DD");
  }
  const matches = (Array.isArray(records) ? records : []).filter((r) =>
    r.layer === DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE &&
    isDate(r.effective_from) &&
    r.effective_from <= asOfDate &&
    (!r.effective_to || asOfDate < r.effective_to)
  );
  if (matches.length === 0) {
    return { status: "NOT_VERIFIED", record: null, reason: "NO_EFFECTIVE_VERSION_FOUND" };
  }
  if (matches.length > 1) {
    throw new LegalDataContractError("AMBIGUOUS_EFFECTIVE_VERSION", "指定日期存在多個適用版本，停止自動選法", {
      record_ids: matches.map((r) => r.record_id),
    });
  }
  return {
    status: matches[0].verification_status === "VERIFIED" ? "VERIFIED" : "NOT_VERIFIED",
    record: matches[0],
    reason: matches[0].verification_status === "VERIFIED" ? null : "SOURCE_NOT_VERIFIED",
  };
}

/**
 * Case-memory records must carry case_id. This function deliberately rejects
 * mixed-case result sets instead of silently returning another client's data.
 * Membership/ownership authorization must still be enforced by the API and RLS.
 */
export function assertCaseMemoryScope(records, requestedCaseId) {
  if (typeof requestedCaseId !== "string" || !requestedCaseId.trim()) {
    throw new LegalDataContractError("CASE_ID_REQUIRED", "案件記憶查詢必須提供 case_id");
  }
  const rows = Array.isArray(records) ? records : [];
  const foreign = rows.filter((r) => r && r.layer === DATA_LAYERS.CASE_MEMORY && r.case_id !== requestedCaseId);
  if (foreign.length) {
    throw new LegalDataContractError("CROSS_CASE_DATA_LEAK", "偵測到其他案件資料，拒絕整批回傳", {
      rejected_count: foreign.length,
    });
  }
  return rows.filter((r) => r && r.layer === DATA_LAYERS.CASE_MEMORY && r.case_id === requestedCaseId);
}

/** Map a validated immutable source record into Bot 03's LegalSourceCitation shape. */
function toEngineCitationLegacy(record) {
  const r = validateLegalRecord(record);
  const knownTypes = new Set(["statute", "regulation", "precedent", "judgment", "interpretation", "administrative"]);
  const licenseAllowsUse = ["PUBLIC_DOMAIN", "OPEN_LICENSE"].includes(r.license_status);
  const verification = r.verification_status === "VERIFIED" && licenseAllowsUse
    ? "VERIFIED_LOCAL_DATASET"
    : r.verification_status === "REQUIRES_REVIEW"
      ? "REQUIRES_VERIFIED_CITATION"
      : r.verification_status === "REJECTED"
        ? "NOT VERIFIED"
        : r.verification_status === "NOT_VERIFIED"
          ? "NOT VERIFIED"
          : "pending_data_integration";
  return {
    source_id: r.source_id,
    record_id: r.record_id,
    source_type: knownTypes.has(r.document_type) ? r.document_type : "other",
    title: r.title,
    citation: r.citation ?? null,
    jurisdiction: r.jurisdiction,
    source_url: r.source_url,
    sha256: r.content_sha256,
    content_sha256: r.content_sha256,
    version_label: r.version_label,
    published_at: r.published_at ?? null,
    retrieved_at: r.retrieved_at,
    effective_from: r.effective_from ?? null,
    effective_to: r.effective_to ?? null,
    license_status: r.license_status,
    excerpt: r.excerpt ?? null,
    verification_status: verification,
    ...(verification === "pending_data_integration" ? { pending_reason: "來源尚未完成查證，不得作為已驗證法源。" } : {}),
  };
}

/**
 * Wave 3：接受 PR #157 舊格式，也接受 Bot 02 標準 20 欄紀錄與第十章 5 種查證狀態
 * （CONFIRMED / NOT VERIFIED / REQUIRES REVIEW / REJECTED / PENDING）。
 * 舊格式（有 layer 且為舊詞彙）的輸出與原本完全相同；其他格式交由 status-adapter 寬鬆轉接，不丟錯。
 */
export function toEngineCitation(record) {
  const r = record && typeof record === "object" ? record : {};
  const legacy = r.layer !== undefined && ["VERIFIED", "NOT_VERIFIED", "REQUIRES_REVIEW", "REJECTED"].includes(r.verification_status);
  if (legacy) return toEngineCitationLegacy(record);
  return toEngineCitationCompat(record);
}
