/**
 * Wave 3：資料層 → 推理引擎的跨模組狀態轉接（純函式，不連網、不寫資料庫、不含金鑰）。
 *
 * - normalizeIngestionStatus：同時接受 Bot 02 小寫值與 Bot 01/04 大寫值，統一為大寫標準值，不丟出錯誤。
 * - normalizeVerificationStatus：同時接受第十章 5 種狀態與 PR #157／舊引擎詞彙，統一為第十章 5 種狀態。
 * - toEngineCitationCompat / adaptDataLayerRecordsToLegalSources：把 Bot 02 標準 20 欄紀錄轉成
 *   Master Brain legal_sources 可通過驗證的引擎引用格式，並保留原始狀態與第十章狀態。
 */
import { toEngineCitation } from "./legal-data-contract.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const CANONICAL_INGESTION_STATUSES = Object.freeze([
  "PENDING", "INGESTED", "SKIPPED_DUPLICATE", "HALTED_VERSION_CONFLICT", "REJECTED", "FAILED", "QUARANTINED",
]);

const INGESTION_MAP = Object.freeze({
  pending: "PENDING",
  ingested: "INGESTED",
  skipped_duplicate: "SKIPPED_DUPLICATE",
  halted_conflict: "HALTED_VERSION_CONFLICT",
  halted_version_conflict: "HALTED_VERSION_CONFLICT",
  rejected: "REJECTED",
  failed: "FAILED",
  quarantined: "QUARANTINED",
});

export const CHAPTER10_VERIFICATION_STATUSES = Object.freeze(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);

const VERIFICATION_MAP = Object.freeze({
  CONFIRMED: "CONFIRMED",
  VERIFIED: "CONFIRMED",
  VERIFIED_LOCAL_DATASET: "CONFIRMED",
  "NOT VERIFIED": "NOT VERIFIED",
  NOT_VERIFIED: "NOT VERIFIED",
  "REQUIRES REVIEW": "REQUIRES REVIEW",
  REQUIRES_REVIEW: "REQUIRES REVIEW",
  REQUIRES_VERIFIED_CITATION: "REQUIRES REVIEW",
  REJECTED: "REJECTED",
  PENDING: "PENDING",
  pending_data_integration: "PENDING",
});

