/**
 * AIVAULT AI LAWYER — Bot 02
 * dark-star-legal-ingest 新增 mode 處理邏輯草稿（純邏輯，Node 與 Deno 皆可執行）
 *
 * 草稿，從未部署。
 * - 沒有 mode，或 mode 不是 ai_lawyer_* 時，不進入本模組，維持 v30 原本的 PRC 憲法匯入流程。
 * - 新 mode 只寫 ai_lawyer_* 資料表，絕不寫入、更新或刪除 dark_star_legal_* 既有資料。
 * - 20 欄位驗證、SHA-256 去重、同版本不同雜湊 → 停止自動匯入並隔離保存，既有紀錄不修改。
 */

export const AI_LAWYER_MODES = Object.freeze([
  "ai_lawyer_statutes_open_data",
  "ai_lawyer_judgments_upload",
  "ai_lawyer_news_metadata",
]);

export const STANDARD_COLUMNS = Object.freeze([
  "record_id", "source_id", "jurisdiction", "document_type", "title", "citation", "source_url",
  "published_at", "retrieved_at", "effective_from", "effective_to", "version_label", "license_status",
  "verification_status", "content_sha256", "ingestion_status", "verified_at", "verified_by", "created_at", "updated_at",
]);
export const VERIFICATION_STATUSES = Object.freeze(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);
export const INGESTION_STATUSES = Object.freeze(["PENDING", "INGESTED", "SKIPPED_DUPLICATE", "HALTED_VERSION_CONFLICT", "REJECTED"]);
export const LICENSE_STATUSES = Object.freeze(["PUBLIC_DOMAIN", "OPEN_LICENSE", "LICENSE_REVIEW_REQUIRED", "RESTRICTED", "UNKNOWN"]);
const REQUIRED_NONEMPTY = ["record_id", "source_id", "jurisdiction", "document_type", "title", "source_url", "retrieved_at", "version_label", "license_status", "verification_status", "content_sha256"];
const DATE_FIELDS = ["published_at", "effective_from", "effective_to"];
const TS_FIELDS = ["retrieved_at", "verified_at", "created_at", "updated_at"];

export const MAX_BATCH_ITEMS = 200;

export function detectIngestMode(body) {
  const mode = body && typeof body === "object" && typeof body.mode === "string" ? body.mode.trim() : "";
  if (!mode || !mode.startsWith("ai_lawyer_")) return { legacy: true, mode: mode || null };
  return { legacy: false, mode };
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function canonicalizeContent(text) {
  return String(text ?? "").normalize("NFC").replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t\u3000]+$/g, "")).join("\n").trim();
}

