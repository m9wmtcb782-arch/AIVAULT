/**
 * Wave 18：browser-statute-snapshot-verifier.mjs
 * 由 rules/statute-snapshot-verifier.mjs 逐行複製，只把 node:crypto 換成純 JS 的 pure-sha256.mjs。
 * 驗證語意與 Wave 16／17 完全相同（費用與期間快照皆適用）。
 */
/**
 * Wave 16：法條文字 SHA-256 快照驗證。
 * 使用 node:crypto（Node 與 Deno 皆原生支援），同步且確定。
 * 只有雜湊相符且欄位完整的紀錄才算已驗證；任何不符或缺漏都不會默默通過。
 */
import { sha256Hex } from "./pure-sha256.mjs";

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
  return sha256Hex(typeof text === "string" ? text : "");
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

/**
 * Wave 17：法定期間／消滅時效條文快照核驗。
 * 對齊 Bot 02 Wave 11（b97856e8）verified-period-statutes-snapshot.json，格式與 Wave 10 費用快照相同。
 */
export const BOT02_WAVE11_AUDITED_COMMIT = "b97856e8";
/** 唯讀盤點的 Bot 02 Wave 13 commit：期間快照擴充為 12 條（新增抗告期間條文）。 */
export const BOT02_WAVE13_AUDITED_COMMIT = "7b5d6076";

const pc = (pcode, articles) => Object.freeze({ pcode, articles: Object.freeze(articles) });
export const PERIOD_STATUTE_ARTICLES = Object.freeze({
  // 期間規則（tw-statutory-periods.mjs）
  civil_general_15y: Object.freeze({ statutes: Object.freeze([pc("B0000001", ["125"])]) }),
  civil_tort_2y_10y: Object.freeze({ statutes: Object.freeze([pc("B0000001", ["197"])]) }),
  criminal_complaint_6m: Object.freeze({ statutes: Object.freeze([pc("C0010001", ["237"])]) }),
  civil_appeal_20d: Object.freeze({ statutes: Object.freeze([pc("B0010001", ["440"])]) }),
  criminal_appeal_20d: Object.freeze({ statutes: Object.freeze([pc("C0010001", ["349"])]) }),
  // 抗告期間依據為民事訴訟法第 487 條與刑事訴訟法第 406 條；Bot 02 Wave 13（7b5d6076）已將兩條納入 12 條期間快照。
  interlocutory_appeal_10d: Object.freeze({ statutes: Object.freeze([pc("B0010001", ["487"]), pc("C0010001", ["406"])]) }),
  admin_appeal_30d: Object.freeze({ statutes: Object.freeze([pc("A0030020", ["14"])]) }),
  admin_litigation_2m: Object.freeze({ statutes: Object.freeze([pc("A0030154", ["106"])]) }),
  // 12 條目標條文（亦可用條文代號查詢）
  "B0000001:125": Object.freeze({ statutes: Object.freeze([pc("B0000001", ["125"])]) }),
  "B0000001:126": Object.freeze({ statutes: Object.freeze([pc("B0000001", ["126"])]) }),
  "B0000001:127": Object.freeze({ statutes: Object.freeze([pc("B0000001", ["127"])]) }),
  "B0000001:197": Object.freeze({ statutes: Object.freeze([pc("B0000001", ["197"])]) }),
  "B0010001:440": Object.freeze({ statutes: Object.freeze([pc("B0010001", ["440"])]) }),
  "B0010001:516": Object.freeze({ statutes: Object.freeze([pc("B0010001", ["516"])]) }),
  "C0010001:237": Object.freeze({ statutes: Object.freeze([pc("C0010001", ["237"])]) }),
  "C0010001:349": Object.freeze({ statutes: Object.freeze([pc("C0010001", ["349"])]) }),
  "A0030020:14": Object.freeze({ statutes: Object.freeze([pc("A0030020", ["14"])]) }),
  "A0030154:106": Object.freeze({ statutes: Object.freeze([pc("A0030154", ["106"])]) }),
  "B0010001:487": Object.freeze({ statutes: Object.freeze([pc("B0010001", ["487"])]) }),
  "C0010001:406": Object.freeze({ statutes: Object.freeze([pc("C0010001", ["406"])]) }),
});

export const PERIOD_TARGET_STATUTE_ARTICLES = Object.freeze([
  ["B0000001", "125"], ["B0000001", "126"], ["B0000001", "127"], ["B0000001", "197"],
  ["B0010001", "440"], ["B0010001", "516"], ["C0010001", "237"], ["C0010001", "349"],
  ["A0030020", "14"], ["A0030154", "106"],
  ["B0010001", "487"], ["C0010001", "406"],
].map(([pcode, article_no]) => Object.freeze({ pcode, article_no })));

export function resolvePeriodRuleStatuteVerification(periodRuleId, snapshotOrResult) {
  const map = typeof periodRuleId === "string" ? PERIOD_STATUTE_ARTICLES[periodRuleId] : undefined;
  const fail = (reason, extra = {}) => ({ period_rule_id: periodRuleId ?? null, statute_text_pending_bot02: true, statute_snapshot_verified: false, verified_statute_source: null, verification_status: "REQUIRES REVIEW", execution_status: "RULE_ONLY", verification_failure_reason: reason, ...extra });
  if (!map) return fail("UNKNOWN_PERIOD_RULE");
  if (snapshotOrResult === undefined || snapshotOrResult === null) return fail("NO_SNAPSHOT");
  const bundle = verifyStatuteSnapshotBundle(snapshotOrResult);
  const sources = [];
  for (const st of map.statutes) {
    for (const art of st.articles) {
      const hit = bundle.lookup ? bundle.lookup[st.pcode + "|" + art] : null;
      if (!hit) {
        const rejected = (bundle.rejected_records || []).find((x) => x.normalized_article_no === art && (!x.pcode || x.pcode === st.pcode));
        const otherPcode = (bundle.lookup_by_article && bundle.lookup_by_article[art] || []).length > 0;
        // Wave 20：整包中任一條文內容被竄改時，所有期間規則一律回報 SHA256_MISMATCH。
        const reason = bundle.reason === "SHA256_MISMATCH" ? "SHA256_MISMATCH" : rejected ? rejected.reason : otherPcode ? "PCODE_MISMATCH" : bundle.reason === "SHA256_MISMATCH" || bundle.reason === "SNAPSHOT_SHA256_MISMATCH" ? bundle.reason : bundle.reason && bundle.reason !== null && !(bundle.rejected_records || []).length && !Object.keys(bundle.lookup || {}).length ? bundle.reason : "ARTICLE_NOT_IN_SNAPSHOT";
        return fail(reason, { required_statute: { pcode: st.pcode, article_no: art }, snapshot_sha256_check: bundle.snapshot_sha256_check ?? null });
      }
      sources.push({ pcode: hit.pcode, article_no: hit.normalized_article_no, content_sha256: hit.computed_sha256, source_url: hit.source_url, verified_by_sha256: true });
    }
  }
  return {
    period_rule_id: periodRuleId,
    statute_text_pending_bot02: false,
    statute_snapshot_verified: true,
    verified_statute_source: sources.length === 1 ? sources[0] : sources,
    verified_statute_sources: sources,
    snapshot_sha256_check: bundle.snapshot_sha256_check ?? null,
    verification_status: "REQUIRES REVIEW",
    execution_status: "RULE_ONLY",
    verification_failure_reason: null,
  };
}
