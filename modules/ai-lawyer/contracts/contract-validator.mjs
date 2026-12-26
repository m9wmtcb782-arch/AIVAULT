/**
 * AIVAULT AI LAWYER — 權威共同契約驗證器（Bot 01，步驟 1–3）
 * 零外部依賴；Node 與 Deno 皆可載入（純 ESM，不使用 node:* 模組）。
 * 純驗證：不連線、不寫資料庫、不呼叫任何模型或 API。
 */

export const CONTRACT_VERSION = "1.0.0";

export const REQUIRED_LEGAL_FIELDS = Object.freeze([
  "record_id", "source_id", "jurisdiction", "document_type", "title", "citation",
  "source_url", "published_at", "retrieved_at", "effective_from", "effective_to",
  "version_label", "license_status", "verification_status", "content_sha256",
  "ingestion_status", "verified_at", "verified_by", "created_at", "updated_at",
]);

export const VERIFICATION_STATES = Object.freeze(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);
export const LICENSE_STATES = Object.freeze(["PUBLIC_DOMAIN", "OPEN_LICENSE", "LICENSE_REVIEW_REQUIRED", "RESTRICTED", "UNKNOWN"]);
export const INGESTION_STATES = Object.freeze(["PENDING", "INGESTED", "SKIPPED_DUPLICATE", "HALTED_VERSION_CONFLICT", "REJECTED"]);
export const DOCUMENT_TYPES = Object.freeze(["constitution", "statute", "regulation", "administrative_rule", "judgment", "constitutional_decision", "interpretation", "legislative_material", "legislative_reason", "scholarship", "news", "public_sentiment", "other"]);

export const LAYERS = Object.freeze(["FIXED_LEGAL_KNOWLEDGE", "LIVE_RESEARCH", "CASE_MEMORY"]);
export const RESEARCH_KINDS = Object.freeze(["LEGAL_LIVE_SEARCH", "NEWS", "PUBLIC_SENTIMENT"]);

export const ENGINES = Object.freeze([
  { number: "01", engine_id: "01-legal-retrieval", name: "法律資料檢索及版本引擎" },
  { number: "02", engine_id: "02-judgment-analysis", name: "判決及司法見解分析引擎" },
  { number: "03", engine_id: "03-fact-investigation", name: "案件事實調查及訪談引擎" },
  { number: "04", engine_id: "04-evidence-analysis", name: "證據分析引擎" },
  { number: "05", engine_id: "05-subsumption", name: "法律涵攝及要件分析引擎" },
  { number: "06", engine_id: "06-proponent-argument", name: "當事人主張及正方論證引擎" },
  { number: "07", engine_id: "07-opponent-defense", name: "對方抗辯及反方攻擊引擎" },
  { number: "08", engine_id: "08-court-perspective", name: "法院觀點及爭點預測引擎" },
  { number: "09", engine_id: "09-procedure-limitation-risk", name: "程序、時效及法律風險引擎" },
  { number: "10", engine_id: "10-settlement-resolution", name: "和解、協商及解決方案引擎" },
  { number: "11", engine_id: "11-document-citation-verification", name: "法律文件生成及引用驗證引擎" },
  { number: "12", engine_id: "12-integrated-strategy-review", name: "整合策略及最終覆核引擎" },
].map(Object.freeze));

export const DEBATE_ROUNDS = Object.freeze([
  { round: 1, name: "正方主張" },
  { round: 2, name: "反方攻擊" },
  { round: 3, name: "法院角度審查" },
  { round: 4, name: "證據重新檢查" },
  { round: 5, name: "策略修正" },
  { round: 6, name: "最終整合" },
].map(Object.freeze));

export const EXECUTION_STATES = Object.freeze(["MODEL_AVAILABLE", "MODEL_UNAVAILABLE", "RULE_ONLY", "STRUCTURAL_OFFLINE", "REQUIRES_REVIEW"]);
const NON_REASONING_STATES = Object.freeze(["STRUCTURAL_OFFLINE", "RULE_ONLY", "MODEL_UNAVAILABLE"]);

