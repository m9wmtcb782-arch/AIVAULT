/**
 * AIVAULT AI LAWYER — Bot 02（Wave 7）
 * 裁判（判決）搜尋：只搜尋「已上傳」或「已載入的開放資料」裁判紀錄，不連網、不抓取司法院。
 *
 * - 篩選：court、case_type / word（字別）、case_number（案號，正規化空白）、cause、date_from / date_to、query / keywords、jurisdiction。
 * - 排除 is_removed === true、record_status / verification_status 為 RETRACTED / QUARANTINED 的紀錄。
 * - 司法院自動抓取／API 目前不可用：一律附 judicial_source_status: "BLOCKED"。
 * - 無符合結果時回傳空陣列與 NOT VERIFIED，絕不捏造裁判。
 * - 非 TW 法域若資料集中沒有該法域已驗證裁判：不回退 TW，回 [] + NOT VERIFIED + JURISDICTION_NOT_INDEXED。
 */

import { normalizeCaseNo } from "../parsers/judgment-parser.mjs";

export const JUDICIAL_SOURCE_STATUS = "BLOCKED";
const EXCLUDED = new Set(["RETRACTED", "QUARANTINED"]);

const norm = (s) => String(s ?? "").normalize("NFKC").replace(/[\s\u3000]+/g, "").toLowerCase();

/** 案號正規化：全形轉半形、去除空白，將「字 第」統一為「字第」；可解析時輸出「110年度台上字第123號」 */
export function normalizeJudgmentCaseNo(s) {
  if (s === null || s === undefined || s === "") return null;
  const t = String(s).normalize("NFKC").replace(/[\s\u3000]+/g, "");
  const n = normalizeCaseNo(t);
  return n ?? t;
}

function caseParts(caseNo) {
  const n = normalizeJudgmentCaseNo(caseNo);
  const m = n ? n.match(/^([0-9]{2,3})年度(.+?)字第([0-9]+(?:-[0-9]+)?)號$/) : null;
  return m ? { year: m[1], word: m[2], number: m[3], normalized: n } : { year: null, word: null, number: null, normalized: n };
}

function view(r) {
  const p = r.parsed ?? r.metadata?.parsed ?? {};
  const md = r.metadata ?? {};
  const caseNo = r.case_no ?? r.citation ?? p.case_no ?? md.case_no ?? null;
  const parts = caseParts(caseNo);
  return {
    raw: r,
    jurisdiction: r.jurisdiction ?? md.jurisdiction ?? "TW",
    court: r.court_name ?? r.court ?? p.court_name ?? md.court_name ?? null,
    word: r.jcase ?? r.case_type ?? p.jcase ?? md.jcase ?? parts.word,
    case_no: parts.normalized,
    cause: r.cause_of_action ?? r.cause ?? r.jtitle ?? p.cause_of_action ?? md.cause_of_action ?? null,
    date: r.judgment_date ?? p.judgment_date ?? md.judgment_date ?? r.published_at ?? null,
    text: [r.title, r.citation, r.content_text, r.full_text, p.full_text, p.holding, p.reasoning, md.full_text].filter((x) => typeof x === "string").join("\n"),
  };
}

function excluded(r) {
  return r.is_removed === true || EXCLUDED.has(r.record_status) || EXCLUDED.has(r.verification_status) || r.ingestion_status === "HALTED_VERSION_CONFLICT";
}

function isDate(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s); }

/**
 * @param {Array<object>} records 已上傳或已載入開放資料的裁判紀錄（標準 20 欄位，可附 parsed / metadata）
 * @param {object} filters { court, case_type, word, case_number, cause, date_from, date_to, query, keywords, jurisdiction, limit }
 */
export function searchJudgments(records, filters = {}) {
  const jurisdiction = String(filters.jurisdiction ?? "TW").toUpperCase();
  const limit = Math.min(Math.max(Number(filters.limit) || 20, 1), 200);
  const base = {
    jurisdiction,
    judicial_source_status: JUDICIAL_SOURCE_STATUS,
    judicial_source_note: "司法院裁判書自動抓取／開放 API 目前不可用；僅搜尋已上傳或已載入的裁判資料",
    filters: { ...filters },
  };
  const all = (Array.isArray(records) ? records : []).filter((r) => r && typeof r === "object").map(view);
  const inJurisdiction = all.filter((v) => String(v.jurisdiction).toUpperCase() === jurisdiction);

  if (jurisdiction !== "TW" && !inJurisdiction.some((v) => v.raw.verification_status === "CONFIRMED")) {
    return { ...base, items: [], results: [], total: 0, verification_status: "NOT VERIFIED", reason: "JURISDICTION_NOT_INDEXED", reason_note: "該法域尚未建庫" };
  }

  const word = filters.case_type ?? filters.word ?? null;
  const caseNo = filters.case_number ? normalizeJudgmentCaseNo(filters.case_number) : null;
  const kws = []
    .concat(typeof filters.query === "string" && filters.query.trim() ? [filters.query] : [])
    .concat(Array.isArray(filters.keywords) ? filters.keywords : (typeof filters.keywords === "string" ? filters.keywords.split(/[\s,，]+/) : []))
    .map(norm).filter(Boolean);

  const hits = inJurisdiction.filter((v) => !excluded(v.raw))
    .filter((v) => !filters.court || norm(v.court).includes(norm(filters.court)))
    .filter((v) => !word || norm(v.word) === norm(word))
    .filter((v) => !caseNo || v.case_no === caseNo)
    .filter((v) => !filters.cause || norm(v.cause).includes(norm(filters.cause)))
    .filter((v) => !filters.date_from || (isDate(v.date) && v.date.slice(0, 10) >= filters.date_from))
    .filter((v) => !filters.date_to || (isDate(v.date) && v.date.slice(0, 10) <= filters.date_to))
    .filter((v) => kws.every((k) => norm(v.text + " " + (v.cause ?? "") + " " + (v.court ?? "")).includes(k)))
    .map((v) => ({
      record_id: v.raw.record_id ?? null,
      source_id: v.raw.source_id ?? null,
      jurisdiction: v.jurisdiction,
      court: v.court,
      case_type: v.word,
      case_no: v.case_no,
      cause: v.cause,
      judgment_date: v.date,
      title: v.raw.title ?? null,
      source_url: v.raw.source_url ?? null,
      content_sha256: v.raw.content_sha256 ?? null,
      verification_status: v.raw.verification_status ?? "NOT VERIFIED",
      license_status: v.raw.license_status ?? null,
    }));

  if (!hits.length) {
    return { ...base, items: [], results: [], total: 0, verification_status: "NOT VERIFIED", reason: "NO_MATCHING_JUDGMENT", reason_note: "已載入的裁判資料中沒有符合條件的紀錄；不代表不存在此裁判" };
  }
  const allConfirmed = hits.every((h) => h.verification_status === "CONFIRMED");
  return { ...base, items: hits.slice(0, limit), results: hits.slice(0, limit), total: hits.length, verification_status: allConfirmed ? "CONFIRMED" : "NOT VERIFIED", reason: null };
}
