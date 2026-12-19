/**
 * AIVAULT AI LAWYER — Bot 02（Wave 6）
 * 統一來源追溯清單（provenance manifest）產生與驗證 — 對應驗收項目 #7
 *
 * - 彙整三層：Layer 1 固定法律知識（法規／裁判）、Layer 2 公開新聞／輿情中繼資料、Layer 3 案件證據與推理稽核快照。
 * - manifest_sha256 = SHA-256(排序鍵標準 JSON(清單去掉 manifest_sha256))，與 Bot 03 snapshot_sha256 同一套 canonicalJson。
 * - Layer 2 必須 full_text_allowed === false，且不得為 CONFIRMED。
 * - Layer 3 證據層級 DISPLAY_IMAGE / OCR_RESULT / CONFIRMED_EVIDENCE；未經確認的 OCR 明確標記 unconfirmed_ocr。
 * - 純離線，不連網、不寫資料庫。
 */
import { createHash } from "node:crypto";
import { canonicalJson, computeSnapshotSha256, verifyReasoningAuditSnapshot, REASONING_SNAPSHOT_VERSION } from "../case-memory/case-memory-store.mjs";

export const MANIFEST_VERSION = "provenance-manifest-v1";
export const VERIFICATION_STATUSES = Object.freeze(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);
export const EVIDENCE_TIERS = Object.freeze(["DISPLAY_IMAGE", "OCR_RESULT", "CONFIRMED_EVIDENCE"]);
const LAYER2_ALLOWED = Object.freeze(["NOT VERIFIED", "REQUIRES REVIEW", "PENDING", "REJECTED"]);
const LICENSE = Object.freeze(["PUBLIC_DOMAIN", "OPEN_LICENSE", "LICENSE_REVIEW_REQUIRED", "RESTRICTED", "UNKNOWN"]);
const SHA_RE = /^[0-9a-f]{64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export class ProvenanceError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.code = code;
    Object.assign(this, details);
  }
}

const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const list = (v) => (Array.isArray(v) ? v : []);
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o?.[k] === undefined ? null : o[k]]));
const byKey = (k) => (a, b) => String(a[k] ?? "").localeCompare(String(b[k] ?? ""));

function layer1Entry(r) {
  const e = pick(r, ["record_id", "source_id", "jurisdiction", "document_type", "title", "citation", "source_url", "version_label", "effective_from", "effective_to", "verification_status", "content_sha256", "license_status"]);
  return { layer: "FIXED_LEGAL_KNOWLEDGE", ...e, effective_interval: "[" + (e.effective_from ?? "未知") + ", " + (e.effective_to ?? "開放") + ")" };
}

function layer2Entry(r) {
  if (r?.verification_status === "CONFIRMED") throw new ProvenanceError("LAYER2_CONFIRMED_NOT_ALLOWED", { source_url: r?.source_url ?? null });
  if (r?.full_text_allowed !== false) throw new ProvenanceError("LAYER2_FULL_TEXT_FLAG_REQUIRED", { source_url: r?.source_url ?? null });
  if (["full_text", "content_text", "body", "content"].some((k) => r?.[k] !== undefined && r?.[k] !== null && r?.[k] !== "")) throw new ProvenanceError("PUBLIC_FULL_TEXT_NOT_ALLOWED", { source_url: r?.source_url ?? null });
  const e = pick(r, ["record_id", "source_id", "document_type", "title", "source_url", "published_at", "retrieved_at", "verification_status", "content_sha256", "license_status"]);
  return { layer: "LIVE_RESEARCH", ...e, verification_status: e.verification_status ?? "NOT VERIFIED", full_text_allowed: false, metadata_only: true };
}

function layer3EvidenceEntry(r) {
  const tier = r?.evidence_tier ?? null;
  return {
    layer: "CASE_MEMORY",
    kind: "evidence",
    evidence_id: r?.id ?? r?.evidence_id ?? null,
    case_id: r?.case_id ?? null,
    evidence_tier: tier,
    file_name: r?.file_name ?? null,
    content_sha256: r?.content_sha256 ?? null,
    confirmed_by_user: r?.confirmed_by_user ?? null,
    confirmed_at: r?.confirmed_at ?? null,
    unconfirmed_ocr: tier === "OCR_RESULT",
    tier_note: tier === "OCR_RESULT" ? "OCR 結果尚未經使用者確認，不是已確認證據" : tier === "DISPLAY_IMAGE" ? "僅為顯示影像，尚未 OCR 或確認" : tier === "CONFIRMED_EVIDENCE" ? "已由使用者明確確認" : "未知層級",
  };
}

