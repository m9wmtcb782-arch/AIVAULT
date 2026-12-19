/**
 * AIVAULT AI Lawyer — frontend contract module (Bot 04, Steps 1–3).
 *
 * Defines and validates, without any network or storage access:
 *  - 20 source-citation fields (Ch. 4) — names aligned to the 三層知識架構 spec
 *    (feature/ai-lawyer-foundation-2026-12-19: AI-LAWYER-THREE-LAYER-ARCHITECTURE.md §3)
 *    and to Bot 02 / Bot 03 field names where they overlap.
 *  - 5 verification statuses (Ch. 10): CONFIRMED / NOT VERIFIED / REQUIRES REVIEW / REJECTED / PENDING
 *  - 5 model execution states (Ch. 13): MODEL_AVAILABLE / MODEL_UNAVAILABLE / RULE_ONLY /
 *    STRUCTURAL_OFFLINE / REQUIRES_REVIEW
 *  - 11 /api/legal/* routes and their `legal-research` multiplexer route names
 *  - confidentiality guard: confidential case data must never be sent to public search (Ch. 3.2 / 8.4)
 *  - 3-tier evidence separation: DISPLAY_IMAGE / OCR_RESULT / CONFIRMED_EVIDENCE
 *
 * The master chapter numbering (Ch. 3.2, 4, 8.4, 10, 13, 20) was not found as a committed
 * file in any origin branch at the time of writing; see docs/PHASE1-ARCHITECTURE.md §9.
 */

export const CONTRACT_VERSION = "bot04-steps1-3.v1";
/** Bot 01 authoritative shared contract (origin/feat/ai-lawyer-step1-3-contracts b1dc0989, contract_version 1.0.0) aligned verbatim. */
export const AUTHORITATIVE_CONTRACT = Object.freeze({ branch: "feat/ai-lawyer-step1-3-contracts", commit: "b1dc0989", contract_version: "1.0.0", maintainer: "Bot 01" });

/* ------------------------------------------------------------------ */
/* Chapter 4 — 20 source citation fields                               */
/* ------------------------------------------------------------------ */

/** 第四章 20 個強制欄位 — verbatim from Bot 01 legal-version.schema.json `required` (all 20 keys must be present; unknown values are explicit null / "UNKNOWN"). */
export const SOURCE_CITATION_FIELDS = Object.freeze([
  { name: "record_id", label: "資料唯一識別碼（每版本一筆）", type: "string" },
  { name: "source_id", label: "官方或原始資料來源識別碼", type: "string" },
  { name: "jurisdiction", label: "法域及國家", type: "string" },
  { name: "document_type", label: "資料類型", type: "enum" },
  { name: "title", label: "資料名稱", type: "string" },
  { name: "citation", label: "正式引用資訊", type: "string_or_unknown" },
  { name: "source_url", label: "原始來源網址（HTTPS）", type: "https_url" },
  { name: "published_at", label: "公布或發布日期", type: "date_or_unknown" },
  { name: "retrieved_at", label: "系統取得時間（含時區 ISO 8601）", type: "instant" },
  { name: "effective_from", label: "生效起始日期", type: "date_or_unknown" },
  { name: "effective_to", label: "生效結束日期（不含）", type: "date_or_unknown" },
  { name: "version_label", label: "法律版本識別", type: "string" },
  { name: "license_status", label: "授權狀態", type: "license_status" },
  { name: "verification_status", label: "查證狀態", type: "verification_status" },
  { name: "content_sha256", label: "內容 SHA-256", type: "sha256_or_null" },
  { name: "ingestion_status", label: "匯入狀態", type: "ingestion_status" },
  { name: "verified_at", label: "查證時間", type: "nullable" },
  { name: "verified_by", label: "查證方式或責任者", type: "nullable" },
  { name: "created_at", label: "系統建立時間（含時區 ISO 8601）", type: "instant" },
  { name: "updated_at", label: "系統最後更新時間（含時區 ISO 8601）", type: "instant" },
]);

export const SOURCE_CITATION_FIELD_NAMES = Object.freeze(SOURCE_CITATION_FIELDS.map((f) => f.name));

