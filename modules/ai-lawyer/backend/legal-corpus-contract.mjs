/**
 * Canonical corpus contract for Taiwan legal materials.
 *
 * This validates already-normalized records only. It deliberately does not
 * parse XML/ZIP, fetch official sources, write to Supabase, or infer legal effect.
 */
export const LEGAL_CORPUS_CONTRACT_VERSION = "tw-legal-corpus.v1";

const INSTRUMENT_LEVELS = new Set(["law", "order"]);
const SOURCE_IDS = new Set(["taiwan_law_xml", "taiwan_order_xml"]);
const HASH_RE = /^[a-f0-9]{64}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ARTICLE_RE = /^第[0-9０-９一二三四五六七八九十百千之-]+條(?:之[0-9０-９一二三四五六七八九十百千]+)?$/;

function fail(code, message) {
  return { valid: false, error: { code, message } };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isDateOrNull(value) {
  return value === null || (typeof value === "string" && DATE_RE.test(value) && !Number.isNaN(Date.parse(value)));
}

export function validateLegalInstrumentRecord(input) {
  if (!isPlainObject(input)) return fail("INVALID_INSTRUMENT", "Instrument must be an object.");
  const allowed = new Set([
    "source_id", "jurisdiction", "instrument_level", "law_name", "pcode",
    "official_url", "latest_amendment_date", "effective_date", "effective_content",
    "repealed", "content_hash", "attribution",
  ]);
  const unknown = Object.keys(input).filter((key) => !allowed.has(key));
  if (unknown.length) return fail("UNEXPECTED_FIELDS", "Unknown instrument fields are not accepted.");
  if (!SOURCE_IDS.has(input.source_id)) return fail("INVALID_SOURCE", "Unknown official source id.");
  if (input.jurisdiction !== "TW") return fail("UNSUPPORTED_JURISDICTION", "Only Taiwan materials are supported.");
  if (!INSTRUMENT_LEVELS.has(input.instrument_level)) return fail("INVALID_INSTRUMENT_LEVEL", "Expected law or order.");
  if ((input.source_id === "taiwan_law_xml") !== (input.instrument_level === "law")) {
    return fail("SOURCE_LEVEL_MISMATCH", "Source feed and instrument level do not match.");
  }
  for (const key of ["law_name", "pcode", "official_url", "content_hash", "attribution"]) {
    if (typeof input[key] !== "string" || !input[key].trim()) return fail("REQUIRED_FIELD_MISSING", key + " is required.");
  }
  if (!HASH_RE.test(input.content_hash)) return fail("INVALID_CONTENT_HASH", "content_hash must be a SHA-256 hex digest.");
  for (const key of ["latest_amendment_date", "effective_date"]) {
    if (!isDateOrNull(input[key] ?? null)) return fail("INVALID_DATE", key + " must be YYYY-MM-DD or null.");
  }
  if (typeof input.repealed !== "boolean") return fail("INVALID_REPEALED_FLAG", "repealed must be boolean.");
  if (input.effective_content !== null && typeof input.effective_content !== "string") {
    return fail("INVALID_EFFECTIVE_CONTENT", "effective_content must be string or null.");
  }
  return { valid: true, value: Object.freeze({ ...input }) };
}

export function validateLegalArticleRecord(input) {
  if (!isPlainObject(input)) return fail("INVALID_ARTICLE", "Article must be an object.");
  const allowed = new Set([
    "instrument_key", "article_number", "article_text", "chapter_path",
    "article_order", "content_hash",
  ]);
  const unknown = Object.keys(input).filter((key) => !allowed.has(key));
  if (unknown.length) return fail("UNEXPECTED_FIELDS", "Unknown article fields are not accepted.");
  for (const key of ["instrument_key", "article_number", "article_text", "content_hash"]) {
    if (typeof input[key] !== "string" || !input[key].trim()) return fail("REQUIRED_FIELD_MISSING", key + " is required.");
  }
  if (!ARTICLE_RE.test(input.article_number)) return fail("INVALID_ARTICLE_NUMBER", "Article number is not in a supported Taiwan format.");
  if (!HASH_RE.test(input.content_hash)) return fail("INVALID_CONTENT_HASH", "content_hash must be a SHA-256 hex digest.");
  if (input.chapter_path !== undefined && input.chapter_path !== null &&
      (!Array.isArray(input.chapter_path) || input.chapter_path.some((part) => typeof part !== "string"))) {
    return fail("INVALID_CHAPTER_PATH", "chapter_path must be an array of strings or null.");
  }
  if (input.article_order !== undefined && (!Number.isSafeInteger(input.article_order) || input.article_order < 0)) {
    return fail("INVALID_ARTICLE_ORDER", "article_order must be a non-negative safe integer.");
  }
  return { valid: true, value: Object.freeze({ ...input }) };
}

export function validateLegalImportRun(input) {
  if (!isPlainObject(input)) return fail("INVALID_IMPORT_RUN", "Import run must be an object.");
  const allowed = new Set([
    "source_id", "retrieved_at", "source_content_hash", "parser_version",
    "status", "instrument_count", "article_count", "error_code",
  ]);
  const unknown = Object.keys(input).filter((key) => !allowed.has(key));
  if (unknown.length) return fail("UNEXPECTED_FIELDS", "Unknown import-run fields are not accepted.");
  if (!SOURCE_IDS.has(input.source_id)) return fail("INVALID_SOURCE", "Unknown official source id.");
  if (typeof input.retrieved_at !== "string" || Number.isNaN(Date.parse(input.retrieved_at))) {
    return fail("INVALID_RETRIEVED_AT", "retrieved_at must be an ISO date-time.");
  }
  if (!HASH_RE.test(input.source_content_hash ?? "")) return fail("INVALID_CONTENT_HASH", "source_content_hash must be a SHA-256 hex digest.");
  if (typeof input.parser_version !== "string" || !input.parser_version.trim()) return fail("REQUIRED_FIELD_MISSING", "parser_version is required.");
  if (!["staged", "validated", "rejected", "committed"].includes(input.status)) return fail("INVALID_IMPORT_STATUS", "Unsupported import status.");
  for (const key of ["instrument_count", "article_count"]) {
    if (!Number.isSafeInteger(input[key]) || input[key] < 0) return fail("INVALID_COUNT", key + " must be a non-negative integer.");
  }
  return { valid: true, value: Object.freeze({ ...input }) };
}
