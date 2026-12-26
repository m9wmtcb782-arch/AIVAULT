/**
 * AIVAULT AI LAWYER — Bot 02
 * 將解析後的 MOJ 法規版本轉成第四章標準 20 欄位紀錄，並以 versioning-core 做去重與衝突判斷。
 */

import { contentSha256, validateStandardRecord, classifyIncomingVersion } from "../core/versioning-core.mjs";

export const MOJ_SOURCE_KEY = "TW_MOJ_LAW_OPENAPI_CH_LAW";

/** 確定性 UUID（由名稱雜湊產生，RFC 4122 v5 形式），讓同一版本重跑時 record_id 不變 */
export function deterministicUuid(name) {
  const h = contentSha256("aivault-ai-lawyer:" + name).split("");
  h[12] = "5";
  const v = (parseInt(h[16], 16) & 0x3) | 0x8;
  h[16] = v.toString(16);
  const s = h.join("").slice(0, 32);
  return [s.slice(0, 8), s.slice(8, 12), s.slice(12, 16), s.slice(16, 20), s.slice(20, 32)].join("-");
}

export function toStandardRecord(parsed, { retrieved_at, source_update_label = null } = {}) {
  const { statute, version } = parsed;
  const rec = {
    record_id: deterministicUuid([MOJ_SOURCE_KEY, statute.statute_code, version.version_label, version.content_sha256].join("|")),
    source_id: MOJ_SOURCE_KEY + ":" + statute.statute_code,
    jurisdiction: "TW",
    document_type: statute.law_level === "constitution" ? "constitution" : statute.law_level === "order" ? "regulation" : "statute",
    title: statute.title,
    citation: statute.statute_code,
    source_url: statute.official_url,
    published_at: null,
    retrieved_at,
    effective_from: version.effective_from,
    effective_to: version.effective_to,
    version_label: version.version_label,
    license_status: "OPEN_LICENSE",
    verification_status: "PENDING",
    content_sha256: version.content_sha256,
    ingestion_status: "PENDING",
    verified_at: null,
    verified_by: null,
    created_at: retrieved_at,
    updated_at: retrieved_at,
  };
  const v = validateStandardRecord({ ...rec, layer: "FIXED_LEGAL_KNOWLEDGE", content_text: version.full_text });
  return { record: { ...v.record, record_id: deterministicUuid([MOJ_SOURCE_KEY, statute.statute_code, version.version_label, version.content_sha256].join("|")), license_name: "政府資料開放授權條款-第1版", source_update_label }, validation: v };
}

/** 規劃匯入動作（不修改 existing） */
export function planIngest(existingRecords, candidate) {
  return classifyIncomingVersion(existingRecords, candidate);
}
