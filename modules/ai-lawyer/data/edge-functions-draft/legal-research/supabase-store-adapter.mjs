/**
 * AIVAULT AI LAWYER — Bot 02（Wave 7）
 * legal-research 的標準 Supabase JS 用戶端轉接器「草稿」——僅供分支測試，從未部署。
 *
 * - 包裝：法規搜尋、裁判搜尋、第二層公開中繼資料、第三層案件記憶。
 * - 安全不變條件：
 *   1. 案件記憶操作只能使用帶有呼叫者 JWT 的 authedClient，由 Postgres RLS 強制隔離；
 *      傳入 service_role 金鑰或 service-role 繞過旗標 → SERVICE_ROLE_BYPASS_FORBIDDEN。
 *   2. 資料表不存在（42P01、PGRST205、relation ... does not exist）→ HTTP 503 SCHEMA_NOT_READY。
 *   3. 不內含任何金鑰、URL 或 JWT；用戶端一律由呼叫端注入。
 * - 不匯入 node: 模組，可在 Deno Edge Runtime 中檢查。
 */

import { searchStatutes, verifyStatuteCitation } from "../../query/statute-search.mjs";
import { searchJudgments } from "../../query/judgment-search.mjs";
import { assertSafePublicQuery, LAYER2_ALLOWED_VERIFICATION } from "../../live-research/public-research-store.mjs";

export class SupabaseStoreAdapterError extends Error {
  constructor(code, http_status = 500, details = {}) {
    super(code);
    this.code = code;
    this.http_status = http_status;
    this.details = details;
  }
}

const SERVICE_ROLE_FLAGS = ["serviceRoleKey", "service_role_key", "serviceRole", "useServiceRole", "bypassRls", "bypass_rls", "serviceRoleBypass"];

function jwtRole(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = typeof atob === "function" ? atob(b64) : null;
    return json ? JSON.parse(json).role ?? null : null;
  } catch { return null; }
}

function clientLooksServiceRole(client) {
  if (!client || typeof client !== "object") return false;
  if (client.role === "service_role" || client.__role === "service_role") return true;
  const key = client.supabaseKey ?? client.rest?.headers?.apikey ?? client.headers?.apikey ?? null;
  if (typeof key === "string" && (key.startsWith("sb_secret_") || jwtRole(key) === "service_role")) return true;
  const auth = client.rest?.headers?.Authorization ?? client.headers?.Authorization ?? "";
  return typeof auth === "string" && jwtRole(auth.replace(/^Bearer\s+/i, "")) === "service_role";
}

/**
 * Wave 14：判斷是否為上游連線失敗（fetch / DNS / 連線被拒 / 逾時 / 網路權限不足）。
 * 只看錯誤名稱、代碼與訊息特徵；不回傳任何原始訊息。
 */
const UPSTREAM_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT"]);
const UPSTREAM_NAMES = new Set(["AuthRetryableFetchError", "FetchError"]);
const UPSTREAM_MSG = /(error sending request|fetch failed|failed to fetch|network\s*error|networkerror|requires net access|connection refused|connection reset|dns error|name resolution|getaddrinfo|tcp connect|client error \(connect\)|os error \d+|operation timed out|timed? ?out|fetcherror|request to .* failed)/i;
export function isUpstreamUnavailableError(error) {
  if (!error) return false;
  const seen = new Set();
  let e = error;
  for (let depth = 0; e && depth < 4 && !seen.has(e); depth++) {
    seen.add(e);
    const code = String(e.code ?? "");
    const name = String(e.name ?? "");
    const msg = typeof e === "string" ? e : String(e.message ?? "");
    if (UPSTREAM_CODES.has(code) || UPSTREAM_NAMES.has(name) || UPSTREAM_MSG.test(msg)) return true;
    e = typeof e === "object" ? e.cause : null;
  }
  return false;
}

/** 將 Supabase / PostgREST 錯誤轉成統一結果；資料表不存在 → 503 SCHEMA_NOT_READY；上游連線失敗 → 503 UPSTREAM_UNAVAILABLE */
export function mapSupabaseError(error) {
  if (!error) return null;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "");
  if (isUpstreamUnavailableError(error)) return { status: 503, code: "UPSTREAM_UNAVAILABLE" };
  if (code === "42P01" || code === "PGRST205" || /relation .* does not exist/i.test(msg) || /could not find the table/i.test(msg)) {
    return { status: 503, code: "SCHEMA_NOT_READY", db_code: code || null };
  }
  if (code === "42501" || /row-level security/i.test(msg)) return { status: 403, code: "FORBIDDEN", db_code: code || null };
  return { status: 500, code: "DB_ERROR", db_code: code || null };
}