const blank = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
const isTs = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 20 欄位驗證；未知日期保持 null，不補值 */
export function validateStandardRecord(input, contentText) {
  const errors = [];
  if (!input || typeof input !== "object") return { ok: false, errors: [{ field: null, code: "RECORD_NOT_OBJECT" }], record: null };
  const r = {};
  for (const c of STANDARD_COLUMNS) r[c] = input[c] === undefined ? null : input[c];
  for (const c of REQUIRED_NONEMPTY) if (blank(r[c])) errors.push({ field: c, code: "REQUIRED" });
  if (!blank(r.record_id) && !UUID_RE.test(r.record_id)) errors.push({ field: "record_id", code: "INVALID_UUID" });
  if (!blank(r.source_url) && !/^https:\/\//.test(r.source_url)) errors.push({ field: "source_url", code: "HTTPS_REQUIRED" });
  for (const f of DATE_FIELDS) if (!blank(r[f]) && !isDate(r[f])) errors.push({ field: f, code: "INVALID_DATE" });
  for (const f of TS_FIELDS) if (!blank(r[f]) && !isTs(r[f])) errors.push({ field: f, code: "INVALID_TIMESTAMP" });
  if (!blank(r.effective_from) && !blank(r.effective_to) && isDate(r.effective_from) && isDate(r.effective_to) && !(r.effective_to > r.effective_from)) errors.push({ field: "effective_to", code: "INVALID_INTERVAL" });
  if (!blank(r.verification_status) && !VERIFICATION_STATUSES.includes(r.verification_status)) errors.push({ field: "verification_status", code: "INVALID_VERIFICATION_STATUS", allowed: VERIFICATION_STATUSES });
  if (blank(r.ingestion_status)) r.ingestion_status = "PENDING";
  if (!INGESTION_STATUSES.includes(r.ingestion_status)) errors.push({ field: "ingestion_status", code: "INVALID_INGESTION_STATUS", allowed: INGESTION_STATUSES });
  if (!blank(r.license_status) && !LICENSE_STATUSES.includes(r.license_status)) errors.push({ field: "license_status", code: "INVALID_LICENSE_STATUS" });
  if (!blank(r.content_sha256) && !/^[0-9a-f]{64}$/.test(r.content_sha256)) errors.push({ field: "content_sha256", code: "INVALID_SHA256" });
  if (r.verification_status === "CONFIRMED" && (blank(r.verified_at) || blank(r.verified_by))) errors.push({ field: "verification_status", code: "CONFIRMED_REQUIRES_VERIFIER" });
  return { ok: errors.length === 0, errors, record: r, content_text: typeof contentText === "string" ? canonicalizeContent(contentText) : null };
}

function schemaMissing(err) {
  if (!err) return false;
  const code = String(err.code ?? "");
  return ["42P01", "42883", "PGRST202", "PGRST205"].includes(code) || /does not exist|Could not find the (table|function)|schema cache/i.test(String(err.message ?? ""));
}

/**
 * db 介面（由 index.ts 以 supabase-js 實作，測試以記憶體假物件實作）：
 *   findExisting({ record_id, source_id, jurisdiction, document_type, citation, version_label }) → { byId, byVersion }（排除 QUARANTINED）
 *   findQuarantinedSameHash({...key, content_sha256 }) → boolean
 *   insertRecord(row) → { error }（資料庫 trigger 仍是最終防線）
 *   insertConflict(row) → { error }
 *   insertJudgment(row) / insertNews(row) → { error, duplicate? }
 *   createBatch(row) → { id, error }
 *   finishBatch(id, patch) → { error }
 *   logFailure(row) → { error }
 */
export async function handleAiLawyerIngest({ body, isServiceRole = false }, deps = {}) {
  const det = detectIngestMode(body);
  if (det.legacy) return { legacy: true };
  const mode = det.mode;
  if (!AI_LAWYER_MODES.includes(mode)) return { status: 400, body: { ok: false, mode, error: "UNKNOWN_AI_LAWYER_MODE", allowed: AI_LAWYER_MODES } };
  if (!isServiceRole) return { status: 403, body: { ok: false, mode, error: "FORBIDDEN_INGEST_REQUIRES_SERVICE_ROLE" } };
  const items = Array.isArray(body.items) ? body.items : null;
  if (!items || items.length === 0) return { status: 400, body: { ok: false, mode, error: "ITEMS_REQUIRED" } };
  if (items.length > MAX_BATCH_ITEMS) return { status: 413, body: { ok: false, mode, error: "BATCH_TOO_LARGE", max: MAX_BATCH_ITEMS } };
  const db = deps.db;
  if (!db) return { status: 503, body: { ok: false, mode, error: "SCHEMA_NOT_READY" } };

  const batchKind = mode === "ai_lawyer_statutes_open_data" ? "statute_current" : mode === "ai_lawyer_judgments_upload" ? "judgment" : "news";
  let batch;
  try {
    batch = await db.createBatch({ batch_kind: batchKind, status: "processing", source_key: body.source_key ?? null, items_total: items.length, source_update_label: body.source_update_label ?? null });
    if (batch && batch.error) throw batch.error;
  } catch (e) {
    if (schemaMissing(e)) return { status: 503, body: { ok: false, mode, error: "SCHEMA_NOT_READY" } };
    return { status: 500, body: { ok: false, mode, error: "BATCH_CREATE_FAILED" } };
  }
  const batchId = batch.id;
  const summary = { inserted: 0, skipped_duplicate: 0, halted_conflict: 0, failed: 0 };
  const results = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i] ?? {};
    const key = item.record?.record_id ?? item.record_id ?? item.jid ?? item.source_url ?? String(i);
    try {
      const outcome = mode === "ai_lawyer_news_metadata"
        ? await ingestNews(item, db)
        : await ingestRecord(item, db, mode);
      summary[outcome.counter] += 1;
      results.push({ index: i, key, ...outcome });
      if (outcome.counter === "failed" || outcome.counter === "halted_conflict") {
        await db.logFailure({ batch_id: batchId, item_key: String(key), stage: mode, error_code: outcome.code, error_message: outcome.message ?? null, payload_sha256: outcome.content_sha256 ?? null });
      }
    } catch (e) {
      if (schemaMissing(e)) {
        await db.finishBatch(batchId, { status: "failed", error_message: "SCHEMA_NOT_READY" }).catch(() => {});
        return { status: 503, body: { ok: false, mode, error: "SCHEMA_NOT_READY", batch_id: batchId } };
      }
      summary.failed += 1;
      results.push({ index: i, key, counter: "failed", code: "ITEM_ERROR", message: String(e?.message ?? e) });
      await db.logFailure({ batch_id: batchId, item_key: String(key), stage: mode, error_code: "ITEM_ERROR", error_message: String(e?.message ?? e) }).catch(() => {});
    }
  }
  const status = summary.failed === 0 && summary.halted_conflict === 0 ? "completed" : (summary.inserted + summary.skipped_duplicate > 0 ? "partial" : "failed");
  await db.finishBatch(batchId, { status, items_inserted: summary.inserted, items_skipped_dup: summary.skipped_duplicate, items_failed: summary.failed + summary.halted_conflict, completed_at: new Date().toISOString() });
  return { status: 200, body: { ok: summary.failed === 0 && summary.halted_conflict === 0, mode, batch_id: batchId, batch_status: status, summary, results } };
}