/** document_type enum — Bot 01 legal-version.schema.json. */
export const SOURCE_TYPES = Object.freeze([
  "constitution", "statute", "regulation", "administrative_rule", "judgment", "constitutional_decision",
  "interpretation", "legislative_material", "legislative_reason", "scholarship", "news", "public_sentiment", "other",
]);
export const LICENSE_STATUSES = Object.freeze(["PUBLIC_DOMAIN", "OPEN_LICENSE", "LICENSE_REVIEW_REQUIRED", "RESTRICTED", "UNKNOWN"]);
export const INGESTION_STATUSES = Object.freeze(["PENDING", "INGESTED", "SKIPPED_DUPLICATE", "HALTED_VERSION_CONFLICT", "REJECTED"]);

/**
 * Legacy names used by other branches, mapped onto Bot 01 names for display only.
 * Bot 03 citation / data-contracts: source_type, sha256. PR #156 doc: content_hash_sha256, official_title,
 * citation_number, version_id. Bot 02 spec: official_url. A legacy value is never used to invent a missing field.
 */
export const SOURCE_CITATION_ALIASES = Object.freeze({
  source_type: "document_type",
  official_title: "title",
  citation_number: "citation",
  sha256: "content_sha256",
  content_hash_sha256: "content_sha256",
  official_url: "source_url",
  version_id: "version_label",
});

/* ------------------------------------------------------------------ */
/* Chapter 10 — 5 verification statuses                                */
/* ------------------------------------------------------------------ */

export const VERIFICATION_STATUSES = Object.freeze({
  CONFIRMED: "CONFIRMED",
  NOT_VERIFIED: "NOT VERIFIED",
  REQUIRES_REVIEW: "REQUIRES REVIEW",
  REJECTED: "REJECTED",
  PENDING: "PENDING",
});

export const VERIFICATION_STATUS_LIST = Object.freeze(Object.values(VERIFICATION_STATUSES));

export const VERIFICATION_STATUS_LABELS = Object.freeze({
  "CONFIRMED": "已確認",
  "NOT VERIFIED": "未查證",
  "REQUIRES REVIEW": "需人工覆核",
  "REJECTED": "已駁回",
  "PENDING": "待處理",
});

/**
 * Map statuses used by other bots / specs to the 5 canonical verification statuses.
 * Conservative: nothing maps to CONFIRMED unless it explicitly says verified.
 */
const VERIFICATION_ALIASES = Object.freeze({
  "CONFIRMED": "CONFIRMED",
  "VERIFIED": "CONFIRMED",
  "VERIFIED_LOCAL_DATASET": "CONFIRMED",
  "NOT VERIFIED": "NOT VERIFIED",
  "NOT_VERIFIED": "NOT VERIFIED",
  "REQUIRES REVIEW": "REQUIRES REVIEW",
  "REQUIRES_REVIEW": "REQUIRES REVIEW",
  "REQUIRES_VERIFIED_CITATION": "REQUIRES REVIEW",
  "REQUIRES TEST": "REQUIRES REVIEW",
  "REJECTED": "REJECTED",
  "BLOCKED": "REQUIRES REVIEW",          // Bot 01 legacy mapping (PR156 / Bot02)
  "PENDING": "PENDING",
  "PENDING_BOT02": "PENDING",
  "pending_data_integration": "PENDING",
});

export function normalizeVerificationStatus(value) {
  if (value === null || value === undefined || value === "") return VERIFICATION_STATUSES.PENDING;
  const raw = String(value).trim();
  if (VERIFICATION_ALIASES[raw]) return VERIFICATION_ALIASES[raw];
  const upper = raw.toUpperCase();
  if (VERIFICATION_ALIASES[upper]) return VERIFICATION_ALIASES[upper];
  return VERIFICATION_STATUSES.NOT_VERIFIED; // unknown values are never treated as confirmed
}

export function isVerificationStatus(value) {
  return VERIFICATION_STATUS_LIST.includes(value);
}

