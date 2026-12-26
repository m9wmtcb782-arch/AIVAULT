/**
 * AIVAULT AI LAWYER — Bot 02 版本治理與查證核心模組（可離線測試）
 *
 * - 純 Node 內建模組（node:crypto），不連線、不寫資料庫、不含任何金鑰。
 * - 欄位名稱對齊第四章標準 20 欄位與 PR #157（feat/ai-lawyer-data-contracts）。
 * - 生效區間採 PR #157 的半開區間 [effective_from, effective_to)。
 * - 未知值保持 null，不推測、不補寫。
 */

import { createHash } from "node:crypto";

/** 第四章：標準 20 欄位（順序固定） */
export const STANDARD_COLUMNS = Object.freeze([
  "record_id", "source_id", "jurisdiction", "document_type", "title",
  "citation", "source_url", "published_at", "retrieved_at", "effective_from",
  "effective_to", "version_label", "license_status", "verification_status",
  "content_sha256", "ingestion_status", "verified_at", "verified_by",
  "created_at", "updated_at",
]);

/** 必填且不得為空的欄位（與 PR #157 validateLegalRecord 一致，另加 ingestion_status 由系統給預設） */
export const REQUIRED_COLUMNS = Object.freeze([
  "record_id", "source_id", "jurisdiction", "document_type", "title",
  "source_url", "retrieved_at", "version_label", "license_status",
  "verification_status", "content_sha256",
]);

/** 第十章：只允許 5 種查證狀態 */
export const VERIFICATION_STATUSES = Object.freeze([
  "CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING",
]);

export const INGESTION_STATUSES = Object.freeze([
  "PENDING", "INGESTED", "SKIPPED_DUPLICATE", "HALTED_VERSION_CONFLICT", "REJECTED",
]);

/** 與 PR #157 LICENSE_STATES 相同 */
export const LICENSE_STATUSES = Object.freeze([
  "PUBLIC_DOMAIN", "OPEN_LICENSE", "LICENSE_REVIEW_REQUIRED", "RESTRICTED", "UNKNOWN",
]);

export const DATA_LAYERS = Object.freeze(["FIXED_LEGAL_KNOWLEDGE", "LIVE_RESEARCH"]);

/**
 * 本規格（第十章 5 狀態）→ PR #157 程式狀態的對照。
 * PR #157 只有 4 種（VERIFIED / NOT_VERIFIED / REQUIRES_REVIEW / REJECTED），
 * PENDING 在 PR #157 沒有對應值，因此對照為 null，由整合方決定。
 */
export const VERIFICATION_TO_PR157 = Object.freeze({
  "CONFIRMED": "VERIFIED",
  "NOT VERIFIED": "NOT_VERIFIED",
  "REQUIRES REVIEW": "REQUIRES_REVIEW",
  "REJECTED": "REJECTED",
  "PENDING": null,
});

/** 明顯的猜測／佔位字串，不得出現在必填欄位 */
const PLACEHOLDER = /^(unknown|unk|n\/a|na|none|null|undefined|tbd|todo|\?+|-+|待補|未知|不詳)$/i;

const SHA256_RE = /^[a-f0-9]{64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export class AiLawyerDataError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "AiLawyerDataError";
    this.code = code;
    this.details = details;
  }
}

export function isDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === value;
}

export function isInstant(value) {
  return typeof value === "string" && INSTANT_RE.test(value) && !Number.isNaN(Date.parse(value));
}

function isBlank(v) {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
}

// ---------------------------------------------------------------------------
// 1. SHA-256 與同版本衝突偵測
// ---------------------------------------------------------------------------

/** 內容正規化：統一換行、Unicode NFC、去除每行尾端空白與頭尾空白。不改變文字內容本身。 */
export function canonicalizeContent(text) {
  if (typeof text !== "string") {
    throw new AiLawyerDataError("INVALID_CONTENT", "內容必須是字串");
  }
  return text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\u3000]+$/g, ""))
    .join("\n")
    .trim();
}

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function contentSha256(text) {
  return sha256Hex(canonicalizeContent(text));
}

function versionKey(r) {
  return [r.source_id, r.jurisdiction, r.document_type, r.citation ?? "", r.version_label].join("\u0000");
}

