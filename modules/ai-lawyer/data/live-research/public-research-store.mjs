/**
 * AIVAULT AI LAWYER — Bot 02（Wave 5）
 * 第二層（Layer-2）公開新聞／輿情／公告「安全中繼資料」儲存
 *
 * - 預設離線：本模組不發出任何網路請求。只接受已取得的中繼資料，或呼叫端注入的 fetcher（預設不注入、不呼叫）。
 * - 只存中繼資料：full_text_allowed 固定為 false；帶有全文欄位的輸入會被拒絕（PUBLIC_FULL_TEXT_NOT_ALLOWED）。
 * - 標準 20 欄位包裝，layer = LIVE_RESEARCH；保留 source_url、published_at、retrieved_at、content_sha256、license_status。
 * - 驗證上限：第二層資料永遠不能自動標為 CONFIRMED；嘗試以 CONFIRMED 入庫會被拒絕（LAYER2_CONFIRMED_NOT_ALLOWED）。
 * - 對外查詢機密防護：assertSafePublicQuery 偵測身分證、電話、Email、法院案號、當事人姓名，
 *   拒絕時只回報類別，不回傳、不記錄原始敏感字串。
 */
import { createHash } from "node:crypto";
import { STANDARD_COLUMNS, LICENSE_STATUSES, validateStandardRecord } from "../core/versioning-core.mjs";
import { deterministicUuid } from "../ingest/standardize-moj.mjs";

export const LAYER2 = "LIVE_RESEARCH";
export const LAYER2_ALLOWED_VERIFICATION = Object.freeze(["NOT VERIFIED", "REQUIRES REVIEW", "PENDING", "REJECTED"]);
export const LAYER2_DOCUMENT_TYPES = Object.freeze(["news", "sentiment", "announcement", "public_comment"]);
const FULL_TEXT_KEYS = Object.freeze(["full_text", "content_text", "body", "article_body", "fulltext", "html", "raw_html", "content"]);

export class PublicResearchError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.name = "PublicResearchError";
    this.code = code;
    Object.assign(this, details);
  }
}

const sha256 = (s) => createHash("sha256").update(String(s ?? ""), "utf8").digest("hex");

// ---------------------------------------------------------------------------
// 對外查詢機密防護
// ---------------------------------------------------------------------------
const DETECTORS = Object.freeze([
  { category: "TW_NATIONAL_ID", re: /\b[A-Z][1289]\d{8}\b/gi },
  { category: "PHONE", re: /(?:\+886[-\s]?\d(?:[-\s]?\d){7,9}|\b09\d{2}-?\d{3}-?\d{3}\b|\b0\d{1,2}-\d{7,8}\b)/g },
  { category: "EMAIL", re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi },
  { category: "TW_COURT_CASE_NO", re: /\d{2,3}\s*年度.{1,12}?字\s*第\s*\d+\s*號/g },
  { category: "PARTY_NAME_PATTERN", re: /(?:原告|被告|告訴人|聲請人|相對人|上訴人|被上訴人|被害人)\s*[:：]?\s*[\u4e00-\u9fff][○〇ＯO]{1,3}(?![\u4e00-\u9fff])|(?:原告|被告|告訴人)\s*[:：]\s*[\u4e00-\u9fff]{2,4}/g },
]);

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 檢查對外公開搜尋字串。安全時回傳 { ok: true }；
 * 不安全時：預設丟出 PublicResearchError（code = CONFIDENTIAL_IN_PUBLIC_SEARCH），
 * options.throwOnDetect === false 時改回傳 { ok: false, error }。
 * 錯誤物件只含 categories（類別）與 match_counts，不含原始敏感字串。
 */
export function assertSafePublicQuery(query, options = {}) {
  const text = typeof query === "string" ? query : query == null ? "" : String(query);
  const categories = [];
  const match_counts = {};
  const add = (c, n) => {
    if (n > 0) {
      if (!categories.includes(c)) categories.push(c);
      match_counts[c] = (match_counts[c] ?? 0) + n;
    }
  };
  for (const d of DETECTORS) add(d.category, (text.match(d.re) ?? []).length);
  const names = [...(Array.isArray(options.confidentialNames) ? options.confidentialNames : []), ...(Array.isArray(options.partyNames) ? options.partyNames : [])]
    .map((n) => String(n ?? "").trim())
    .filter((n) => n.length >= 2);
  for (const n of names) add("PARTY_NAME", (text.match(new RegExp(escapeRegExp(n), "g")) ?? []).length);

  if (!categories.length) return { ok: true, categories: [], match_counts: {} };
  const error = { code: "CONFIDENTIAL_IN_PUBLIC_SEARCH", categories, match_counts };
  if (options.throwOnDetect === false) return { ok: false, error };
  throw new PublicResearchError("CONFIDENTIAL_IN_PUBLIC_SEARCH", { categories, match_counts });
}