/* ------------------------------------------------------------------ */
/* Chapter 13 — 5 model execution states                               */
/* ------------------------------------------------------------------ */

export const MODEL_EXECUTION_STATES = Object.freeze({
  MODEL_AVAILABLE: "MODEL_AVAILABLE",
  MODEL_UNAVAILABLE: "MODEL_UNAVAILABLE",
  RULE_ONLY: "RULE_ONLY",
  STRUCTURAL_OFFLINE: "STRUCTURAL_OFFLINE",
  REQUIRES_REVIEW: "REQUIRES_REVIEW",
});

export const MODEL_EXECUTION_STATE_LIST = Object.freeze(Object.values(MODEL_EXECUTION_STATES));

export const MODEL_EXECUTION_STATE_LABELS = Object.freeze({
  MODEL_AVAILABLE: "AI 模型可用",
  MODEL_UNAVAILABLE: "AI 模型不可用",
  RULE_ONLY: "僅規則流程",
  STRUCTURAL_OFFLINE: "離線結構流程",
  REQUIRES_REVIEW: "需人工覆核",
});

export const OFFLINE_NOT_AI_NOTICE = "注意：離線結構流程不等於真實 AI 推理。目前顯示的內容並非由真實 AI 法律推理產生，僅供整理參考，必須由合格人員人工覆核。";

const MODEL_STATE_ALIASES = Object.freeze({
  MODEL_AVAILABLE: "MODEL_AVAILABLE",
  FREE_MODEL_LIVE: "MODEL_AVAILABLE",     // Bot 03 verification_mode
  MODEL_UNAVAILABLE: "MODEL_UNAVAILABLE",
  RULE_ONLY: "RULE_ONLY",
  STRUCTURAL_OFFLINE: "STRUCTURAL_OFFLINE", // Bot 03 verification_mode
  REQUIRES_REVIEW: "REQUIRES_REVIEW",
  "REQUIRES REVIEW": "REQUIRES_REVIEW",
});

/** Normalize a model execution state. Unknown / missing => MODEL_UNAVAILABLE (never assume a model ran). */
export function normalizeModelExecutionState(value) {
  if (value === null || value === undefined || value === "") return MODEL_EXECUTION_STATES.MODEL_UNAVAILABLE;
  const raw = String(value).trim();
  return MODEL_STATE_ALIASES[raw] || MODEL_STATE_ALIASES[raw.toUpperCase()] || MODEL_EXECUTION_STATES.MODEL_UNAVAILABLE;
}

/**
 * Derive the model execution state from an API response.
 * Looks at model_execution_state, execution_state, verification_mode (Bot 03), model_status.
 */
export function modelExecutionStateFromResponse(res) {
  if (!res || typeof res !== "object") return MODEL_EXECUTION_STATES.MODEL_UNAVAILABLE;
  const candidates = [
    res.execution_status,                        // Bot 01 unified-api common response
    res.data && typeof res.data === "object" ? res.data.execution_status : undefined,
    res.model_execution_state,
    res.execution_state,
    res.verification_mode,
    res.model_status,
    res.data && typeof res.data === "object" ? (res.data.model_execution_state || res.data.verification_mode) : undefined,
  ];
  const found = candidates.find((v) => v !== undefined && v !== null && v !== "");
  let state = normalizeModelExecutionState(found);
  if (res.requires_human_review === true && state === MODEL_EXECUTION_STATES.MODEL_AVAILABLE && res.review_required_state === true) {
    state = MODEL_EXECUTION_STATES.REQUIRES_REVIEW;
  }
  return state;
}

/** Describe a state for UI. Non-available states always carry the offline-not-AI notice. */
export function describeModelExecutionState(value) {
  const state = normalizeModelExecutionState(value);
  const isRealModel = state === MODEL_EXECUTION_STATES.MODEL_AVAILABLE;
  return {
    state,
    label: MODEL_EXECUTION_STATE_LABELS[state],
    isRealModel,
    notice: isRealModel ? "AI 模型回覆仍需人工覆核，且本服務非持牌律師。" : OFFLINE_NOT_AI_NOTICE,
    severity: isRealModel ? "info" : "warning",
  };
}