/**
 * 判斷候選版本應如何處理。永不修改 existingRecords。
 * 回傳 action：
 *   APPENDED_NEW_VERSION   新版本，可追加
 *   IDEMPOTENT_DUPLICATE   同版本同雜湊，略過
 *   HALT_CONFLICT          同版本（或同 record_id）不同雜湊，停止自動匯入，待人工查證
 */
export function classifyIncomingVersion(existingRecords, candidate) {
  const existing = Array.isArray(existingRecords) ? existingRecords : [];
  if (!candidate || typeof candidate !== "object") {
    throw new AiLawyerDataError("INVALID_RECORD", "候選紀錄必須是物件");
  }
  const content_sha256 = candidate.content_sha256 ?? (typeof candidate.content_text === "string" ? contentSha256(candidate.content_text) : null);
  if (!content_sha256 || !SHA256_RE.test(content_sha256)) {
    throw new AiLawyerDataError("INVALID_CONTENT_HASH", "content_sha256 必須是 64 位小寫十六進位 SHA-256");
  }
  const cand = { ...candidate, content_sha256 };

  const sameId = existing.find((r) => r.record_id === cand.record_id);
  if (sameId) {
    if (sameId.content_sha256 === cand.content_sha256) {
      return { action: "IDEMPOTENT_DUPLICATE", ingestion_status: "SKIPPED_DUPLICATE", verification_status: sameId.verification_status ?? "PENDING", existing_record_id: sameId.record_id, alert: null };
    }
    return halt(sameId, cand, "RECORD_ID_HASH_MISMATCH");
  }

  const sameVersion = existing.find((r) => versionKey(r) === versionKey(cand));
  if (sameVersion) {
    if (sameVersion.content_sha256 === cand.content_sha256) {
      return { action: "IDEMPOTENT_DUPLICATE", ingestion_status: "SKIPPED_DUPLICATE", verification_status: sameVersion.verification_status ?? "PENDING", existing_record_id: sameVersion.record_id, alert: null };
    }
    return halt(sameVersion, cand, "SAME_VERSION_HASH_MISMATCH");
  }

  return { action: "APPENDED_NEW_VERSION", ingestion_status: "INGESTED", verification_status: cand.verification_status ?? "PENDING", existing_record_id: null, alert: null };
}

function halt(existingRec, cand, conflict_type) {
  return {
    action: "HALT_CONFLICT",
    ingestion_status: "HALTED_VERSION_CONFLICT",
    verification_status: "REQUIRES REVIEW",
    existing_record_id: existingRec.record_id,
    alert: {
      conflict_type,
      source_id: cand.source_id,
      citation: cand.citation ?? null,
      version_label: cand.version_label,
      existing_record_id: existingRec.record_id,
      existing_sha256: existingRec.content_sha256,
      incoming_sha256: cand.content_sha256,
      message: "同一版本出現不同內容雜湊，已停止自動匯入，原版本保留不覆寫，需人工查證。",
    },
  };
}

// ---------------------------------------------------------------------------
// 2. 歷史版本追加與條文差異
// ---------------------------------------------------------------------------

/**
 * 追加新版本（append-only）。
 * - 舊版本內容不變；若新版本 effective_from 已知，且舊版本 effective_to 為空，
 *   則回傳「關閉舊版本區間」的建議（effective_to = 新版本 effective_from），
 *   以新物件表示，不修改傳入的舊物件。
 * - 衝突時不追加，回傳 halted。
 */
