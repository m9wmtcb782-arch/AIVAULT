/**
 * Canonical corpus contract for Taiwan legal materials.
 * Validates normalized records only; no XML/ZIP parsing, network, DB writes, or legal-effect inference.
 */
export const LEGAL_CORPUS_CONTRACT_VERSION = "tw-legal-corpus.v1";
const LEVELS = new Set(["law", "order"]);
const SOURCES = new Set(["taiwan_law_xml", "taiwan_order_xml"]);
const HASH = /^[a-f0-9]{64}$/i;
const ARTICLE = /^第[0-9０-９一二三四五六七八九十百千之-]+條(?:之[0-9０-９一二三四五六七八九十百千]+)?$/;
const fail = (code, message) => ({ valid: false, error: { code, message } });
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function validDate(v) {
  if (v === null) return true;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y,m,d] = v.split("-").map(Number), dt = new Date(Date.UTC(y,m-1,d));
  return dt.getUTCFullYear()===y && dt.getUTCMonth()===m-1 && dt.getUTCDate()===d;
}
export function validateLegalInstrumentRecord(v) {
  if (!object(v)) return fail("INVALID_INSTRUMENT","Instrument must be an object.");
  const allowed = new Set(["source_id","jurisdiction","instrument_level","law_name","source_key","pcode","official_url","latest_amendment_date","effective_date","effective_content","repealed","content_hash","attribution"]);
  if (Object.keys(v).some(k=>!allowed.has(k))) return fail("UNEXPECTED_FIELDS","Unknown instrument fields are not accepted.");
  if (!SOURCES.has(v.source_id)) return fail("INVALID_SOURCE","Unknown official source id.");
  if (v.jurisdiction!=="TW") return fail("UNSUPPORTED_JURISDICTION","Only Taiwan materials are supported.");
  if (!LEVELS.has(v.instrument_level)) return fail("INVALID_INSTRUMENT_LEVEL","Expected law or order.");
  if ((v.source_id==="taiwan_law_xml") !== (v.instrument_level==="law")) return fail("SOURCE_LEVEL_MISMATCH","Source feed and instrument level do not match.");
  for (const k of ["law_name","official_url","content_hash","attribution"]) if (typeof v[k]!=="string" || !v[k].trim()) return fail("REQUIRED_FIELD_MISSING",k+" is required.");
  for (const k of ["source_key","pcode"]) if (v[k]!==undefined && v[k]!==null && (typeof v[k]!=="string" || !v[k].trim())) return fail("INVALID_SOURCE_KEY",k+" must be a non-empty string when present.");
  if (!HASH.test(v.content_hash)) return fail("INVALID_CONTENT_HASH","content_hash must be a SHA-256 hex digest.");
  for (const k of ["latest_amendment_date","effective_date"]) if (!validDate(v[k]??null)) return fail("INVALID_DATE",k+" must be a valid YYYY-MM-DD date or null.");
  if (typeof v.repealed!=="boolean") return fail("INVALID_REPEALED_FLAG","repealed must be boolean.");
  if (v.effective_content!==undefined && v.effective_content!==null && typeof v.effective_content!=="string") return fail("INVALID_EFFECTIVE_CONTENT","effective_content must be string or null.");
  return { valid:true, value:Object.freeze({...v}) };
}
export function validateLegalArticleRecord(v) {
  if (!object(v)) return fail("INVALID_ARTICLE","Article must be an object.");
  const allowed = new Set(["instrument_key","article_number","article_text","chapter_path","article_order","content_hash"]);
  if (Object.keys(v).some(k=>!allowed.has(k))) return fail("UNEXPECTED_FIELDS","Unknown article fields are not accepted.");
  for (const k of ["instrument_key","article_number","article_text","content_hash"]) if (typeof v[k]!=="string" || !v[k].trim()) return fail("REQUIRED_FIELD_MISSING",k+" is required.");
  if (!ARTICLE.test(v.article_number)) return fail("INVALID_ARTICLE_NUMBER","Article number is not in a supported Taiwan format.");
  if (!HASH.test(v.content_hash)) return fail("INVALID_CONTENT_HASH","content_hash must be a SHA-256 hex digest.");
  if (v.chapter_path!==undefined && v.chapter_path!==null && (!Array.isArray(v.chapter_path)||v.chapter_path.some(x=>typeof x!=="string"))) return fail("INVALID_CHAPTER_PATH","chapter_path must be an array of strings or null.");
  if (v.article_order!==undefined && (!Number.isSafeInteger(v.article_order)||v.article_order<0)) return fail("INVALID_ARTICLE_ORDER","article_order must be a non-negative safe integer.");
  return { valid:true, value:Object.freeze({...v}) };
}
export function validateLegalImportRun(v) {
  if (!object(v)) return fail("INVALID_IMPORT_RUN","Import run must be an object.");
  const allowed = new Set(["source_id","retrieved_at","source_content_hash","parser_version","status","instrument_count","article_count","error_code"]);
  if (Object.keys(v).some(k=>!allowed.has(k))) return fail("UNEXPECTED_FIELDS","Unknown import-run fields are not accepted.");
  if (!SOURCES.has(v.source_id)) return fail("INVALID_SOURCE","Unknown official source id.");
  if (typeof v.retrieved_at!=="string" || Number.isNaN(Date.parse(v.retrieved_at))) return fail("INVALID_RETRIEVED_AT","retrieved_at must be an ISO date-time.");
  if (!HASH.test(v.source_content_hash??"")) return fail("INVALID_CONTENT_HASH","source_content_hash must be a SHA-256 hex digest.");
  if (typeof v.parser_version!=="string"||!v.parser_version.trim()) return fail("REQUIRED_FIELD_MISSING","parser_version is required.");
  if (!["staged","validated","rejected","committed"].includes(v.status)) return fail("INVALID_IMPORT_STATUS","Unsupported import status.");
  for (const k of ["instrument_count","article_count"]) if (!Number.isSafeInteger(v[k])||v[k]<0) return fail("INVALID_COUNT",k+" must be a non-negative integer.");
  return { valid:true, value:Object.freeze({...v}) };
}