/* ------------------------------------------------------------------ */
/* Routes — 11 /api/legal/* routes                                     */
/* ------------------------------------------------------------------ */

export const LEGAL_ROUTES = Object.freeze({
  // Bot 02 data layer (route names committed in feat/ai-lawyer-bot02-data)
  research: { route: "research", path: "/api/legal/research", owner: "bot02", publicSearch: true, confidentialAllowed: false },
  statutes: { route: "statutes", path: "/api/legal/statutes", owner: "bot02", publicSearch: true, confidentialAllowed: false },
  judgments: { route: "judgments", path: "/api/legal/judgments", owner: "bot02", publicSearch: true, confidentialAllowed: false },
  sentiment: { route: "sentiment", path: "/api/legal/sentiment", owner: "bot02", publicSearch: true, confidentialAllowed: false },
  // Bot 03 reasoning (paths committed in feat/ai-lawyer-bot03-reasoning)
  intake: { route: "intake", path: "/api/legal/intake", owner: "bot03", publicSearch: false, confidentialAllowed: true },
  caseAnalysis: { route: "case-analysis", path: "/api/legal/case-analysis", owner: "bot03", publicSearch: false, confidentialAllowed: true },
  evidence: { route: "evidence", path: "/api/legal/evidence", owner: "bot03", publicSearch: false, confidentialAllowed: true },
  opponentAnalysis: { route: "opponent-analysis", path: "/api/legal/opponent-analysis", owner: "bot03", publicSearch: false, confidentialAllowed: true },
  strategy: { route: "strategy", path: "/api/legal/strategy", owner: "bot03", publicSearch: false, confidentialAllowed: true },
  documents: { route: "documents", path: "/api/legal/documents", owner: "bot03", publicSearch: false, confidentialAllowed: true },
  // Bot 04 voice (listed as 1 of the 11 routes in Bot 01 unified-api.schema.json)
  voiceSession: { route: "voice-session", path: "/api/legal/voice-session", owner: "bot04", publicSearch: false, confidentialAllowed: true },
});

export const LEGAL_ROUTE_LIST = Object.freeze(Object.values(LEGAL_ROUTES));

export function findRoute(routeOrPath) {
  if (!routeOrPath) return null;
  const s = String(routeOrPath).replace(/^\/+/, "").replace(/^api\/legal\//, "").replace(/\/.*$/, "");
  return LEGAL_ROUTE_LIST.find((r) => r.route === s || r.route === routeOrPath) || null;
}

/* ------------------------------------------------------------------ */
/* Confidentiality guard against public search (Ch. 3.2 & 8.4)         */
/* ------------------------------------------------------------------ */

export class ConfidentialityViolationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "ConfidentialityViolationError";
    this.code = "CONFIDENTIAL_IN_PUBLIC_SEARCH"; // Bot 01 unified-api error code
    this.status = 0;
    this.retryable = false;
    this.details = details;
  }
  toJSON() { return { name: this.name, code: this.code, message: this.message, details: this.details }; }
}

/** Keys that indicate client confidential case data. */
/** Bot 01 contract-validator CONFIDENTIAL_CASE_FIELDS (verbatim), plus frontend-side confidential containers. */
export const BOT01_CONFIDENTIAL_CASE_FIELDS = Object.freeze(["case_id", "party_name", "parties", "client_name", "national_id", "id_number", "phone", "address", "email", "narrative", "case_narrative", "interview", "transcript", "evidence_text", "document_text", "confidential_facts"]);

export const CONFIDENTIAL_KEYS = Object.freeze([...new Set([...BOT01_CONFIDENTIAL_CASE_FIELDS,
  "case", "case_id", "caseId", "case_context", "context", "message", "transcript", "transcripts",
  "audio", "documents", "document", "pages", "evidence", "evidence_items", "facts", "client", "client_name",
  "party", "parties", "pii", "intake", "interview", "private_facts", "attachments", "files", "consent",
  "normalized_case", "conversation", "history",
])]);