function key(v) {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * 統一 ingestion_status 為大寫標準值。
 * 未知、空白或非字串：回傳 PENDING 並標記 recognized: false（不丟錯）。
 * @returns {{ ingestion_status: string, original: unknown, recognized: boolean, reason: string|null }}
 */
export function normalizeIngestionStatus(value, options = {}) {
  const raw = key(value);
  if (!raw) {
    return { ingestion_status: options.defaultStatus || "PENDING", original: value ?? null, recognized: false, reason: "MISSING_INGESTION_STATUS" };
  }
  const mapped = INGESTION_MAP[raw.toLowerCase().replace(/[\s-]+/g, "_")];
  if (mapped) return { ingestion_status: mapped, original: value, recognized: true, reason: null };
  return { ingestion_status: options.defaultStatus || "PENDING", original: value, recognized: false, reason: "UNKNOWN_INGESTION_STATUS" };
}

/** 統一查證狀態為第十章 5 種狀態；未知值回 NOT VERIFIED，不丟錯。 */
export function normalizeVerificationStatus(value) {
  const raw = key(value);
  if (!raw) return { verification_status: "NOT VERIFIED", original: value ?? null, recognized: false };
  const mapped = VERIFICATION_MAP[raw] || VERIFICATION_MAP[raw.toUpperCase().replace(/[\s-]+/g, "_")] || VERIFICATION_MAP[raw.toLowerCase()];
  return mapped
    ? { verification_status: mapped, original: value, recognized: true }
    : { verification_status: "NOT VERIFIED", original: value, recognized: false };
}

function engineStatusFor(chapter10, record) {
  const licenseAllowsUse = ["PUBLIC_DOMAIN", "OPEN_LICENSE"].includes(record.license_status);
  const hashOk = SHA256.test(key(record.content_sha256) || key(record.sha256));
  const urlOk = /^https:\/\//i.test(key(record.source_url));
  if (chapter10 === "CONFIRMED") return licenseAllowsUse && hashOk && urlOk ? "VERIFIED_LOCAL_DATASET" : "REQUIRES_VERIFIED_CITATION";
  if (chapter10 === "REQUIRES REVIEW") return "REQUIRES_VERIFIED_CITATION";
  if (chapter10 === "PENDING") return "pending_data_integration";
  return "NOT VERIFIED"; // NOT VERIFIED 與 REJECTED 都不得作為已驗證法源
}

function isLegacyPr157Record(r) {
  return r && typeof r === "object" && r.layer !== undefined && ["VERIFIED", "NOT_VERIFIED", "REQUIRES_REVIEW", "REJECTED"].includes(r.verification_status);
}

function str(v) {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * 轉接版 toEngineCitation：
 * - PR #157 格式（有 layer 且為舊詞彙）沿用原本 toEngineCitation，結果完全不變。
 * - Bot 02 標準 20 欄紀錄（第十章狀態、可無 layer、content_sha256 可為 null）：寬鬆轉接，不丟錯。
 */
export function toEngineCitationCompat(record) {
  const r = record && typeof record === "object" && !Array.isArray(record) ? record : {};
  if (isLegacyPr157Record(r)) {
    try {
      const legacy = toEngineCitation(r);
      const ing = normalizeIngestionStatus(r.ingestion_status);
      return {
        ...legacy,
        blueprint_verification_status: normalizeVerificationStatus(r.verification_status).verification_status,
        source_verification_status: r.verification_status,
        ingestion_status: r.ingestion_status === undefined || r.ingestion_status === null ? null : ing.ingestion_status,
        adapter_warnings: [],
      };
    } catch (err) {
      // 舊格式驗證失敗時改走寬鬆轉接，並記錄原因。
      return { ...looseCitation(r), adapter_warnings: ["LEGACY_VALIDATION_FAILED:" + ((err && err.code) || "UNKNOWN")] };
    }
  }
  return looseCitation(r);
}

function looseCitation(r) {
  const warnings = [];
  const ver = normalizeVerificationStatus(r.verification_status);
  if (!ver.recognized) warnings.push("UNRECOGNIZED_VERIFICATION_STATUS");
  const ing = normalizeIngestionStatus(r.ingestion_status);
  if (r.ingestion_status !== undefined && r.ingestion_status !== null && !ing.recognized) warnings.push("UNRECOGNIZED_INGESTION_STATUS");
  if (ing.ingestion_status === "HALTED_VERSION_CONFLICT" || ing.ingestion_status === "QUARANTINED" || ing.ingestion_status === "FAILED") {
    warnings.push("INGESTION_" + ing.ingestion_status);
  }
  let chapter10 = ver.verification_status;
  if ((ing.ingestion_status === "HALTED_VERSION_CONFLICT" || ing.ingestion_status === "QUARANTINED") && chapter10 !== "REJECTED") {
    chapter10 = "REQUIRES REVIEW";
  }
  const knownTypes = new Set(["statute", "regulation", "precedent", "judgment", "interpretation", "administrative"]);
  const docType = str(r.document_type) || str(r.source_type);
  const hash = str(r.content_sha256) || str(r.sha256);
  const dateOrNull = (v) => (typeof v === "string" && DATE.test(v) ? v : null);
  const verification = engineStatusFor(chapter10, r);
  const out = {
    source_id: str(r.source_id) || str(r.record_id) || "unknown-source",
    record_id: str(r.record_id),
    source_type: knownTypes.has(docType) ? docType : docType === "administrative_rule" ? "administrative" : "other",
    title: str(r.title),
    citation: str(r.citation),
    jurisdiction: str(r.jurisdiction) || "TW",
    source_url: str(r.source_url),
    sha256: hash,
    content_sha256: hash,
    version_label: str(r.version_label),
    published_at: dateOrNull(r.published_at),
    retrieved_at: str(r.retrieved_at),
    effective_from: dateOrNull(r.effective_from),
    effective_to: dateOrNull(r.effective_to),
    license_status: str(r.license_status) || "UNKNOWN",
    excerpt: str(r.excerpt),
    case_number: str(r.case_number),
    verification_status: verification,
    blueprint_verification_status: chapter10,
    source_verification_status: r.verification_status ?? null,
    ingestion_status: r.ingestion_status === undefined || r.ingestion_status === null ? null : ing.ingestion_status,
    source_ingestion_status: r.ingestion_status ?? null,
    adapter_warnings: warnings,
  };
  if (verification === "pending_data_integration") out.pending_reason = "來源尚未完成查證，不得作為已驗證法源。";
  if (chapter10 === "REJECTED") out.adapter_warnings = [...warnings, "SOURCE_REJECTED"];
  return out;
}

/** 將資料層紀錄陣列轉成 Master Brain legal_sources。 */
export function adaptDataLayerRecordsToLegalSources(records) {
  return (Array.isArray(records) ? records : []).filter((r) => r && typeof r === "object").map(toEngineCitationCompat);
}