function layer3SnapshotEntry(row) {
  const isRow = row?.snapshot_payload && typeof row.snapshot_payload === "object";
  const payload = isRow ? row.snapshot_payload : row;
  const sha = row?.snapshot_sha256 ?? payload?.snapshot_sha256 ?? null;
  const v = verifyReasoningAuditSnapshot(isRow ? { snapshot_payload: payload, snapshot_sha256: sha } : payload);
  return {
    layer: "CASE_MEMORY",
    kind: "reasoning_audit_snapshot",
    snapshot_id: isRow ? (row.id ?? null) : null,
    case_id: row?.case_id ?? payload?.case_id ?? null,
    snapshot_version: payload?.snapshot_version ?? null,
    snapshot_sha256: sha,
    computed_snapshot_sha256: payload && typeof payload === "object" ? computeSnapshotSha256(payload) : null,
    snapshot_hash_valid: v.valid,
    snapshot_hash_reason: v.reason,
  };
}

function summarize(m) {
  const by_verification_status = Object.fromEntries(VERIFICATION_STATUSES.map((s) => [s, 0]));
  for (const e of [...m.layers.layer1_fixed_legal_knowledge, ...m.layers.layer2_live_research]) {
    if (e.verification_status in by_verification_status) by_verification_status[e.verification_status] += 1;
  }
  const ev = m.layers.layer3_case_memory.evidence;
  return {
    by_layer: {
      layer1_fixed_legal_knowledge: m.layers.layer1_fixed_legal_knowledge.length,
      layer2_live_research: m.layers.layer2_live_research.length,
      layer3_evidence: ev.length,
      layer3_audit_snapshots: m.layers.layer3_case_memory.audit_snapshots.length,
    },
    by_verification_status,
    layer3_evidence_by_tier: Object.fromEntries(EVIDENCE_TIERS.map((t) => [t, ev.filter((e) => e.evidence_tier === t).length])),
    unconfirmed_ocr_count: ev.filter((e) => e.unconfirmed_ocr).length,
  };
}

export function computeManifestSha256(manifest) {
  const { manifest_sha256, ...rest } = manifest ?? {};
  return sha256(canonicalJson(rest));
}

export function buildProvenanceManifest(input = {}) {
  const m = {
    manifest_version: MANIFEST_VERSION,
    case_id: input.case_id ?? null,
    user_id: input.user_id ?? null,
    generated_at: input.generated_at ?? null,
    interval_rule: "[effective_from, effective_to)",
    layers: {
      layer1_fixed_legal_knowledge: list(input.layer1_records).map(layer1Entry).sort(byKey("record_id")),
      layer2_live_research: list(input.layer2_records).map(layer2Entry).sort(byKey("source_url")),
      layer3_case_memory: {
        evidence: list(input.layer3_evidence).map(layer3EvidenceEntry).sort(byKey("evidence_id")),
        audit_snapshots: list(input.layer3_audit_snapshots).map(layer3SnapshotEntry).sort(byKey("snapshot_sha256")),
      },
    },
  };
  m.summary = summarize(m);
  m.manifest_sha256 = computeManifestSha256(m);
  return m;
}