export function appendVersion(existingRecords, candidate, options = {}) {
  const existing = Array.isArray(existingRecords) ? existingRecords : [];
  const decision = classifyIncomingVersion(existing, candidate);
  if (decision.action !== "APPENDED_NEW_VERSION") {
    return { records: existing.map((r) => Object.freeze({ ...r })), decision, interval_updates: [] };
  }
  const validation = validateStandardRecord({ ingestion_status: "INGESTED", ...candidate, content_sha256: candidate.content_sha256 ?? contentSha256(candidate.content_text ?? "") }, options);
  if (!validation.ok) {
    throw new AiLawyerDataError("INVALID_RECORD", "候選版本未通過 20 欄位驗證", { errors: validation.errors });
  }
  const newRecord = Object.freeze({ ...validation.record });
  const interval_updates = [];
  if (isDate(newRecord.effective_from)) {
    const sameDoc = existing.filter((r) =>
      r.source_id === newRecord.source_id &&
      r.jurisdiction === newRecord.jurisdiction &&
      r.document_type === newRecord.document_type &&
      (r.citation ?? "") === (newRecord.citation ?? "") &&
      r.layer !== "LIVE_RESEARCH"
    );
    const prior = sameDoc
      .filter((r) => isDate(r.effective_from) && r.effective_from < newRecord.effective_from && isBlank(r.effective_to))
      .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0];
    if (prior) {
      interval_updates.push(Object.freeze({ record_id: prior.record_id, effective_to: newRecord.effective_from, note: "僅關閉前一版本的生效區間；前一版本內容與雜湊不變" }));
    }
  }
  return {
    records: [...existing.map((r) => Object.freeze({ ...r })), newRecord],
    decision,
    interval_updates,
  };
}

const ARTICLE_HEADING = /^\s*第\s*([0-9]+(?:-[0-9]+)?|[一二三四五六七八九十百千零〇]+(?:之[一二三四五六七八九十]+)?)\s*條(?:\s*之\s*([0-9]+|[一二三四五六七八九十]+))?/;

/** 將法規全文切成條文；無法辨識條號的段落以序號標記，並標 structured=false。 */
export function splitArticles(text) {
  const lines = canonicalizeContent(text ?? "").split("\n");
  const out = [];
  let current = null;
  let unstructured = 0;
  for (const line of lines) {
    const m = line.match(ARTICLE_HEADING);
    if (m) {
      if (current) out.push(current);
      const key = m[1].replace(/\s+/g, "") + (m[2] ? "-" + m[2] : "");
      current = { article_key: key, lines: [line] };
    } else if (current) {
      current.lines.push(line);
    } else if (line.trim()) {
      unstructured += 1;
      current = { article_key: null, lines: [line] };
    }
  }
  if (current) out.push(current);
  return out
    .map((a, i) => ({ article_key: a.article_key, ordinal: i + 1, text: a.lines.join("\n").trim() }))
    .filter((a) => a.text);
}

/**
 * 新舊條文差異。
 * 回傳 added / removed / modified / unchanged；日期未知時照實列出 null 並標 NOT VERIFIED。
 */
export function diffStatuteVersions(oldVersion, newVersion) {
  if (!oldVersion || !newVersion) {
    throw new AiLawyerDataError("VERSION_REQUIRED", "需要舊版與新版");
  }
  const oldArts = splitArticles(oldVersion.content_text ?? "");
  const newArts = splitArticles(newVersion.content_text ?? "");
  const keyOf = (a) => a.article_key ?? ("__unkeyed_" + a.ordinal);
  const oldMap = new Map(oldArts.map((a) => [keyOf(a), a]));
  const newMap = new Map(newArts.map((a) => [keyOf(a), a]));
  const added = [], removed = [], modified = [], unchanged = [];
  for (const [k, a] of newMap) {
    if (!oldMap.has(k)) added.push({ article_key: a.article_key, new_text: a.text });
    else {
      const o = oldMap.get(k);
      if (canonicalizeContent(o.text) === canonicalizeContent(a.text)) unchanged.push({ article_key: a.article_key });
      else modified.push({ article_key: a.article_key, old_text: o.text, new_text: a.text });
    }
  }
  for (const [k, o] of oldMap) {
    if (!newMap.has(k)) removed.push({ article_key: o.article_key, old_text: o.text });
  }
  const datesKnown = isDate(oldVersion.effective_from) && isDate(newVersion.effective_from);
  return {
    from_version_label: oldVersion.version_label ?? null,
    to_version_label: newVersion.version_label ?? null,
    from_effective_from: isDate(oldVersion.effective_from) ? oldVersion.effective_from : null,
    to_effective_from: isDate(newVersion.effective_from) ? newVersion.effective_from : null,
    added, removed, modified,
    unchanged_count: unchanged.length,
    structured: oldArts.every((a) => a.article_key) && newArts.every((a) => a.article_key),
    verification_status: datesKnown ? "PENDING" : "NOT VERIFIED",
    reason: datesKnown ? null : "EFFECTIVE_DATE_UNKNOWN",
  };
}