export const API_ROUTES = Object.freeze(["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "research", "statutes", "judgments", "sentiment", "voice-session"]);

export const CONFIDENTIAL_CASE_FIELDS = Object.freeze(["case_id", "party_name", "parties", "client_name", "national_id", "id_number", "phone", "address", "email", "narrative", "case_narrative", "interview", "transcript", "evidence_text", "document_text", "confidential_facts"]);

const LEGACY_VERIFICATION_MAP = Object.freeze({
  "VERIFIED": "CONFIRMED",
  "NOT_VERIFIED": "NOT VERIFIED",
  "REQUIRES_REVIEW": "REQUIRES REVIEW",
  "VERIFIED_LOCAL_DATASET": "CONFIRMED",
  "REQUIRES_VERIFIED_CITATION": "REQUIRES REVIEW",
  "pending_data_integration": "PENDING",
});

const SHA256 = /^[a-f0-9]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function nonEmpty(v) { return typeof v === "string" && v.trim() !== ""; }
function isUnknown(v) { return v === null || v === "UNKNOWN"; }
function isDate(v) {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  const d = new Date(v + "T00:00:00.000Z");
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}
function isInstant(v) { return typeof v === "string" && INSTANT.test(v) && !Number.isNaN(Date.parse(v)); }
function result(errors, warnings = []) { return { ok: errors.length === 0, errors, warnings }; }
function err(code, field, message) { return { code, field, message }; }

/** 將既有分支查證狀態字串正規化為第十章 5 種狀態；無法對應回 null。 */
export function normalizeVerificationStatus(value) {
  if (VERIFICATION_STATES.includes(value)) return value;
  return LEGACY_VERIFICATION_MAP[value] || null;
}

/** 驗證第四章 20 欄法律版本紀錄。 */
export function validateLegalVersionRecord(record) {
  const errors = [];
  const warnings = [];
  if (!isObj(record)) return result([err("INVALID_RECORD", null, "法律資料必須是物件")]);

  for (const f of REQUIRED_LEGAL_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(record, f) || record[f] === undefined) {
      errors.push(err("MISSING_FIELD", f, "缺少第四章必要欄位 " + f + "（未知時須明確填 null 或 UNKNOWN）"));
    } else if (record[f] === "") {
      errors.push(err("EMPTY_FIELD", f, f + " 不得為空字串；未知時填 null 或 UNKNOWN"));
    }
  }

  for (const f of ["record_id", "source_id", "jurisdiction", "title", "version_label"]) {
    if (record[f] !== undefined && record[f] !== null && !nonEmpty(record[f])) errors.push(err("INVALID_TYPE", f, f + " 必須是非空字串"));
    if (record[f] === null) errors.push(err("NULL_NOT_ALLOWED", f, f + " 不得為 null"));
  }
  if (record.document_type !== undefined && !DOCUMENT_TYPES.includes(record.document_type)) errors.push(err("INVALID_DOCUMENT_TYPE", "document_type", "未識別的 document_type"));
  if (record.citation !== undefined && record.citation !== null && typeof record.citation !== "string") errors.push(err("INVALID_TYPE", "citation", "citation 必須是字串或 null"));

  if (record.source_url !== undefined && record.source_url !== null) {
    let ok = false;
    try { ok = new URL(record.source_url).protocol === "https:"; } catch { ok = false; }
    if (!ok) errors.push(err("INVALID_SOURCE_URL", "source_url", "source_url 必須是有效 HTTPS 網址"));
  } else if (record.source_url === null) {
    errors.push(err("NULL_NOT_ALLOWED", "source_url", "每筆資料必須有原始來源"));
  }

  for (const f of ["published_at", "effective_from", "effective_to"]) {
    const v = record[f];
    if (v !== undefined && !isUnknown(v) && !isDate(v)) errors.push(err("INVALID_DATE", f, f + " 必須是 YYYY-MM-DD、null 或 UNKNOWN"));
  }
  if (isDate(record.effective_from) && isDate(record.effective_to) && record.effective_to <= record.effective_from) {
    errors.push(err("INVALID_EFFECTIVE_RANGE", "effective_to", "effective_to 必須晚於 effective_from（結束日不含）"));
  }
  for (const f of ["retrieved_at", "created_at", "updated_at"]) {
    if (record[f] !== undefined && record[f] !== null && !isInstant(record[f])) errors.push(err("INVALID_INSTANT", f, f + " 必須是含時區的 ISO 8601 時間"));
    if (record[f] === null) errors.push(err("NULL_NOT_ALLOWED", f, f + " 不得為 null"));
  }
  if (record.verified_at !== undefined && record.verified_at !== null && !isInstant(record.verified_at)) errors.push(err("INVALID_INSTANT", "verified_at", "verified_at 必須是含時區的 ISO 8601 時間或 null"));
  if (record.verified_by !== undefined && record.verified_by !== null && !nonEmpty(record.verified_by)) errors.push(err("INVALID_TYPE", "verified_by", "verified_by 必須是非空字串或 null"));

  if (record.license_status !== undefined && !LICENSE_STATES.includes(record.license_status)) errors.push(err("INVALID_LICENSE_STATUS", "license_status", "未識別的授權狀態"));
  if (record.ingestion_status !== undefined && !INGESTION_STATES.includes(record.ingestion_status)) errors.push(err("INVALID_INGESTION_STATUS", "ingestion_status", "未識別的匯入狀態"));

  const vs = record.verification_status;
  if (vs !== undefined) {
    if (!VERIFICATION_STATES.includes(vs)) {
      const mapped = normalizeVerificationStatus(vs);
      errors.push(err("INVALID_VERIFICATION_STATUS", "verification_status", "查證狀態必須是第十章 5 種之一：" + VERIFICATION_STATES.join(", ") + (mapped ? "（舊值 " + vs + " 應對應為 " + mapped + "）" : "")));
    } else if (vs === "CONFIRMED") {
      if (!nonEmpty(record.verified_at) || !isInstant(record.verified_at)) errors.push(err("UNVERIFIED_MARKED_CONFIRMED", "verified_at", "CONFIRMED 必須有查證時間"));
      if (!nonEmpty(record.verified_by)) errors.push(err("UNVERIFIED_MARKED_CONFIRMED", "verified_by", "CONFIRMED 必須有查證方式或責任者"));
      if (typeof record.content_sha256 !== "string") errors.push(err("UNVERIFIED_MARKED_CONFIRMED", "content_sha256", "CONFIRMED 必須有內容 SHA-256"));
      if (["UNKNOWN", "LICENSE_REVIEW_REQUIRED", "RESTRICTED"].includes(record.license_status)) warnings.push(err("LICENSE_NOT_CLEARED", "license_status", "授權未確認或受限，CONFIRMED 僅代表內容查證，不代表可公開散布"));
    }
  }

  const h = record.content_sha256;
  if (h !== undefined && h !== null && !(typeof h === "string" && SHA256.test(h))) errors.push(err("INVALID_CONTENT_HASH", "content_sha256", "content_sha256 必須是 64 位小寫 SHA-256 或 null"));

  if (record.ingestion_status === "INGESTED" && h === null) errors.push(err("INGESTED_WITHOUT_HASH", "content_sha256", "已匯入資料必須有內容 SHA-256"));

  return result(errors, warnings);
}

function versionKey(r) { return [r.source_id, r.jurisdiction, r.document_type, r.version_label].join("\u0000"); }

/**
 * 追加式版本寫入規劃（純函式，不修改輸入）。
 * 回傳 { action, records, halted_record?, conflict? }；衝突時停止自動匯入並隔離新紀錄。
 */
export function planAppendLegalVersion(existingRecords, candidate) {
  const current = Array.isArray(existingRecords) ? existingRecords.slice() : [];
  const check = validateLegalVersionRecord(candidate);
  if (!check.ok) return { action: "REJECTED_INVALID", records: current, errors: check.errors };
  const next = Object.freeze({ ...candidate });

  const sameId = current.find((r) => r.record_id === next.record_id);
  if (sameId) {
    if (sameId.content_sha256 === next.content_sha256 && versionKey(sameId) === versionKey(next)) return { action: "SKIPPED_DUPLICATE", records: current };
    return {
      action: "HALTED_VERSION_CONFLICT", records: current,
      halted_record: Object.freeze({ ...next, verification_status: "REQUIRES REVIEW", ingestion_status: "HALTED_VERSION_CONFLICT" }),
      conflict: { code: "IMMUTABLE_VERSION_CONFLICT", existing_record_id: sameId.record_id, message: "同一 record_id 不得覆寫不同內容或版本" },
    };
  }
  const sameVersion = current.filter((r) => versionKey(r) === versionKey(next));
  if (sameVersion.length) {
    if (sameVersion.every((r) => r.content_sha256 === next.content_sha256)) return { action: "SKIPPED_DUPLICATE", records: current };
    return {
      action: "HALTED_VERSION_CONFLICT", records: current,
      halted_record: Object.freeze({ ...next, verification_status: "REQUIRES REVIEW", ingestion_status: "HALTED_VERSION_CONFLICT" }),
      conflict: { code: "SAME_VERSION_HASH_CONFLICT", existing_record_ids: sameVersion.map((r) => r.record_id), message: "同一版本出現不同 SHA-256，停止自動匯入並要求人工查證；既有版本不得被覆蓋" },
    };
  }
  return { action: "APPENDED_NEW_VERSION", records: [...current, next] };
}

/** 偵測集合中同一版本的 SHA-256 衝突。 */
export function detectVersionHashConflicts(records) {
  const groups = new Map();
  for (const r of Array.isArray(records) ? records : []) {
    const k = versionKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const conflicts = [];
  for (const rows of groups.values()) {
    const hashes = new Set(rows.map((r) => r.content_sha256));
    if (hashes.size > 1) conflicts.push({ source_id: rows[0].source_id, version_label: rows[0].version_label, record_ids: rows.map((r) => r.record_id), hashes: [...hashes], status: "REQUIRES REVIEW" });
  }
  return { conflict: conflicts.length > 0, conflicts };
}

/** 驗證就地修改／刪除既有版本的操作一律禁止。 */
export function validateVersionMutation(operation) {
  const op = String(operation || "").toUpperCase();
  if (["UPDATE_CONTENT", "OVERWRITE", "REPLACE", "DELETE", "UPSERT"].includes(op)) {
    return result([err("VERSION_OVERWRITE_FORBIDDEN", null, "法律版本不可覆蓋或刪除；新版本須以新紀錄追加")]);
  }
  if (op === "APPEND") return result([]);
  return result([err("UNKNOWN_OPERATION", null, "未知操作")]);
}

/** 依時點挑選候選版本（僅依生效區間；不取代引擎對過渡條款的判斷）。 */
export function selectVersionAt(records, asOfDate) {
  if (!isDate(asOfDate)) return { status: "NOT VERIFIED", record: null, reason: "INVALID_AS_OF_DATE" };
  const m = (Array.isArray(records) ? records : []).filter((r) => isDate(r.effective_from) && r.effective_from <= asOfDate && (!isDate(r.effective_to) || asOfDate < r.effective_to));
  if (m.length !== 1) return { status: "NOT VERIFIED", record: null, reason: m.length === 0 ? "NO_EFFECTIVE_VERSION_FOUND" : "AMBIGUOUS_EFFECTIVE_VERSION", candidates: m.map((r) => r.record_id) };
  return { status: m[0].verification_status === "CONFIRMED" ? "CONFIRMED" : "NOT VERIFIED", record: m[0], reason: m[0].verification_status === "CONFIRMED" ? null : "SOURCE_NOT_CONFIRMED", note: "仍須由引擎檢查法律關係、過渡條款與特別法" };
}

function collectStrings(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => collectStrings(x, out));
  else if (isObj(v)) Object.values(v).forEach((x) => collectStrings(x, out));
  return out;
}

/** 檢查公開搜尋請求是否夾帶案件機密。caseContext 為該案件的機密資料（選填，用於比對 query_text）。 */
export function validatePublicSearchRequest(request, caseContext = null) {
  const errors = [];
  if (!isObj(request)) return result([err("INVALID_REQUEST", null, "搜尋請求必須是物件")]);
  if (request.contains_confidential_case_data === true) errors.push(err("CONFIDENTIAL_IN_PUBLIC_SEARCH", "contains_confidential_case_data", "不得將當事人機密資料送入公開搜尋引擎"));
  const walk = (obj, path) => {
    if (!isObj(obj) && !Array.isArray(obj)) return;
    for (const [k, v] of Object.entries(obj)) {
      if (CONFIDENTIAL_CASE_FIELDS.includes(k) && v !== undefined && v !== null && v !== "") errors.push(err("CONFIDENTIAL_IN_PUBLIC_SEARCH", path + k, "公開搜尋請求不得包含案件機密欄位 " + k));
      walk(v, path + k + ".");
    }
  };
  walk(request, "");
  if (caseContext && isObj(caseContext)) {
    const secrets = [];
    for (const [k, v] of Object.entries(caseContext)) if (CONFIDENTIAL_CASE_FIELDS.includes(k)) collectStrings(v, secrets);
    const queries = collectStrings(request.query_text ?? request.query ?? request.q ?? "");
    for (const s of secrets) {
      const t = s.trim();
      if (t.length >= 2 && queries.some((q) => q.includes(t))) errors.push(err("CONFIDENTIAL_IN_PUBLIC_SEARCH", "query_text", "搜尋字串含有案件機密內容"));
    }
  }
  return result(errors);
}

/** 驗證第二層即時搜尋紀錄。 */
export function validateLiveResearchRecord(record, caseContext = null) {
  const errors = [];
  if (!isObj(record)) return result([err("INVALID_RECORD", null, "即時搜尋紀錄必須是物件")]);
  if (record.layer !== "LIVE_RESEARCH") errors.push(err("INVALID_LAYER", "layer", "layer 必須是 LIVE_RESEARCH"));
  errors.push(...validateLegalVersionRecord(record).errors);
  if (!RESEARCH_KINDS.includes(record.research_kind)) errors.push(err("INVALID_RESEARCH_KIND", "research_kind", "research_kind 必須是 LEGAL_LIVE_SEARCH / NEWS / PUBLIC_SENTIMENT"));
  if (record.contains_confidential_case_data !== false) errors.push(err("CONFIDENTIAL_IN_PUBLIC_SEARCH", "contains_confidential_case_data", "即時搜尋紀錄必須明確標示 contains_confidential_case_data=false"));
  errors.push(...validatePublicSearchRequest({ query_text: record.query_text }, caseContext).errors);
  if (record.research_kind === "PUBLIC_SENTIMENT" || record.research_kind === "NEWS") {
    if (!isObj(record.search_scope) || Object.keys(record.search_scope).length === 0) errors.push(err("MISSING_SEARCH_SCOPE", "search_scope", "新聞／輿論必須標示搜尋範圍"));
    if (!nonEmpty(record.representativeness_limitations)) errors.push(err("MISSING_REPRESENTATIVENESS", "representativeness_limitations", "新聞／輿論必須標示代表性限制"));
  }
  if (record.may_be_used_as_legal_evidence === true) errors.push(err("SENTIMENT_AS_EVIDENCE", "may_be_used_as_legal_evidence", "新聞與輿論不得當作法律證據"));
  if (record.may_determine_legal_conclusion === true) errors.push(err("SENTIMENT_DECIDES_CONCLUSION", "may_determine_legal_conclusion", "新聞與輿論不得直接決定案件法律結論"));
  return result(errors);
}

/** 驗證固定法律知識庫紀錄。 */
export function validateFixedKnowledgeRecord(record) {
  const errors = [];
  if (!isObj(record)) return result([err("INVALID_RECORD", null, "紀錄必須是物件")]);
  if (record.layer !== "FIXED_LEGAL_KNOWLEDGE") errors.push(err("INVALID_LAYER", "layer", "layer 必須是 FIXED_LEGAL_KNOWLEDGE"));
  errors.push(...validateLegalVersionRecord(record).errors);
  if (!["OFFICIAL_LEGAL_AUTHORITY", "ADMINISTRATIVE_INTERPRETATION", "ACADEMIC_OPINION", "OTHER"].includes(record.authority_class)) errors.push(err("MISSING_AUTHORITY_CLASS", "authority_class", "須標示資料性質"));
  if (record.document_type === "scholarship" && record.authority_class === "OFFICIAL_LEGAL_AUTHORITY") errors.push(err("SCHOLARSHIP_AS_AUTHORITY", "authority_class", "學術資料不得標示為正式法律依據"));
  return result(errors);
}

const CASE_ITEM_TYPES = ["case_meta", "party", "case_type", "narrative", "interview", "transcript", "document", "evidence", "timeline", "person_relation", "event_relation", "issue", "analysis", "opponent_defense", "court_view", "strategy_revision", "document_draft", "client_confirmation", "progress"];

/** 驗證第三層案件記憶紀錄。 */
export function validateCaseMemoryRecord(record) {
  const errors = [];
  if (!isObj(record)) return result([err("INVALID_RECORD", null, "案件記憶必須是物件")]);
  if (record.layer !== "CASE_MEMORY") errors.push(err("INVALID_LAYER", "layer", "layer 必須是 CASE_MEMORY"));
  for (const f of ["case_id", "owner_id", "item_id", "created_at"]) if (!nonEmpty(record[f])) errors.push(err("MISSING_FIELD", f, "缺少 " + f));
  if (!CASE_ITEM_TYPES.includes(record.item_type)) errors.push(err("INVALID_ITEM_TYPE", "item_type", "未識別的案件資料類型"));
  if (!Number.isInteger(record.version_no) || record.version_no < 1) errors.push(err("INVALID_VERSION_NO", "version_no", "version_no 必須是 >=1 的整數"));
  if (record.version_no > 1 && !nonEmpty(record.supersedes_item_id)) errors.push(err("HISTORY_OVERWRITE_RISK", "supersedes_item_id", "第 2 版以後必須指向前一版本，不得覆蓋舊分析"));
  if (record.version_no > 1 && !nonEmpty(record.correction_reason)) errors.push(err("MISSING_CORRECTION_REASON", "correction_reason", "修訂必須記錄原因"));
  if (!["CONFIDENTIAL", "RESTRICTED", "INTERNAL"].includes(record.confidentiality_level)) errors.push(err("MISSING_CONFIDENTIALITY", "confidentiality_level", "須標示機密等級"));
  return result(errors);
}

/** 驗證一批案件記憶只屬於單一案件，且歷史版本以追加方式保存。 */
export function validateCaseMemoryScope(records, requestedCaseId) {
  const errors = [];
  if (!nonEmpty(requestedCaseId)) return result([err("CASE_ID_REQUIRED", "case_id", "必須提供 case_id")]);
  const rows = Array.isArray(records) ? records : [];
  const foreign = rows.filter((r) => !isObj(r) || r.case_id !== requestedCaseId);
  if (foreign.length) errors.push(err("CROSS_CASE_DATA_LEAK", "case_id", "偵測到其他案件或無案件編號資料 " + foreign.length + " 筆，拒絕整批"));
  const seen = new Map();
  for (const r of rows) {
    if (!isObj(r)) continue;
    const k = r.item_id;
    if (seen.has(k)) errors.push(err("DUPLICATE_ITEM_VERSION", "item_id", "同一 item_id 重複出現，歷史版本須以新 item_id 追加"));
    seen.set(k, r);
  }
  return result(errors);
}

/** 驗證引擎登錄表是否符合新版 12 引擎 ID 與名稱。engines: [{engine_id, name}] */
export function validateEngineRegistry(engines) {
  const errors = [];
  const list = Array.isArray(engines) ? engines : [];
  if (list.length !== 12) errors.push(err("ENGINE_COUNT", null, "必須恰好 12 個引擎，實際 " + list.length));
  ENGINES.forEach((expected, i) => {
    const got = list[i];
    if (!isObj(got)) { errors.push(err("ENGINE_MISSING", expected.engine_id, "缺少第 " + expected.number + " 個引擎")); return; }
    if (got.engine_id !== expected.engine_id) errors.push(err("ENGINE_ID_MISMATCH", expected.engine_id, "第 " + expected.number + " 個引擎 ID 應為 " + expected.engine_id + "，實際 " + got.engine_id));
    const name = String(got.name || "").replace(/^\d+\s*/, "");
    if (name !== expected.name) errors.push(err("ENGINE_NAME_MISMATCH", expected.engine_id, "第 " + expected.number + " 個引擎名稱應為「" + expected.name + "」，實際「" + got.name + "」"));
  });
  return result(errors);
}

/** 驗證執行狀態；STRUCTURAL_OFFLINE / RULE_ONLY / MODEL_UNAVAILABLE 不得宣稱真 AI 推理。 */
export function validateExecutionStatus(payload) {
  const errors = [];
  if (!isObj(payload)) return result([err("INVALID_PAYLOAD", null, "必須是物件")]);
  const st = payload.execution_status;
  if (!EXECUTION_STATES.includes(st)) errors.push(err("INVALID_EXECUTION_STATUS", "execution_status", "執行狀態必須是：" + EXECUTION_STATES.join(", ")));
  if (NON_REASONING_STATES.includes(st) && payload.claims_real_ai_reasoning === true) errors.push(err("OFFLINE_CLAIMS_REAL_REASONING", "claims_real_ai_reasoning", st + " 不得宣稱真正的 AI 推理"));
  if (NON_REASONING_STATES.includes(st)) {
    const text = collectStrings([payload.disclosure, payload.summary, payload.reasoning_label]).join(" ");
    if (/(真正|真實)的?\s*AI\s*推理|real AI reasoning/i.test(text) && !/不得|不是|非|not/i.test(text)) errors.push(err("OFFLINE_CLAIMS_REAL_REASONING", "disclosure", st + " 的文字不得宣稱真正的 AI 推理"));
  }
  if (st === "MODEL_AVAILABLE" && payload.paid_api_used === true && payload.paid_api_authorized !== true) errors.push(err("PAID_API_NOT_AUTHORIZED", "paid_api_used", "未經授權不得使用付費 API"));
  if (st === "STRUCTURAL_OFFLINE" && payload.claims_real_ai_reasoning === undefined) errors.push(err("MISSING_REASONING_CLAIM_FLAG", "claims_real_ai_reasoning", "STRUCTURAL_OFFLINE 必須明確標示 claims_real_ai_reasoning=false"));
  return result(errors);
}

/** 驗證單一引擎結果。 */
export function validateEngineResult(res) {
  const errors = [];
  if (!isObj(res)) return result([err("INVALID_RESULT", null, "引擎結果必須是物件")]);
  const def = ENGINES.find((e) => e.engine_id === res.engine_id);
  if (!def) errors.push(err("UNKNOWN_ENGINE_ID", "engine_id", "未知引擎 ID " + res.engine_id));
  else if (res.engine_name !== undefined && String(res.engine_name).replace(/^\d+\s*/, "") !== def.name) errors.push(err("ENGINE_NAME_MISMATCH", "engine_name", "引擎名稱與契約不符"));
  errors.push(...validateExecutionStatus(res).errors);
  if (!Array.isArray(res.sources)) errors.push(err("MISSING_SOURCES", "sources", "引擎結果必須附來源清單（可為空並標示不確定性）"));
  else for (const s of res.sources) {
    if (!isObj(s) || !nonEmpty(s.record_id) || !nonEmpty(s.version_label)) errors.push(err("SOURCE_WITHOUT_VERSION", "sources", "來源引用必須保存 record_id 與 version_label"));
    else if (!VERIFICATION_STATES.includes(s.verification_status)) errors.push(err("INVALID_VERIFICATION_STATUS", "sources", "來源查證狀態不符第十章"));
  }
  if (Array.isArray(res.sources) && res.sources.length === 0 && (!Array.isArray(res.uncertainties) || res.uncertainties.length === 0)) errors.push(err("NO_SOURCE_NO_UNCERTAINTY", "uncertainties", "無來源時必須標示不確定性"));
  return result(errors);
}

/** 驗證六輪交叉攻防：順序、名稱、每輪 I/O、引用、修正原因、執行狀態。 */
export function validateSixRoundDebate(debate) {
  const errors = [];
  if (!isObj(debate) || !Array.isArray(debate.rounds)) return result([err("INVALID_DEBATE", null, "六輪攻防必須含 rounds 陣列")]);
  if (!nonEmpty(debate.case_id)) errors.push(err("CASE_ID_REQUIRED", "case_id", "六輪攻防必須綁定 case_id"));
  if (debate.rounds.length !== 6) errors.push(err("ROUND_COUNT", "rounds", "必須恰好 6 輪，實際 " + debate.rounds.length));
  DEBATE_ROUNDS.forEach((exp, i) => {
    const r = debate.rounds[i];
    if (!isObj(r)) { errors.push(err("ROUND_MISSING", "rounds[" + i + "]", "缺少第 " + exp.round + " 輪")); return; }
    const p = "rounds[" + i + "]";
    if (r.round !== exp.round) errors.push(err("ROUND_ORDER", p + ".round", "第 " + (i + 1) + " 個位置應為第 " + exp.round + " 輪，實際 " + r.round));
    if (r.name !== exp.name) errors.push(err("ROUND_NAME", p + ".name", "第 " + exp.round + " 輪名稱應為「" + exp.name + "」，實際「" + r.name + "」"));
    if (r.input === undefined || r.input === null) errors.push(err("ROUND_INPUT_MISSING", p + ".input", "每輪必須保存輸入"));
    if (r.output === undefined || r.output === null) errors.push(err("ROUND_OUTPUT_MISSING", p + ".output", "每輪必須保存輸出"));
    if (!Array.isArray(r.citations)) errors.push(err("ROUND_CITATIONS_MISSING", p + ".citations", "每輪必須保存引用清單"));
    if (!Object.prototype.hasOwnProperty.call(r, "revision_reason")) errors.push(err("ROUND_REVISION_REASON_MISSING", p + ".revision_reason", "每輪必須保存修正原因欄位"));
    if (exp.round === 5 && !nonEmpty(r.revision_reason)) errors.push(err("ROUND5_REVISION_REASON_REQUIRED", p + ".revision_reason", "第 5 輪策略修正必須說明修正原因"));
    errors.push(...validateExecutionStatus(r).errors.map((e) => ({ ...e, field: p + "." + e.field })));
  });
  return result(errors);
}

/** 驗證統一 API 請求的 route。 */
export function validateApiRoute(route) {
  return API_ROUTES.includes(route) ? result([]) : result([err("INVALID_ROUTE", "route", "route 必須是 11 條之一：" + API_ROUTES.join(", "))]);
}

/** 驗證統一 API 回應共同格式。 */
export function validateApiResponse(res) {
  const errors = [];
  if (!isObj(res)) return result([err("INVALID_RESPONSE", null, "回應必須是物件")]);
  for (const f of ["ok", "route", "jurisdiction", "sources", "verification_status", "execution_status", "requires_human_review", "ai_disclosure", "generated_at"]) {
    if (res[f] === undefined) errors.push(err("MISSING_FIELD", f, "回應缺少 " + f));
  }
  if (res.route !== undefined) errors.push(...validateApiRoute(res.route).errors);
  if (res.verification_status !== undefined && !VERIFICATION_STATES.includes(res.verification_status)) errors.push(err("INVALID_VERIFICATION_STATUS", "verification_status", "查證狀態不符第十章"));
  errors.push(...validateExecutionStatus(res).errors);
  if (res.requires_human_review === false && ["documents", "strategy", "case-analysis", "opponent-analysis"].includes(res.route)) errors.push(err("HUMAN_REVIEW_REQUIRED", "requires_human_review", "分析與文書回應必須標記需人工覆核"));
  if (res.ai_disclosure !== undefined && !/AI/.test(String(res.ai_disclosure))) errors.push(err("AI_DISCLOSURE_REQUIRED", "ai_disclosure", "必須揭露 AI 身分"));
  return result(errors);
}

export default {
  CONTRACT_VERSION, REQUIRED_LEGAL_FIELDS, VERIFICATION_STATES, ENGINES, DEBATE_ROUNDS, EXECUTION_STATES, API_ROUTES,
  validateLegalVersionRecord, planAppendLegalVersion, detectVersionHashConflicts, validateVersionMutation, selectVersionAt,
  validatePublicSearchRequest, validateLiveResearchRecord, validateFixedKnowledgeRecord, validateCaseMemoryRecord, validateCaseMemoryScope,
  validateEngineRegistry, validateExecutionStatus, validateEngineResult, validateSixRoundDebate, validateApiRoute, validateApiResponse,
  normalizeVerificationStatus,
};