const ok = (data) => ({ ok: true, status: 200, ...data });
const fail = (m) => ({ ok: false, status: m.status, error: { code: m.code, ...(m.db_code ? { db_code: m.db_code } : {}), ...(m.details ?? {}) } });

async function run(builder) {
  try {
    const res = await builder;
    if (res?.error) return { error: mapSupabaseError(res.error) };
    return { data: res?.data ?? [] };
  } catch (e) {
    return { error: mapSupabaseError({ code: e?.code, message: e?.message }) };
  }
}

/**
 * @param {object} options
 *  - publicClient：anon 或使用者用戶端，用於第一、二層公開資料
 *  - authedClient：帶呼叫者 JWT 的用戶端，用於第三層案件記憶
 *  - userId：已驗證的呼叫者 id（由 Edge Function 驗證 JWT 後傳入）
 */
export function createSupabaseStoreAdapter(options = {}) {
  for (const f of SERVICE_ROLE_FLAGS) {
    if (options[f] !== undefined && options[f] !== false && options[f] !== null) throw new SupabaseStoreAdapterError("SERVICE_ROLE_BYPASS_FORBIDDEN", 403);
  }
  if (options.role === "service_role") throw new SupabaseStoreAdapterError("SERVICE_ROLE_BYPASS_FORBIDDEN", 403);
  const { publicClient = null, authedClient = null } = options;
  let userId = options.userId ?? null;
  let userLookupUpstreamDown = false;
  // Wave 8：userId 未提供時，可由呼叫端注入的 getUserId()（例如以呼叫者 JWT 呼叫 auth.getUser）延遲取得
  const resolveUser = async () => {
    if (!userId && typeof options.getUserId === "function") {
      try {
        const got = await options.getUserId();
        if (got && typeof got === "object" && got.upstream_unavailable) { userLookupUpstreamDown = true; return null; }
        userId = got ?? null;
      } catch (e) { if (isUpstreamUnavailableError(e)) userLookupUpstreamDown = true; userId = null; }
    }
    return userId;
  };
  if (clientLooksServiceRole(authedClient) || clientLooksServiceRole(publicClient)) throw new SupabaseStoreAdapterError("SERVICE_ROLE_BYPASS_FORBIDDEN", 403);

  const limitOf = (n) => Math.min(Math.max(Number(n) || 50, 1), 200);

  async function readPublic(table, build) {
    if (!publicClient) return { error: { status: 503, code: "PUBLIC_CLIENT_NOT_CONFIGURED" } };
    return run(build(publicClient.from(table)));
  }

  async function caseScope() {
    await resolveUser();
    if (userLookupUpstreamDown) return { status: 503, code: "UPSTREAM_UNAVAILABLE" };
    if (!authedClient) return { status: 401, code: "AUTH_REQUIRED" };
    if (!userId) return { status: 401, code: "AUTH_REQUIRED" };
    return null;
  }

  async function ownedCase(case_id) {
    const bad = await caseScope();
    if (bad) return { error: bad };
    if (!case_id) return { error: { status: 400, code: "CASE_ID_REQUIRED" } };
    const r = await run(authedClient.from("ai_lawyer_cases").select("id,user_id").eq("id", case_id).eq("user_id", userId));
    if (r.error) return r;
    if (!Array.isArray(r.data) || !r.data.some((c) => c.id === case_id && c.user_id === userId)) return { error: { status: 403, code: "CASE_NOT_FOUND_OR_FORBIDDEN" } };
    return { ok: true };
  }

  return {
    kind: "supabase_store_adapter_draft",
    deployed: false,

    /** 第一層：法規搜尋（讀 ai_lawyer_statutes / versions / articles，法域隔離） */
    async searchStatutes(query, opts = {}) {
      const [s, v, a] = await Promise.all([
        readPublic("ai_lawyer_statutes", (q) => q.select("*").limit(5000)),
        readPublic("ai_lawyer_statute_versions", (q) => q.select("*").limit(5000)),
        readPublic("ai_lawyer_statute_articles", (q) => q.select("*").limit(20000)),
      ]);
      for (const x of [s, v, a]) if (x.error) return fail(x.error);
      const out = searchStatutes(query, { statutes: s.data, versions: v.data, articles: a.data }, { ...opts });
      return ok({ data: out });
    },

    /** 第一層：引用驗證（讀 ai_lawyer_legal_records 中 document_type = statute 的紀錄） */
    async verifyCitation(query, opts = {}) {
      const r = await readPublic("ai_lawyer_legal_records", (q) => q.select("*").eq("document_type", "statute").limit(5000));
      if (r.error) return fail(r.error);
      return ok({ data: verifyStatuteCitation(query, r.data, opts) });
    },

    /** 第一層：裁判搜尋（只搜已入庫裁判；司法院來源 BLOCKED） */
    async searchJudgments(filters = {}) {
      const r = await readPublic("ai_lawyer_legal_records", (q) => q.select("*").eq("document_type", "judgment").limit(5000));
      if (r.error) return fail(r.error);
      return ok({ data: searchJudgments(r.data, filters) });
    },

    /** 第二層：公開新聞／輿情中繼資料。先機密防護；輸出強制 full_text_allowed=false 且不得為 CONFIRMED */
    async searchLayer2(query, opts = {}) {
      const safe = assertSafePublicQuery(query, { partyNames: opts.partyNames ?? [], confidentialNames: opts.confidentialNames ?? [], throwOnDetect: false });
      if (!safe.ok) return { ok: false, status: 400, error: safe.error };
      const r = await readPublic("ai_lawyer_news_items", (q) => q.select("id,data_source_id,source_url,title,summary,published_at,retrieved_at,full_text_allowed,verification_status").limit(limitOf(opts.limit)));
      if (r.error) return fail(r.error);
      const kw = String(query ?? "").trim().toLowerCase();
      const items = (r.data ?? [])
        .filter((n) => !kw || [n.title, n.summary].some((t) => String(t ?? "").toLowerCase().includes(kw)))
        .map((n) => {
          const { full_text, ...rest } = n;
          return { ...rest, full_text_allowed: false, verification_status: LAYER2_ALLOWED_VERIFICATION.includes(n.verification_status) ? n.verification_status : "NOT VERIFIED", layer: "LIVE_RESEARCH" };
        });
      return ok({ data: { query, items, total: items.length, verification_status: "NOT VERIFIED", note: "第二層公開資訊僅供參考，不作為法律依據" } });
    },

    /** 第三層：限定 (user_id, case_id) 的案件記憶搜尋，使用帶呼叫者 JWT 的 authedClient（RLS 生效） */
    async searchCaseMemory(case_id, query = "", opts = {}) {
      const own = await ownedCase(case_id);
      if (own.error) return fail(own.error);
      const tables = [
        ["fact", "ai_lawyer_case_facts"],
        ["evidence", "ai_lawyer_case_evidence"],
        ["debate_round", "ai_lawyer_case_debate_rounds"],
        ["citation_audit", "ai_lawyer_case_citation_audits"],
        ["reasoning_audit_snapshot", "ai_lawyer_reasoning_audit_snapshots"],
      ];
      const terms = String(typeof query === "object" ? (query?.query ?? "") : query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
      const results = [];
      for (const [kind, table] of tables) {
        const r = await run(authedClient.from(table).select("*").eq("case_id", case_id).eq("user_id", userId));
        if (r.error) {
          // 004 尚未套用時，稽核快照表不存在：其他種類仍可搜尋，但標示快照不可用
          if (kind === "reasoning_audit_snapshot" && r.error.code === "SCHEMA_NOT_READY" && opts.allow_missing_snapshots) continue;
          return fail(r.error);
        }
        for (const row of r.data ?? []) {
          if (row.case_id !== case_id || row.user_id !== userId) continue;
          const text = JSON.stringify(row).toLowerCase();
          if (!terms.every((t) => text.includes(t))) continue;
          const item = { kind, id: row.id, case_id, user_id: userId, row };
          if (kind === "evidence") item.evidence_tier = row.evidence_tier;
          if (kind === "evidence") item.unconfirmed_ocr = row.evidence_tier === "OCR_RESULT";
          results.push(item);
        }
      }
      return ok({ data: { case_id, user_id: userId, total: results.length, results, scope: "(user_id, case_id)" } });
    },

    /** 第三層：未指定 case_id 時，只探測第三層資料表是否存在（帶呼叫者 JWT，RLS 生效） */
    async probeCaseMemorySchema() {
      const bad = await caseScope();
      if (bad) return fail(bad);
      for (const table of ["ai_lawyer_cases", "ai_lawyer_case_facts", "ai_lawyer_case_evidence", "ai_lawyer_case_debate_rounds", "ai_lawyer_case_citation_audits", "ai_lawyer_reasoning_audit_snapshots"]) {
        const r = await run(authedClient.from(table).select("id").eq("user_id", userId).limit(1));
        if (r.error) return fail(r.error);
      }
      return ok({ data: { schema_ready: true } });
    },

    /** 第三層：列出本人某案件的證據（保留三層 evidence_tier） */
    async listEvidence(case_id) {
      const own = await ownedCase(case_id);
      if (own.error) return fail(own.error);
      const r = await run(authedClient.from("ai_lawyer_case_evidence").select("*").eq("case_id", case_id).eq("user_id", userId));
      if (r.error) return fail(r.error);
      return ok({ data: (r.data ?? []).filter((e) => e.case_id === case_id && e.user_id === userId) });
    },
  };
}