// ---------------------------------------------------------------------------
// 第二層標準紀錄
// ---------------------------------------------------------------------------
function isIsoDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
}

/**
 * 將一筆公開新聞／輿情／公告中繼資料包裝成標準 20 欄位紀錄（只在記憶體，不寫資料庫）。
 */
export function packageLayer2Record(meta = {}) {
  if (!meta || typeof meta !== "object") throw new PublicResearchError("METADATA_REQUIRED");
  const fullTextKeys = FULL_TEXT_KEYS.filter((k) => meta[k] !== undefined && meta[k] !== null && meta[k] !== "");
  if (fullTextKeys.length || meta.full_text_allowed === true) {
    throw new PublicResearchError("PUBLIC_FULL_TEXT_NOT_ALLOWED", { fields: fullTextKeys });
  }
  if (typeof meta.source_url !== "string" || !/^https:\/\//.test(meta.source_url)) throw new PublicResearchError("SOURCE_URL_HTTPS_REQUIRED");
  if (typeof meta.title !== "string" || !meta.title.trim()) throw new PublicResearchError("TITLE_REQUIRED");
  if (typeof meta.retrieved_at !== "string" || Number.isNaN(Date.parse(meta.retrieved_at))) throw new PublicResearchError("RETRIEVED_AT_REQUIRED");
  if (meta.published_at != null && !isIsoDate(meta.published_at)) throw new PublicResearchError("INVALID_PUBLISHED_AT");

  const requested = meta.verification_status ?? "NOT VERIFIED";
  if (requested === "CONFIRMED") throw new PublicResearchError("LAYER2_CONFIRMED_NOT_ALLOWED", { allowed: [...LAYER2_ALLOWED_VERIFICATION] });
  if (!LAYER2_ALLOWED_VERIFICATION.includes(requested)) throw new PublicResearchError("INVALID_VERIFICATION_STATUS");
  // 授權未知時標為 LICENSE_REVIEW_REQUIRED（需審查），不使用 UNKNOWN 佔位值
  const license_status = meta.license_status ?? "LICENSE_REVIEW_REQUIRED";
  if (!LICENSE_STATUSES.includes(license_status)) throw new PublicResearchError("INVALID_LICENSE_STATUS");
  const document_type = meta.document_type ?? "news";
  if (!LAYER2_DOCUMENT_TYPES.includes(document_type)) throw new PublicResearchError("INVALID_DOCUMENT_TYPE", { allowed: [...LAYER2_DOCUMENT_TYPES] });

  const summary = typeof meta.summary === "string" ? meta.summary.trim() : null;
  const hashBasis = [meta.source_url, meta.title.trim(), meta.published_at ?? "", summary ?? ""].join("\n");
  const content_sha256 = sha256(hashBasis);
  if (meta.content_sha256 !== undefined && meta.content_sha256 !== content_sha256) throw new PublicResearchError("CONTENT_SHA256_MISMATCH");

  const rec = {
    source_id: meta.source_id ?? "LIVE_PUBLIC:" + new URL(meta.source_url).hostname,
    jurisdiction: meta.jurisdiction ?? "TW",
    document_type,
    title: meta.title.trim(),
    citation: meta.citation ?? null,
    source_url: meta.source_url,
    published_at: meta.published_at ?? null,
    retrieved_at: meta.retrieved_at,
    effective_from: null,
    effective_to: null,
    version_label: meta.version_label ?? "live-snapshot@" + meta.retrieved_at,
    license_status,
    verification_status: requested,
    content_sha256,
    ingestion_status: "PENDING",
    verified_at: null,
    verified_by: null,
    created_at: meta.retrieved_at,
    updated_at: meta.retrieved_at,
  };
  rec.record_id = meta.record_id ?? deterministicUuid(["LIVE_PUBLIC", meta.source_url, content_sha256, rec.version_label].join("|"));
  const v = validateStandardRecord({ ...rec, layer: LAYER2 });
  if (v && v.ok === false && Array.isArray(v.errors) && v.errors.length) throw new PublicResearchError("STANDARD_RECORD_INVALID", { errors: v.errors });
  const standard = {};
  for (const c of STANDARD_COLUMNS) standard[c] = (v && v.record ? v.record[c] : undefined) ?? rec[c] ?? null;
  return {
    ...standard,
    layer: LAYER2,
    full_text_allowed: false,
    metadata_only: true,
    summary,
    publisher: meta.publisher ?? null,
    hash_basis: "sha256(source_url + title + published_at + summary)",
  };
}

/**
 * 建立第二層儲存（記憶體）。
 * options.fetcher：可選的注入函式 (safeQuery) => metadata[]；預設 null，完全離線。
 * options.allowNetwork：只有明確為 true 且有注入 fetcher 時才會呼叫 fetcher。
 */
export function createPublicResearchStore(options = {}) {
  const records = [];
  const fetcher = typeof options.fetcher === "function" ? options.fetcher : null;
  const allowNetwork = options.allowNetwork === true && fetcher !== null;
  const stats = { fetcher_calls: 0 };

  function ingestMetadata(list, extra = {}) {
    const out = [];
    for (const m of Array.isArray(list) ? list : [list]) {
      const rec = packageLayer2Record({ ...m, ...extra });
      const dup = records.find((r) => r.source_url === rec.source_url && r.content_sha256 === rec.content_sha256);
      if (dup) { out.push({ ingestion_status: "SKIPPED_DUPLICATE", record: dup }); continue; }
      records.push(rec);
      out.push({ ingestion_status: "INGESTED", record: rec });
    }
    return out;
  }

  return {
    kind: "layer2_public_research",
    offline_by_default: true,
    get network_enabled() { return allowNetwork; },
    stats,
    ingestMetadata,
    /** 對外搜尋：先做機密防護，再決定是否呼叫注入的 fetcher。預設離線，回傳 OFFLINE_NO_FETCH。 */
    async search(query, searchOptions = {}) {
      assertSafePublicQuery(query, searchOptions);
      if (!allowNetwork) return { status: "OFFLINE_NO_FETCH", network_calls: 0, results: [] };
      stats.fetcher_calls += 1;
      const fetched = await fetcher(query, searchOptions);
      const ingested = ingestMetadata(fetched ?? []);
      return { status: "FETCHED_VIA_INJECTED_FETCHER", network_calls: 1, results: ingested };
    },
    list({ document_type = null } = {}) {
      return records.filter((r) => !document_type || r.document_type === document_type).map((r) => ({ ...r }));
    },
    /** 第二層資料不得升級為 CONFIRMED */
    setVerificationStatus(record_id_or_url, status) {
      if (status === "CONFIRMED") throw new PublicResearchError("LAYER2_CONFIRMED_NOT_ALLOWED", { allowed: [...LAYER2_ALLOWED_VERIFICATION] });
      if (!LAYER2_ALLOWED_VERIFICATION.includes(status)) throw new PublicResearchError("INVALID_VERIFICATION_STATUS");
      const r = records.find((x) => x.record_id === record_id_or_url || x.source_url === record_id_or_url);
      if (!r) throw new PublicResearchError("NOT_FOUND");
      r.verification_status = status;
      return { ...r };
    },
  };
}

// ---------------------------------------------------------------------------
// Wave 6：本機 PostgreSQL（Unix socket）轉接器
// ---------------------------------------------------------------------------
import { spawnSync } from "node:child_process";

/**
 * 只允許本機 Unix socket：PGHOST 必須以 / 開頭；任何 TCP 主機、Supabase 主機、DATABASE_URL 遠端連線一律拒絕。
 */
export function assertLocalPgTarget(env = process.env) {
  const host = env.PGHOST ?? "";
  const url = env.DATABASE_URL ?? env.PG_URL ?? "";
  const bad = /(supabase\.(co|com)|pooler\.supabase|amazonaws|neon\.tech)/i;
  if (url) {
    let u;
    try { u = new URL(url); } catch { throw new PublicResearchError("REFUSED_NON_LOCAL_DB", { reason: "DATABASE_URL 無法解析" }); }
    if (bad.test(u.hostname) || !["localhost", "127.0.0.1", "::1", ""].includes(u.hostname)) {
      throw new PublicResearchError("REFUSED_NON_LOCAL_DB", { reason: "只允許本機資料庫" });
    }
  }
  if (!host.startsWith("/")) throw new PublicResearchError("REFUSED_NON_LOCAL_DB", { reason: "PGHOST 必須是本機 Unix socket 目錄" });
  if (env.PGHOSTADDR) throw new PublicResearchError("REFUSED_NON_LOCAL_DB", { reason: "不允許 PGHOSTADDR" });
  return { host, port: env.PGPORT ?? "5432", database: env.PGDATABASE ?? "postgres", user: env.PGUSER ?? "postgres" };
}

const pgLit = (v) => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return "array[" + v.map(pgLit).join(",") + "]::text[]";
  if (typeof v === "object") return "'" + JSON.stringify(v).replace(/'/g, "''") + "'::jsonb";
  return "'" + String(v).replace(/'/g, "''") + "'";
};
const likeEscape = (s) => String(s).replace(/[\\%_]/g, (c) => "\\" + c);

/**
 * 第二層本機 PG 轉接器。使用既有 001 資料表：
 * - ai_lawyer_news_items：新聞／公告中繼資料（full_text 永遠為 null、full_text_allowed 永遠為 false）
 * - ai_lawyer_sentiment_snapshots：輿情統計快照
 * - ai_lawyer_legal_records：layer = LIVE_RESEARCH 的標準 20 欄位紀錄（驗證狀態不得為 CONFIRMED）
 */
export function createLocalPgPublicResearchStore(env = process.env, options = {}) {
  const target = assertLocalPgTarget(env);
  function run(sql) {
    const res = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", target.database], {
      input: sql, encoding: "utf8", env: { ...process.env, ...env, PGHOST: target.host, PGHOSTADDR: undefined },
    });
    if (res.status !== 0) {
      const msg = (res.stderr || "").trim();
      if (/fulltext_chk|full_text_allowed/.test(msg)) throw new PublicResearchError("PUBLIC_FULL_TEXT_NOT_ALLOWED");
      if (/verification/.test(msg) && /CONFIRMED/.test(msg)) throw new PublicResearchError("LAYER2_CONFIRMED_NOT_ALLOWED");
      throw new PublicResearchError("DB_ERROR", { reason: msg.split("\n")[0] });
    }
    const lines = res.stdout.split("\n").filter((l) => l.trim() !== "");
    const last = lines[lines.length - 1];
    try { return last ? JSON.parse(last) : null; } catch { return last; }
  }
  const jsonRows = (q) => "select replace(coalesce(json_agg(t), '[]'::json)::text, chr(10), ' ') from (" + q + ") t;";
  const jsonOne = (q) => "with t as (" + q + ") select replace(row_to_json(t)::text, chr(10), ' ') from t;";
  const lim = (n) => Math.max(1, Math.min(Number(n) || 10, 50));

  function guardMeta(meta) {
    const fullTextKeys = FULL_TEXT_KEYS.filter((k) => meta[k] !== undefined && meta[k] !== null && meta[k] !== "");
    if (fullTextKeys.length || meta.full_text_allowed === true) throw new PublicResearchError("PUBLIC_FULL_TEXT_NOT_ALLOWED", { fields: fullTextKeys });
    if (meta.verification_status === "CONFIRMED") throw new PublicResearchError("LAYER2_CONFIRMED_NOT_ALLOWED", { allowed: [...LAYER2_ALLOWED_VERIFICATION] });
  }

  const api = {
    kind: "layer2_local_pg",
    target: { host: target.host, database: target.database },

    /** 寫入新聞／公告中繼資料到 ai_lawyer_news_items，並同步寫入 ai_lawyer_legal_records（LIVE_RESEARCH） */
    async ingestNewsMetadata(meta = {}) {
      guardMeta(meta);
      const rec = packageLayer2Record(meta);
      const sourceKey = meta.data_source_key ?? options.data_source_key ?? null;
      if (!sourceKey) throw new PublicResearchError("DATA_SOURCE_KEY_REQUIRED");
      const publishedTs = rec.published_at ? rec.published_at + "T00:00:00+08:00" : null;
      const newsSql = "insert into public.ai_lawyer_news_items (data_source_id, jurisdiction_code, source_name, source_url, title, summary, full_text, full_text_allowed, published_at, fetched_at, license_name, content_sha256, metadata) " +
        "select ds.id, " + pgLit(rec.jurisdiction) + ", " + pgLit(meta.publisher ?? meta.source_name ?? new URL(rec.source_url).hostname) + ", " + pgLit(rec.source_url) + ", " + pgLit(rec.title) + ", " + pgLit(rec.summary) + ", null, false, " +
        pgLit(publishedTs) + "::timestamptz, " + pgLit(rec.retrieved_at) + "::timestamptz, " + pgLit(meta.license_name ?? null) + ", " + pgLit(rec.content_sha256) + ", " +
        pgLit({ verification_status: rec.verification_status, license_status: rec.license_status, document_type: rec.document_type, metadata_only: true }) +
        " from public.ai_lawyer_data_sources ds where ds.source_key = " + pgLit(sourceKey) +
        " on conflict (source_url) do nothing returning id";
      const news = run("begin;\n" + jsonOne(newsSql) + "\ncommit;");
      let ledger = "SKIPPED_DUPLICATE";
      if (options.write_ledger !== false) {
        const exists = run("select count(*) from public.ai_lawyer_legal_records where source_id = " + pgLit(rec.source_id) + " and source_url = " + pgLit(rec.source_url) + " and content_sha256 = " + pgLit(rec.content_sha256) + " and layer = 'LIVE_RESEARCH';");
        if (Number(exists) === 0) {
          run("begin;\n" + jsonOne("insert into public.ai_lawyer_legal_records (record_id, source_id, jurisdiction, document_type, title, citation, source_url, published_at, retrieved_at, version_label, license_status, verification_status, content_sha256, ingestion_status, layer, content_text, metadata) values (" +
            [pgLit(rec.record_id), pgLit(rec.source_id), pgLit(rec.jurisdiction), pgLit(rec.document_type), pgLit(rec.title), pgLit(rec.citation), pgLit(rec.source_url), pgLit(rec.published_at), pgLit(rec.retrieved_at), pgLit(rec.version_label), pgLit(rec.license_status), pgLit(rec.verification_status), pgLit(rec.content_sha256)].join(", ") +
            ", 'INGESTED', 'LIVE_RESEARCH', null, " + pgLit({ full_text_allowed: false, metadata_only: true, summary: rec.summary }) + ") returning record_id") + "\ncommit;");
          ledger = "INGESTED";
        }
      }
      return { news_ingestion_status: news && typeof news === "object" ? "INGESTED" : "SKIPPED_DUPLICATE", ledger_ingestion_status: ledger, record: rec };
    },

    async searchNews(query, { limit = 10, ...guard } = {}) {
      assertSafePublicQuery(query, guard);
      const q = String(query ?? "").trim();
      const where = q ? " where title ilike " + pgLit("%" + likeEscape(q) + "%") + " or coalesce(summary,'') ilike " + pgLit("%" + likeEscape(q) + "%") : "";
      const rows = run(jsonRows("select id, source_name, source_url, title, summary, published_at, fetched_at, content_sha256, full_text_allowed, metadata from public.ai_lawyer_news_items" + where + " order by published_at desc nulls last limit " + lim(limit))) ?? [];
      return (Array.isArray(rows) ? rows : []).map((n) => ({ ...n, full_text_allowed: false, verification_status: LAYER2_ALLOWED_VERIFICATION.includes(n.metadata?.verification_status) ? n.metadata.verification_status : "NOT VERIFIED" }));
    },

    async searchSentiment(query, { limit = 10, ...guard } = {}) {
      assertSafePublicQuery(query, guard);
      const q = String(query ?? "").trim();
      const where = q ? " where topic_key ilike " + pgLit("%" + likeEscape(q) + "%") : "";
      const rows = run(jsonRows("select id, topic_key, window_start, window_end, item_count, positive_count, neutral_count, negative_count, method, method_version, created_at from public.ai_lawyer_sentiment_snapshots" + where + " order by window_end desc limit " + lim(limit))) ?? [];
      return (Array.isArray(rows) ? rows : []).map((s) => ({ ...s, verification_status: "NOT VERIFIED" }));
    },

    async listLayer2LedgerRecords({ limit = 50 } = {}) {
      return run(jsonRows("select record_id, source_id, source_url, title, published_at, retrieved_at, verification_status, content_sha256, license_status, layer from public.ai_lawyer_legal_records where layer = 'LIVE_RESEARCH' order by created_at limit " + lim(limit))) ?? [];
    },
  };
  return api;
}