/** Public search services / endpoints (external engines and the public legal search routes). */
export const PUBLIC_SEARCH_HOST_PATTERNS = Object.freeze([
  /(^|\.)google\.[a-z.]+$/i, /(^|\.)bing\.com$/i, /(^|\.)duckduckgo\.com$/i, /(^|\.)search\.yahoo\.com$/i,
  /(^|\.)baidu\.com$/i, /(^|\.)yandex\.[a-z.]+$/i, /(^|\.)brave\.com$/i, /(^|\.)searx\./i,
]);

export function isPublicSearchTarget(target) {
  if (!target) return false;
  const s = String(target);
  const route = findRoute(s.split("?")[0]);
  if (route && route.publicSearch && !/^https?:/i.test(s)) return true;
  const m = s.match(/[?&]route=([a-z-]+)/i);
  if (m) { const r = findRoute(m[1]); if (r && r.publicSearch) return true; }
  try {
    const u = new URL(s, "https://local.invalid");
    if (PUBLIC_SEARCH_HOST_PATTERNS.some((re) => re.test(u.hostname))) return true;
  } catch (_) { /* not a URL */ }
  return false;
}

function collectKeys(value, out = new Set(), depth = 0) {
  if (!value || typeof value !== "object" || depth > 6) return out;
  if (Array.isArray(value)) { for (const v of value) collectKeys(v, out, depth + 1); return out; }
  for (const [k, v] of Object.entries(value)) {
    if (v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0)) out.add(k);
    collectKeys(v, out, depth + 1);
  }
  return out;
}

/** Detect obvious personal identifiers inside free text (Taiwan ID, phone, email, bank-like numbers). */
export function containsPersonalIdentifiers(text) {
  const s = String(text || "");
  return /\b[A-Z][12]\d{8}\b/.test(s) || /\b09\d{2}[- ]?\d{3}[- ]?\d{3}\b/.test(s) || /[\w.+-]+@[\w-]+\.[\w.]+/.test(s) || /\b\d{10,16}\b/.test(s);
}

/**
 * Returns { allowed, reasons[] }. Blocks when target is a public search service AND the payload
 * carries confidential case data or personal identifiers.
 */
export function checkPublicSearchConfidentiality(target, payload, { confidential = false } = {}) {
  if (!isPublicSearchTarget(target)) return { allowed: true, reasons: [] };
  const reasons = [];
  if (confidential) reasons.push("呼叫端標記為機密案件資料");
  const keys = collectKeys(payload);
  const hit = CONFIDENTIAL_KEYS.filter((k) => keys.has(k));
  if (hit.length) reasons.push("包含機密欄位：" + hit.join(", "));
  const texts = [];
  const walk = (v, d = 0) => {
    if (d > 6 || v === null || v === undefined) return;
    if (typeof v === "string") texts.push(v);
    else if (Array.isArray(v)) v.forEach((x) => walk(x, d + 1));
    else if (typeof v === "object") Object.values(v).forEach((x) => walk(x, d + 1));
  };
  walk(payload);
  if (texts.some(containsPersonalIdentifiers)) reasons.push("查詢文字疑似包含個人識別資料（身分證號、電話、電子郵件或帳號）");
  return { allowed: reasons.length === 0, reasons };
}

