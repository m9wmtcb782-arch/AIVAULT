/**
 * Wave 16：法條文字 SHA-256 快照驗證。
 * 使用 node:crypto（Node 與 Deno 皆原生支援），同步且確定。
 * 只有雜湊相符且欄位完整的紀錄才算已驗證；任何不符或缺漏都不會默默通過。
 */
import { createHash } from "node:crypto";

export const FEE_PROCEDURE_STATUTE_ARTICLES = Object.freeze({
  civil_first_instance: Object.freeze({ pcode: "B0010001", articles: Object.freeze(["77-13"]) }),
  civil_second_third_instance: Object.freeze({ pcode: "B0010001", articles: Object.freeze(["77-16"]) }),
  payment_order: Object.freeze({ pcode: "B0010001", articles: Object.freeze(["77-19"]) }),
  provisional_attachment: Object.freeze({ pcode: "B0010001", articles: Object.freeze(["77-19"]) }),
  mediation: Object.freeze({ pcode: "B0010001", articles: Object.freeze(["77-20"]) }),
  compulsory_execution: Object.freeze({ pcode: "B0010004", articles: Object.freeze(["28-2"]) }),
});

/** 唯讀盤點的 Bot 02 Wave 10 commit（未合併）。 */
export const BOT02_WAVE10_AUDITED_COMMIT = "31506f6b";

const txt = (v) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

export function computeStatuteTextSha256(text) {
  return createHash("sha256").update(typeof text === "string" ? text : "", "utf8").digest("hex");
}

function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
  return JSON.stringify(value);
}

export function normalizeArticleNo(v) {
  let s = txt(v).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  s = s.replace(/^第\s*/, "").replace(/\s*條$/, "").replace(/\s+/g, "");
  s = s.replace(/之/g, "-").replace(/[－—–]/g, "-");
  return s;
}

export function verifyStatuteSnapshotRecord(record) {
  const raw = record && typeof record === "object" ? record : {};
  // 相容 Bot 02 Wave 10 實際格式：article_content → text、article_key / article_no_raw → article_no、LawURL → source_url。
  const r = {
    ...raw,
    text: typeof raw.text === "string" ? raw.text : typeof raw.article_content === "string" ? raw.article_content : raw.text,
    article_no: raw.article_no ?? raw.article_key ?? raw.article_no_raw,
    source_url: raw.source_url ?? raw.LawURL,
  };
  const missing = [];
  for (const f of ["pcode", "article_no", "text", "content_sha256", "source_url"]) {
    if (f === "article_no") { if (!normalizeArticleNo(r.article_no)) missing.push(f); }
    else if (!txt(r[f])) missing.push(f);
  }
  const normalized = normalizeArticleNo(r.article_no);
  const computed = typeof r.text === "string" && r.text.length ? computeStatuteTextSha256(r.text) : null;
  const expected = txt(r.content_sha256).toLowerCase();
  const base = { pcode: txt(r.pcode) || null, article_no: txt(r.article_no) || null, normalized_article_no: normalized || null, computed_sha256: computed, expected_sha256: expected || null, source_url: txt(r.source_url) || null };
  if (missing.length) return { ...base, valid: false, reason: "MISSING_REQUIRED_FIELDS", missing_fields: missing };
  if (!/^https?:\/\/[^\s]+$/i.test(txt(r.source_url))) return { ...base, valid: false, reason: "INVALID_SOURCE_URL" };
  if (!/^[a-f0-9]{64}$/.test(expected)) return { ...base, valid: false, reason: "INVALID_CONTENT_SHA256_FORMAT" };
  if (computed !== expected) return { ...base, valid: false, reason: "SHA256_MISMATCH" };
  return { ...base, valid: true, reason: null, text_length: r.text.length };
}

function recordsOf(snapshot) {
  if (Array.isArray(snapshot)) return snapshot;
  if (snapshot && typeof snapshot === "object") {
    for (const k of ["statutes", "records", "items", "articles"]) if (Array.isArray(snapshot[k])) return snapshot[k];
    if (snapshot.verified_records && Array.isArray(snapshot.verified_records)) return null; // already a bundle result
    // 單筆法條紀錄物件。
    if (["text", "article_content", "content_sha256"].some((k) => k in snapshot)) return [snapshot];
  }
  return null;
}