async function ingestRecord(item, db, mode) {
  const content = typeof item.content_text === "string" ? item.content_text : null;
  const v = validateStandardRecord(item.record, content);
  if (!v.ok) return { counter: "failed", code: "INVALID_RECORD", errors: v.errors };
  const rec = { ...v.record };
  if (content !== null) {
    const actual = await sha256Hex(v.content_text);
    if (actual !== rec.content_sha256) return { counter: "failed", code: "CONTENT_HASH_MISMATCH", content_sha256: rec.content_sha256, computed_sha256: actual };
  }
  if (mode === "ai_lawyer_judgments_upload") {
    // 使用者上傳的裁判一律待人工查證
    if (rec.verification_status === "CONFIRMED") return { counter: "failed", code: "USER_UPLOAD_CANNOT_BE_CONFIRMED" };
  }
  const found = await db.findExisting(rec);
  if (found && found.error) throw found.error;
  if (found.byId && found.byId.record_status === "QUARANTINED") {
    // 先前已因同版本衝突被隔離保存的內容再次送入 → 仍維持停止狀態
    return { counter: "halted_conflict", code: "VERSION_CONFLICT", conflict_type: "ALREADY_QUARANTINED", existing_record_id: found.byId.record_id, existing_preserved: true, quarantined: false, verification_status: "REQUIRES REVIEW", ingestion_status: "HALTED_VERSION_CONFLICT", content_sha256: rec.content_sha256 };
  }
  const existing = found.byId ?? found.byVersion ?? null;
  if (existing) {
    if (existing.content_sha256 === rec.content_sha256) {
      return { counter: "skipped_duplicate", code: "SKIPPED_DUPLICATE", ingestion_status: "SKIPPED_DUPLICATE", existing_record_id: existing.record_id, content_sha256: rec.content_sha256 };
    }
    const conflictType = found.byId ? "RECORD_ID_HASH_MISMATCH" : "SAME_VERSION_HASH_MISMATCH";
    await db.insertConflict({
      existing_record_id: existing.record_id, incoming_record_id: rec.record_id, conflict_type: conflictType,
      source_id: rec.source_id, jurisdiction: rec.jurisdiction, document_type: rec.document_type, citation: rec.citation, version_label: rec.version_label,
      existing_sha256: existing.content_sha256, incoming_sha256: rec.content_sha256, incoming_source_url: rec.source_url, incoming_retrieved_at: rec.retrieved_at,
      verification_status: "REQUIRES REVIEW", ingestion_status: "HALTED_VERSION_CONFLICT",
    });
    let quarantined = false;
    if (!found.byId) {
      const already = await db.findQuarantinedSameHash({ ...rec, content_sha256: rec.content_sha256 });
      if (!already) {
        const ins = await db.insertRecord({ ...rec, record_status: "QUARANTINED", verification_status: "REQUIRES REVIEW", ingestion_status: "HALTED_VERSION_CONFLICT", verified_at: null, verified_by: null, content_text: v.content_text });
        if (ins && ins.error) throw ins.error;
        quarantined = true;
      }
    }
    return { counter: "halted_conflict", code: "VERSION_CONFLICT", conflict_type: conflictType, existing_record_id: existing.record_id, existing_preserved: true, quarantined, verification_status: "REQUIRES REVIEW", ingestion_status: "HALTED_VERSION_CONFLICT", content_sha256: rec.content_sha256 };
  }
  const ins = await db.insertRecord({ ...rec, ingestion_status: "INGESTED", content_text: v.content_text, ...(mode === "ai_lawyer_judgments_upload" ? { metadata: { upload_kind: "user_upload" } } : {}) });
  if (ins && ins.error) throw ins.error;
  if (mode === "ai_lawyer_judgments_upload" && item.judgment) {
    const j = await db.insertJudgment(item.judgment);
    if (j && j.error && !j.duplicate) throw j.error;
  }
  return { counter: "inserted", code: "INGESTED", record_id: rec.record_id, ingestion_status: "INGESTED", content_sha256: rec.content_sha256 };
}