export function assertPublicSearchSafe(target, payload, opts) {
  const r = checkPublicSearchConfidentiality(target, payload, opts);
  if (!r.allowed) {
    throw new ConfidentialityViolationError("已阻止將機密案件資料傳送至公開搜尋服務：" + r.reasons.join("；"), { target: String(target), reasons: r.reasons });
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Source citation normalization + validation                          */
/* ------------------------------------------------------------------ */

const SHA256_RE = /^[a-f0-9]{64}$/; // Bot 01: lowercase hex
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isDate(v) {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const d = new Date(v + "T00:00:00Z");
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}
function isHttps(v) {
  try { return new URL(v).protocol === "https:"; } catch (_) { return false; }
}

const isUnknown = (v) => v === null || v === "UNKNOWN";

/**
 * Produce an object with the 20 Bot 01 fields. Absent keys are shown as null for display; the validator
 * separately reports absent keys (the contract requires every key to be present).
 */
export function normalizeSourceCitation(input) {
  const src = input && typeof input === "object" ? input : {};
  const merged = {};
  for (const [alias, canonical] of Object.entries(SOURCE_CITATION_ALIASES)) {
    if (src[alias] !== undefined && src[canonical] === undefined) merged[canonical] = src[alias];
  }
  const out = {};
  for (const name of SOURCE_CITATION_FIELD_NAMES) {
    const v = src[name] !== undefined ? src[name] : merged[name];
    out[name] = v === undefined ? null : v;
  }
  out.verification_status = normalizeVerificationStatus(out.verification_status);
  return out;
}

export function citationFieldPresence(input) {
  const src = input && typeof input === "object" ? input : {};
  const present = new Set(Object.keys(src));
  for (const [alias, canonical] of Object.entries(SOURCE_CITATION_ALIASES)) if (src[alias] !== undefined) present.add(canonical);
  return SOURCE_CITATION_FIELD_NAMES.filter((n) => !present.has(n));
}

/**
 * Validate a source record against Bot 01 legal-version.schema.json (20 fields).
 * - every one of the 20 keys must be present (value may be null / "UNKNOWN" where the contract allows)
 * - CONFIRMED requires verified_at, verified_by and content_sha256
 * Missing values are reported, never filled in by guessing. A record that claims CONFIRMED but fails
 * these checks is displayed as REQUIRES REVIEW.
 */
export function validateSourceCitation(input) {
  const c = normalizeSourceCitation(input);
  const errors = [];
  const missing = citationFieldPresence(input);
  for (const f of SOURCE_CITATION_FIELDS) {
    if (missing.includes(f.name)) continue;
    const v = c[f.name];
    switch (f.type) {
      case "string": if (typeof v !== "string" || !v.trim()) errors.push(`${f.name} 必須是非空字串`); break;
      case "enum": if (!SOURCE_TYPES.includes(v)) errors.push(`${f.name} 不是已知資料類型：${v}`); break;
      case "string_or_unknown": if (!(isUnknown(v) || typeof v === "string")) errors.push(`${f.name} 必須是字串、null 或 UNKNOWN`); break;
      case "https_url": if (typeof v !== "string" || !/^https:\/\//.test(v) || !isHttps(v)) errors.push(`${f.name} 必須是 https 網址`); break;
      case "instant": if (typeof v !== "string" || !INSTANT_RE.test(v) || Number.isNaN(Date.parse(v))) errors.push(`${f.name} 必須是含時區的 ISO 8601 時間`); break;
      case "date_or_unknown": if (!(isUnknown(v) || isDate(v))) errors.push(`${f.name} 必須是 YYYY-MM-DD、null 或 UNKNOWN`); break;
      case "license_status": if (!LICENSE_STATUSES.includes(v)) errors.push(`${f.name} 不是已知授權狀態：${v}`); break;
      case "ingestion_status": if (!INGESTION_STATUSES.includes(v)) errors.push(`${f.name} 不是已知匯入狀態：${v}`); break;
      case "sha256_or_null": if (!(v === null || (typeof v === "string" && SHA256_RE.test(v)))) errors.push(`${f.name} 必須是 64 位 SHA-256 或 null`); break;
      default: break;
    }
  }
  const declared = input && typeof input === "object" ? input.verification_status : undefined;
  if (declared !== undefined && declared !== null && !isVerificationStatus(declared)) {
    // legacy value: normalized for display; noted, not an error of the source
  }
  if (isDate(c.effective_from) && isDate(c.effective_to) && c.effective_to <= c.effective_from) errors.push("effective_to 必須晚於 effective_from（區間不含結束日）");
  let status = c.verification_status;
  if (status === VERIFICATION_STATUSES.CONFIRMED) {
    const lacks = ["verified_at", "verified_by", "content_sha256"].filter((k) => c[k] === null || c[k] === undefined || c[k] === "");
    if (lacks.length) errors.push("CONFIRMED 必須有 " + lacks.join("、"));
    if (missing.length || errors.length) status = VERIFICATION_STATUSES.REQUIRES_REVIEW;
  }
  return { valid: missing.length === 0 && errors.length === 0, missing, errors, citation: { ...c, verification_status: status } };
}

/* ------------------------------------------------------------------ */
/* 3-tier evidence separation (Ch. 3.2 / 8.4)                          */
/* ------------------------------------------------------------------ */

export const EVIDENCE_TIERS = Object.freeze({
  DISPLAY_IMAGE: "DISPLAY_IMAGE",
  OCR_RESULT: "OCR_RESULT",
  CONFIRMED_EVIDENCE: "CONFIRMED_EVIDENCE",
});

export const EVIDENCE_TIER_LABELS = Object.freeze({
  DISPLAY_IMAGE: "展示影像",
  OCR_RESULT: "OCR 辨識結果",
  CONFIRMED_EVIDENCE: "已確認證據",
});

export const EVIDENCE_TIER_DESCRIPTIONS = Object.freeze({
  DISPLAY_IMAGE: "相機預覽或上傳的原始影像／PDF，尚未辨識、未查證。",
  OCR_RESULT: "自動 OCR 或文字抽取的草稿，可能有錯字或遺漏，未查證，需人工核對。",
  CONFIRMED_EVIDENCE: "已由使用者逐頁核對並明確確認，才可送出分析或作為引用依據。",
});

const TIER_TRANSITIONS = Object.freeze({
  DISPLAY_IMAGE: ["OCR_RESULT"],
  OCR_RESULT: ["CONFIRMED_EVIDENCE", "DISPLAY_IMAGE"],
  CONFIRMED_EVIDENCE: ["OCR_RESULT"],
});

export function canTransitionEvidenceTier(from, to) {
  return !!(TIER_TRANSITIONS[from] && TIER_TRANSITIONS[from].includes(to));
}

/**
 * Transition helper. Confirming requires an explicit user action flag; OCR can never
 * auto-promote to CONFIRMED_EVIDENCE.
 */
export function transitionEvidenceTier(doc, to, { userConfirmed = false, by = null } = {}) {
  const from = (doc && doc.evidenceTier) || EVIDENCE_TIERS.DISPLAY_IMAGE;
  if (!EVIDENCE_TIER_LABELS[to]) throw new Error("未知的證據層級：" + to);
  if (!canTransitionEvidenceTier(from, to)) throw new Error(`不允許的證據層級轉換：${from} → ${to}`);
  if (to === EVIDENCE_TIERS.CONFIRMED_EVIDENCE && userConfirmed !== true) throw new Error("確認為證據必須由使用者明確操作");
  doc.evidenceTier = to;
  doc.tierHistory = Array.isArray(doc.tierHistory) ? doc.tierHistory : [];
  doc.tierHistory.push({ from, to, at: new Date().toISOString(), by: to === EVIDENCE_TIERS.CONFIRMED_EVIDENCE ? (by || "user") : (by || "system") });
  if (to !== EVIDENCE_TIERS.CONFIRMED_EVIDENCE) doc.confirmedAt = null;
  else doc.confirmedAt = new Date().toISOString();
  return doc;
}

export default {
  CONTRACT_VERSION, SOURCE_CITATION_FIELDS, SOURCE_CITATION_FIELD_NAMES, SOURCE_TYPES, VERIFICATION_STATUSES,
  VERIFICATION_STATUS_LIST, normalizeVerificationStatus, MODEL_EXECUTION_STATES, MODEL_EXECUTION_STATE_LIST,
  normalizeModelExecutionState, modelExecutionStateFromResponse, describeModelExecutionState, OFFLINE_NOT_AI_NOTICE,
  LEGAL_ROUTES, LEGAL_ROUTE_LIST, findRoute, checkPublicSearchConfidentiality, assertPublicSearchSafe,
  normalizeSourceCitation, validateSourceCitation, EVIDENCE_TIERS, EVIDENCE_TIER_LABELS, transitionEvidenceTier,
};