export function verifyProvenanceManifest(manifest) {
  const errors = [];
  const err = (code, path, detail = null) => errors.push({ code, path, ...(detail ? { detail } : {}) });
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { valid: false, errors: [{ code: "MANIFEST_NOT_OBJECT", path: "$" }], computed_sha256: null };
  }
  const computed = computeManifestSha256(manifest);
  if (typeof manifest.manifest_sha256 !== "string") err("MISSING_MANIFEST_SHA256", "manifest_sha256");
  else if (manifest.manifest_sha256 !== computed) err("MANIFEST_SHA256_MISMATCH_TAMPERED", "manifest_sha256");
  if (manifest.manifest_version !== MANIFEST_VERSION) err("UNSUPPORTED_MANIFEST_VERSION", "manifest_version");
  const L = manifest.layers;
  if (!L || typeof L !== "object") {
    err("MISSING_LAYERS", "layers");
    return { valid: false, errors, computed_sha256: computed };
  }

  list(L.layer1_fixed_legal_knowledge).forEach((e, i) => {
    const p = "layers.layer1_fixed_legal_knowledge[" + i + "]";
    for (const k of ["record_id", "source_id", "jurisdiction", "document_type", "title", "source_url", "version_label", "verification_status", "content_sha256", "license_status"]) {
      if (e?.[k] === undefined || e?.[k] === null || e?.[k] === "") err("MISSING_REQUIRED_FIELD", p + "." + k);
    }
    if (!("citation" in (e ?? {})) || !("effective_from" in (e ?? {})) || !("effective_to" in (e ?? {}))) err("MISSING_REQUIRED_FIELD", p + ".citation/effective_from/effective_to");
    if (e?.verification_status && !VERIFICATION_STATUSES.includes(e.verification_status)) err("INVALID_VERIFICATION_STATUS", p + ".verification_status");
    if (e?.content_sha256 && !SHA_RE.test(e.content_sha256)) err("INVALID_CONTENT_SHA256", p + ".content_sha256");
    if (e?.license_status && !LICENSE.includes(e.license_status)) err("INVALID_LICENSE_STATUS", p + ".license_status");
    for (const k of ["effective_from", "effective_to"]) if (e?.[k] != null && !DATE_RE.test(e[k])) err("INVALID_DATE", p + "." + k);
    if (e?.effective_from && e?.effective_to && !(e.effective_to > e.effective_from)) err("INVALID_HALF_OPEN_INTERVAL", p);
    if (e?.verification_status === "CONFIRMED" && !e?.source_url) err("CONFIRMED_WITHOUT_SOURCE", p);
  });

  list(L.layer2_live_research).forEach((e, i) => {
    const p = "layers.layer2_live_research[" + i + "]";
    for (const k of ["source_url", "title", "retrieved_at", "content_sha256"]) if (e?.[k] === undefined || e?.[k] === null || e?.[k] === "") err("MISSING_REQUIRED_FIELD", p + "." + k);
    if (e?.full_text_allowed !== false) err("LAYER2_FULL_TEXT_FLAG_REQUIRED", p + ".full_text_allowed");
    if (e?.verification_status === "CONFIRMED") err("LAYER2_CONFIRMED_NOT_ALLOWED", p + ".verification_status");
    else if (!LAYER2_ALLOWED.includes(e?.verification_status)) err("INVALID_VERIFICATION_STATUS", p + ".verification_status");
    if (e?.content_sha256 && !SHA_RE.test(e.content_sha256)) err("INVALID_CONTENT_SHA256", p + ".content_sha256");
  });

  const l3 = L.layer3_case_memory ?? {};
  list(l3.evidence).forEach((e, i) => {
    const p = "layers.layer3_case_memory.evidence[" + i + "]";
    if (!EVIDENCE_TIERS.includes(e?.evidence_tier)) err("INVALID_EVIDENCE_TIER", p + ".evidence_tier");
    if (!e?.evidence_id) err("MISSING_REQUIRED_FIELD", p + ".evidence_id");
    if (e?.evidence_tier === "OCR_RESULT" && e?.unconfirmed_ocr !== true) err("UNCONFIRMED_OCR_NOT_FLAGGED", p);
    if (e?.evidence_tier === "CONFIRMED_EVIDENCE" && (!e?.confirmed_by_user || !e?.confirmed_at)) err("CONFIRMED_EVIDENCE_WITHOUT_USER_CONFIRMATION", p);
  });
  list(l3.audit_snapshots).forEach((e, i) => {
    const p = "layers.layer3_case_memory.audit_snapshots[" + i + "]";
    if (typeof e?.snapshot_sha256 !== "string" || !SHA_RE.test(e.snapshot_sha256)) err("MISSING_SNAPSHOT_SHA256", p + ".snapshot_sha256");
    else if (e.snapshot_sha256 !== e.computed_snapshot_sha256) err("SNAPSHOT_SHA256_MISMATCH_TAMPERED", p);
    if (e?.snapshot_version !== REASONING_SNAPSHOT_VERSION) err("UNSUPPORTED_SNAPSHOT_VERSION", p + ".snapshot_version");
  });

  if (manifest.summary) {
    const s = summarize({ layers: { layer1_fixed_legal_knowledge: list(L.layer1_fixed_legal_knowledge), layer2_live_research: list(L.layer2_live_research), layer3_case_memory: { evidence: list(l3.evidence), audit_snapshots: list(l3.audit_snapshots) } } });
    if (canonicalJson(s) !== canonicalJson(manifest.summary)) err("SUMMARY_MISMATCH", "summary");
  } else err("MISSING_SUMMARY", "summary");

  return { valid: errors.length === 0, errors, computed_sha256: computed };
}