// ---------------------------------------------------------------------------
// 3. 指定日期適用版本
// ---------------------------------------------------------------------------

const TRANSITIONAL_RE = /(過渡條款|過渡規定|施行法|施行日期|不溯及既往|從舊從輕|實體從舊|程序從新)/;

/**
 * 依案件發生日期找適用版本。半開區間：effective_from <= as_of < effective_to。
 * 下列情況一律回傳 verification_status = 'NOT VERIFIED'，不猜測：
 *   - as_of 缺漏或格式錯誤
 *   - 沒有版本涵蓋該日
 *   - 有版本的 effective_from 未知
 *   - 多個版本同時命中（重疊）
 *   - 命中版本有過渡條款／施行法／不溯及既往標記，或該標記未知
 *   - 命中版本本身不是 CONFIRMED，或處於衝突停止狀態
 */
export function findApplicableVersion(records, asOfDate, filter = {}) {
  const rows = (Array.isArray(records) ? records : []).filter((r) =>
    r && r.layer !== "LIVE_RESEARCH" && r.record_status !== "RETRACTED" &&
    (filter.source_id === undefined || r.source_id === filter.source_id) &&
    (filter.citation === undefined || (r.citation ?? "") === filter.citation) &&
    (filter.jurisdiction === undefined || r.jurisdiction === filter.jurisdiction)
  );
  const fail = (reason, extra = {}) => ({ verification_status: "NOT VERIFIED", record: null, reason, match_count: 0, ...extra });

  if (!isDate(asOfDate)) return fail("AS_OF_DATE_MISSING_OR_INVALID");

  const unknown = rows.filter((r) => !isDate(r.effective_from));
  const matches = rows.filter((r) =>
    isDate(r.effective_from) &&
    r.effective_from <= asOfDate &&
    (isBlank(r.effective_to) || (isDate(r.effective_to) && asOfDate < r.effective_to))
  );

  if (matches.length === 0) return fail(unknown.length ? "EFFECTIVE_DATE_UNKNOWN" : "NO_EFFECTIVE_VERSION_FOUND");
  if (matches.length > 1) return fail("AMBIGUOUS_EFFECTIVE_VERSION", { match_count: matches.length, candidate_record_ids: matches.map((r) => r.record_id) });

  const m = matches[0];
  if (unknown.length) return { verification_status: "NOT VERIFIED", record: m, reason: "OTHER_VERSION_EFFECTIVE_DATE_UNKNOWN", match_count: 1 };
  if (m.ingestion_status === "HALTED_VERSION_CONFLICT" || m.verification_status === "REQUIRES REVIEW" || m.verification_status === "REJECTED") {
    return { verification_status: "NOT VERIFIED", record: m, reason: "SOURCE_REQUIRES_REVIEW", match_count: 1 };
  }
  const transitional = m.has_transitional_rules === true ||
    (typeof m.content_text === "string" && TRANSITIONAL_RE.test(m.content_text)) ||
    (Array.isArray(m.flags) && m.flags.some((f) => TRANSITIONAL_RE.test(String(f))));
  if (transitional) return { verification_status: "NOT VERIFIED", record: m, reason: "TRANSITIONAL_RULES_REQUIRE_REVIEW", match_count: 1 };
  if (m.has_transitional_rules !== false) return { verification_status: "NOT VERIFIED", record: m, reason: "TRANSITIONAL_RULES_UNKNOWN", match_count: 1 };
  if (m.verification_status !== "CONFIRMED") return { verification_status: "NOT VERIFIED", record: m, reason: "SOURCE_NOT_VERIFIED", match_count: 1 };
  return { verification_status: "CONFIRMED", record: m, reason: null, match_count: 1 };
}

// ---------------------------------------------------------------------------
// 4. 20 欄位驗證
// ---------------------------------------------------------------------------