async function ingestNews(item, db) {
  const errors = [];
  if (blank(item.source_name)) errors.push({ field: "source_name", code: "REQUIRED" });
  if (blank(item.source_url) || !/^https:\/\//.test(item.source_url)) errors.push({ field: "source_url", code: "HTTPS_REQUIRED" });
  if (blank(item.title)) errors.push({ field: "title", code: "REQUIRED" });
  if (!blank(item.published_at) && !isTs(item.published_at)) errors.push({ field: "published_at", code: "INVALID_TIMESTAMP" });
  if (item.full_text && item.full_text_allowed !== true) errors.push({ field: "full_text", code: "FULL_TEXT_NOT_ALLOWED" });
  if (errors.length) return { counter: "failed", code: "INVALID_NEWS_ITEM", errors };
  const sha = await sha256Hex(canonicalizeContent([item.title, item.summary ?? "", item.source_url].join("\n")));
  if (item.content_sha256 && item.content_sha256 !== sha) return { counter: "failed", code: "CONTENT_HASH_MISMATCH", computed_sha256: sha };
  const r = await db.insertNews({
    source_name: item.source_name, source_url: item.source_url, canonical_url: item.canonical_url ?? null, title: item.title,
    summary: item.summary ?? null, full_text: item.full_text_allowed === true ? (item.full_text ?? null) : null, full_text_allowed: item.full_text_allowed === true,
    author: item.author ?? null, published_at: item.published_at ?? null, license_name: item.license_name ?? null, content_sha256: sha,
  });
  if (r && r.duplicate) return { counter: "skipped_duplicate", code: "SKIPPED_DUPLICATE", content_sha256: sha };
  if (r && r.error) throw r.error;
  return { counter: "inserted", code: "INGESTED", content_sha256: sha };
}