export function verifyStatuteSnapshotBundle(snapshot) {
  if (snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) && Array.isArray(snapshot.verified_records) && Array.isArray(snapshot.rejected_records)) {
    return snapshot;
  }
  const recs = recordsOf(snapshot);
  if (!recs) return { all_valid: false, verified_count: 0, rejected_count: 0, verified_records: [], rejected_records: [], lookup: {}, lookup_by_article: {}, reason: snapshot === undefined || snapshot === null ? "NO_SNAPSHOT" : "UNRECOGNIZED_SNAPSHOT_FORMAT", execution_status: "RULE_ONLY", external_calls: 0 };
  let snapshotHash = null;
  if (snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) && typeof snapshot.snapshot_sha256 === "string") {
    const { snapshot_sha256, ...rest } = snapshot;
    const computed = computeStatuteTextSha256(canonicalJson(rest));
    snapshotHash = { expected: snapshot_sha256.toLowerCase(), computed, valid: computed === snapshot_sha256.toLowerCase() };
  }
  if (snapshotHash && !snapshotHash.valid) {
    // 整包雜湊不符：全部拒絕。若其中有條文內容雜湊不符，優先回報 SHA256_MISMATCH 並指出該條文。
    const per = recs.map((rec, i) => ({ index: i, ...verifyStatuteSnapshotRecord(rec) }));
    const contentBad = per.some((x) => x.reason === "SHA256_MISMATCH");
    return { all_valid: false, total_records: recs.length, verified_count: 0, rejected_count: recs.length, verified_records: [], rejected_records: per.map((x) => ({ ...x, valid: false, record_reason: x.reason, reason: x.reason === "SHA256_MISMATCH" ? "SHA256_MISMATCH" : "SNAPSHOT_SHA256_MISMATCH" })), lookup: {}, lookup_by_article: {}, snapshot_sha256_check: snapshotHash, reason: contentBad ? "SHA256_MISMATCH" : "SNAPSHOT_SHA256_MISMATCH", execution_status: "RULE_ONLY", external_calls: 0 };
  }
  const verified_records = [];
  const rejected_records = [];
  const lookup = {};
  const lookup_by_article = {};
  recs.forEach((rec, i) => {
    const v = verifyStatuteSnapshotRecord(rec);
    const entry = { index: i, ...v, text: rec && typeof rec.text === "string" ? rec.text : null };
    if (v.valid) {
      verified_records.push(entry);
      lookup[v.pcode + "|" + v.normalized_article_no] = entry;
      (lookup_by_article[v.normalized_article_no] ||= []).push(entry);
    } else rejected_records.push(entry);
  });
  return {
    all_valid: recs.length > 0 && rejected_records.length === 0,
    total_records: recs.length,
    verified_count: verified_records.length,
    rejected_count: rejected_records.length,
    verified_records,
    rejected_records,
    lookup,
    lookup_by_article,
    reason: recs.length ? null : "EMPTY_SNAPSHOT",
    snapshot_sha256_check: snapshotHash,
    execution_status: "RULE_ONLY",
    external_calls: 0,
  };
}

export function resolveFeeProcedureStatuteVerification(procedureId, snapshotOrResult) {
  const map = FEE_PROCEDURE_STATUTE_ARTICLES[procedureId];
  const fail = (reason, extra = {}) => ({ procedure: procedureId, statute_text_pending_bot02: true, statute_snapshot_verified: false, verified_statute_source: null, verification_status: "REQUIRES REVIEW", verification_failure_reason: reason, ...extra });
  if (!map) return fail("UNKNOWN_FEE_PROCEDURE");
  if (snapshotOrResult === undefined || snapshotOrResult === null) return fail("NO_SNAPSHOT");
  const bundle = verifyStatuteSnapshotBundle(snapshotOrResult);
  const sources = [];
  for (const art of map.articles) {
    const hit = bundle.lookup ? bundle.lookup[map.pcode + "|" + art] : null;
    if (!hit) {
      const rejected = (bundle.rejected_records || []).find((x) => x.normalized_article_no === art && (!x.pcode || x.pcode === map.pcode));
      const otherPcode = (bundle.lookup_by_article && bundle.lookup_by_article[art] || []).length > 0;
      return fail(rejected ? rejected.reason : otherPcode ? "PCODE_MISMATCH" : bundle.reason || "ARTICLE_NOT_IN_SNAPSHOT", { required_statute: { pcode: map.pcode, article_no: art } });
    }
    sources.push({ pcode: hit.pcode, article_no: hit.normalized_article_no, content_sha256: hit.computed_sha256, source_url: hit.source_url, verified_by_sha256: true });
  }
  return { procedure: procedureId, statute_text_pending_bot02: false, statute_snapshot_verified: true, verified_statute_source: sources.length === 1 ? sources[0] : sources, verified_statute_sources: sources };
}

/** 供 runtime 使用：驗證整包或單筆。 */
export function verifyStatuteSnapshot(snapshot) {
  if (snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) && !["statutes", "records", "items"].some((k) => Array.isArray(snapshot[k])) && ("text" in snapshot || "content_sha256" in snapshot)) {
    return verifyStatuteSnapshotRecord(snapshot);
  }
  return verifyStatuteSnapshotBundle(snapshot);
}