/**
 * 驗證標準 20 欄位紀錄。回傳 { ok, errors, record }，不丟出例外（除了輸入不是物件）。
 * options.now：建立時間（ISO），預設目前時間。
 */
export function validateStandardRecord(input, options = {}) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: [{ field: null, code: "INVALID_RECORD" }], record: null };
  }
  const r = {};
  for (const c of STANDARD_COLUMNS) r[c] = input[c] === undefined ? null : input[c];
  if (r.ingestion_status === null) r.ingestion_status = "PENDING";
  if (r.verification_status === null) r.verification_status = "PENDING";

  for (const c of REQUIRED_COLUMNS) {
    if (isBlank(r[c])) errors.push({ field: c, code: "MISSING_REQUIRED" });
    else if (typeof r[c] === "string" && PLACEHOLDER.test(r[c].trim()) && c !== "title") {
      errors.push({ field: c, code: "PLACEHOLDER_NOT_ALLOWED" });
    }
  }
  if (!isBlank(r.content_sha256) && !(typeof r.content_sha256 === "string" && SHA256_RE.test(r.content_sha256))) {
    errors.push({ field: "content_sha256", code: "INVALID_SHA256" });
  }
  if (!isBlank(r.verification_status) && !VERIFICATION_STATUSES.includes(r.verification_status)) {
    errors.push({ field: "verification_status", code: "INVALID_VERIFICATION_STATUS", allowed: VERIFICATION_STATUSES });
  }
  if (!isBlank(r.ingestion_status) && !INGESTION_STATUSES.includes(r.ingestion_status)) {
    errors.push({ field: "ingestion_status", code: "INVALID_INGESTION_STATUS", allowed: INGESTION_STATUSES });
  }
  if (!isBlank(r.license_status) && !LICENSE_STATUSES.includes(r.license_status)) {
    errors.push({ field: "license_status", code: "INVALID_LICENSE_STATUS", allowed: LICENSE_STATUSES });
  }
  if (!isBlank(r.retrieved_at) && !isInstant(r.retrieved_at)) errors.push({ field: "retrieved_at", code: "INVALID_INSTANT" });
  for (const c of ["published_at", "effective_from", "effective_to"]) {
    if (!isBlank(r[c]) && !isDate(r[c])) errors.push({ field: c, code: "INVALID_DATE" });
  }
  for (const c of ["verified_at", "created_at", "updated_at"]) {
    if (!isBlank(r[c]) && !isInstant(r[c])) errors.push({ field: c, code: "INVALID_INSTANT" });
  }
  if (isDate(r.effective_from) && isDate(r.effective_to) && r.effective_to <= r.effective_from) {
    errors.push({ field: "effective_to", code: "INVALID_EFFECTIVE_RANGE" });
  }
  if (!isBlank(r.source_url)) {
    let u = null;
    try { u = new URL(r.source_url); } catch { u = null; }
    if (!u || u.protocol !== "https:") errors.push({ field: "source_url", code: "INVALID_SOURCE_URL" });
  }
  if (r.verification_status === "CONFIRMED" && (isBlank(r.verified_at) || isBlank(r.verified_by))) {
    errors.push({ field: "verified_by", code: "CONFIRMED_REQUIRES_VERIFIER" });
  }
  const layer = input.layer ?? "FIXED_LEGAL_KNOWLEDGE";
  if (!DATA_LAYERS.includes(layer)) errors.push({ field: "layer", code: "INVALID_LAYER" });

  if (typeof input.content_text === "string" && SHA256_RE.test(r.content_sha256 ?? "")) {
    if (contentSha256(input.content_text) !== r.content_sha256) errors.push({ field: "content_sha256", code: "SHA256_MISMATCH_CONTENT" });
  }

  const now = options.now ?? new Date().toISOString();
  if (r.created_at === null) r.created_at = now;
  if (r.updated_at === null) r.updated_at = now;

  const extra = {};
  for (const k of ["layer", "content_text", "supersedes_record_id", "interval_basis", "has_transitional_rules", "record_status", "flags"]) {
    if (input[k] !== undefined) extra[k] = input[k];
  }
  return { ok: errors.length === 0, errors, record: { ...r, layer, ...extra } };
}
