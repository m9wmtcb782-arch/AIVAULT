/**
 * AIVAULT AI LAWYER — Bot 02
 * legal-research 多路由分流草稿（純邏輯，Node 與 Deno 皆可執行；不直接相依 Supabase SDK）
 *
 * 草稿，從未部署。
 * - 11 條 /api/legal/* 路由依 Bot 01 權威契約 modules/ai-lawyer/contracts/unified-api.schema.json
 *   （origin/feat/ai-lawyer-step1-3-contracts、origin/feat/ai-lawyer-step1-3-integration）。
 * - 沒有 route 參數的舊請求不進入本模組，維持 legal-research v29 原本行為。
 * - 驗證狀態只用 5 種含空格字串；時點查詢採半開區間 [effective_from, effective_to)。
 */

// Wave 4：資料路由接上 Wave 3 的搜尋／引用驗證與離線裁判解析器
import { parseArticleReference, normalizeArticleReference, verifyStatuteCitation, searchStatutes } from "../../query/statute-search.mjs";
import { assertSafePublicQuery } from "../../live-research/public-research-store.mjs";
import { parseJudicialOpenData, parseUploadedTxt, JUDICIAL_SCRAPING_STATUS } from "../../parsers/judgment-parser.mjs";
import { isUpstreamUnavailableError } from "./supabase-store-adapter.mjs";

export const LEGAL_ROUTES = Object.freeze([
  "intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents",
  "research", "statutes", "judgments", "sentiment", "voice-session",
]);

export const ROUTE_META = Object.freeze({
  "intake": { methods: ["POST"], requires_auth: true, public_search: false, owner: "bot03+bot04" },
  "case-analysis": { methods: ["POST"], requires_auth: true, public_search: false, owner: "bot03" },
  "evidence": { methods: ["POST"], requires_auth: true, public_search: false, owner: "bot03+bot04" },
  "opponent-analysis": { methods: ["POST"], requires_auth: true, public_search: false, owner: "bot03" },
  "strategy": { methods: ["POST"], requires_auth: true, public_search: false, owner: "bot03" },
  "documents": { methods: ["POST"], requires_auth: true, public_search: false, owner: "bot03" },
  "research": { methods: ["GET", "POST"], requires_auth: false, public_search: true, owner: "bot02" },
  "statutes": { methods: ["GET", "POST"], requires_auth: false, public_search: true, owner: "bot02" },
  "judgments": { methods: ["GET", "POST"], requires_auth: false, public_search: true, owner: "bot02" },
  "sentiment": { methods: ["GET", "POST"], requires_auth: false, public_search: true, owner: "bot02" },
  "voice-session": { methods: ["POST"], requires_auth: true, public_search: false, owner: "bot04" },
});

/** Bot 04 暫定路由，不在 11 條內 */
export const PROVISIONAL_ROUTES = Object.freeze(["health", "cases"]);

export const VERIFICATION_STATUSES = Object.freeze(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);

export const AI_DISCLOSURE = "本回覆由 AIVAULT AI LAWYER 系統產生，AI 不是持牌律師，內容僅供參考，重要事項請諮詢合格律師並經人工覆核。";

const CONFIDENTIAL_KEYS = ["case_id", "case_facts", "facts", "evidence", "client_name", "party_name", "id_number", "phone", "address", "confidential"];

const CN = "一二三四五六七八九十百千零〇";
const CN_DIGIT = { 零: 0, "〇": 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function cnToInt(s) {
  if (/^[0-9]+$/.test(s)) return Number(s);
  let total = 0, cur = 0;
  for (const ch of s) {
    if (ch in CN_DIGIT) cur = CN_DIGIT[ch];
    else if (ch === "十") { total += (cur || 1) * 10; cur = 0; }
    else if (ch === "百") { total += (cur || 1) * 100; cur = 0; }
    else if (ch === "千") { total += (cur || 1) * 1000; cur = 0; }
    else return null;
  }
  return total + cur;
}

/** 從查詢文字擷取條號：「第184條」「第 184 條」「第一百八十四條」「第 6-1 條」「第6條之1」→ "184" / "6-1" */
export function extractArticleKey(q) {
  if (typeof q !== "string") return null;
  const num = "([0-9]+|[" + CN + "]+)";
  const re = new RegExp("第\\s*" + num + "\\s*(?:[-之]\\s*" + num + "\\s*)?條(?:\\s*之\\s*" + num + ")?");
  const m = q.match(re);
  if (!m) return null;
  const a = cnToInt(m[1].replace(/\s+/g, ""));
  if (a === null) return null;
  const sub = m[2] ?? m[3];
  if (sub) {
    const b = cnToInt(sub.replace(/\s+/g, ""));
    if (b === null) return null;
    return a + "-" + b;
  }
  return String(a);
}

export function isIsoDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === s;
}

/** 半開區間判斷：[from, to)；from 為空 → 不可判定 */
export function inHalfOpenInterval(asOf, from, to) {
  if (!isIsoDate(asOf) || !isIsoDate(from)) return false;
  if (asOf < from) return false;
  if (to === null || to === undefined) return true;
  return asOf < to;
}

/**
 * 判斷請求是否帶 route。回傳 { legacy: true } 表示走 v29 舊流程。
 * query route 優先於 body.route。
 */
export function detectRoute(url, body) {
  let q = null;
  try { q = new URL(url, "http://local").searchParams.get("route"); } catch { q = null; }
  const b = body && typeof body === "object" && typeof body.route === "string" ? body.route : null;
  const route = (q !== null && q !== "" ? q : b);
  if (route === null || route === undefined || route === "") return { legacy: true, route: null };
  return { legacy: false, route: String(route).trim().replace(/^\/?api\/legal\//, "") };
}

function envelope(route, jurisdiction, patch = {}) {
  return {
    ok: patch.ok ?? true,
    route,
    jurisdiction: jurisdiction || "TW",
    data: patch.data ?? null,
    sources: patch.sources ?? [],
    verification_status: patch.verification_status ?? "NOT VERIFIED",
    execution_status: patch.execution_status ?? "RULE_ONLY",
    uncertainties: patch.uncertainties ?? [],
    requires_human_review: patch.requires_human_review ?? true,
    ai_disclosure: AI_DISCLOSURE,
    generated_at: (patch.now ?? new Date()).toISOString(),
    ...(patch.error ? { error: patch.error } : {}),
  };
}

function sourceOf(r) {
  return {
    record_id: r.record_id ?? r.id ?? null,
    version_label: r.version_label ?? null,
    source_url: r.source_url ?? r.official_url ?? null,
    content_sha256: r.content_sha256 ?? null,
    verification_status: VERIFICATION_STATUSES.includes(r.verification_status) ? r.verification_status : "NOT VERIFIED",
  };
}

export function isSchemaMissingError(err) {
  if (!err) return false;
  const code = String(err.code ?? "");
  const msg = String(err.message ?? err ?? "");
  return ["42P01", "42883", "PGRST202", "PGRST205"].includes(code) || /does not exist|Could not find the (table|function)|schema cache/i.test(msg);
}

function clampLimit(v, def = 10, max = 50) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(Math.floor(n), max);
}

function cleanTerm(s) {
  return String(s ?? "").replace(/[%_*,()]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

/**
 * 主要分流。
 * deps.db 需提供：
 *   select(table, { filters, ilike, limit, order }) → { data, error }
 *   rpc(name, args) → { data, error }
 * deps.getUser(authHeader) → { id } | null
 * 回傳 { status, body }
 */
export async function dispatchLegalRoute({ method, url, body, authHeader = null }, deps = {}) {
  const det = detectRoute(url, body);
  if (det.legacy) return { legacy: true };
  const route = det.route;
  const b = body && typeof body === "object" ? { ...body } : {};
  if (method === "GET") {
    const sp = new URL(url, "http://local").searchParams;
    for (const [k, v] of sp.entries()) if (!(k in b)) b[k] = v;
  }
  const jurisdiction = typeof b.jurisdiction === "string" && b.jurisdiction ? b.jurisdiction : "TW";
  const now = deps.now ? deps.now() : new Date();
  const res = (status, patch) => ({ status, body: envelope(route, jurisdiction, { ...patch, now }) });

  if (!LEGAL_ROUTES.includes(route)) {
    return res(400, { ok: false, error: { code: "INVALID_ROUTE", message: "未知的 route：" + route, provisional: PROVISIONAL_ROUTES.includes(route) }, verification_status: "NOT VERIFIED" });
  }
  const meta = ROUTE_META[route];
  if (!meta.methods.includes(method)) {
    return res(405, { ok: false, error: { code: "METHOD_NOT_ALLOWED", allowed: meta.methods } });
  }
  if (b.as_of_date !== undefined && b.as_of_date !== null && b.as_of_date !== "" && !isIsoDate(b.as_of_date)) {
    return res(400, { ok: false, error: { code: "INVALID_AS_OF_DATE", message: "as_of_date 必須是 YYYY-MM-DD" } });
  }

  if (meta.requires_auth) {
    let user = null;
    try { user = deps.getUser ? await deps.getUser(authHeader) : null; }
    catch (e) {
      if (authHeader && isUpstreamUnavailableError(e)) return upstreamUnavailable(res);
      user = null;
    }
    if (authHeader && user && user.upstream_unavailable) return upstreamUnavailable(res);
    if (!user || !user.id) return res(401, { ok: false, error: { code: "UNAUTHORIZED" } });
    if (deps.reasoningHandler || deps.caseMemoryStore || deps.supabaseStore) {
      return await handleAuthenticatedCaseRoute({ route, body: b, user, deps, res });
    }
    // 沒有注入 reasoningHandler / caseMemoryStore：案件類路由屬 Bot 03 / Bot 04 範圍，回 501。
    return res(501, {
      ok: false,
      data: { route, delegated_to: meta.owner, implemented: false },
      error: { code: "ROUTE_NOT_IMPLEMENTED", message: "此路由由 " + meta.owner + " 負責，Bot 02 草稿僅提供分流與登入檢查。" },
      execution_status: "STRUCTURAL_OFFLINE",
      verification_status: "NOT VERIFIED",
    });
  }

  if (meta.public_search) {
    const leaked = CONFIDENTIAL_KEYS.filter((k) => b[k] !== undefined && b[k] !== null && b[k] !== "");
    if (leaked.length) {
      return res(400, { ok: false, error: { code: "CONFIDENTIAL_IN_PUBLIC_SEARCH", fields: leaked } });
    }
  }

  // Wave 6：research / sentiment 對外查詢前先做機密防護（身分證、電話、Email、案號、當事人姓名）
  if (route === "research" || route === "sentiment") {
    const guard = assertSafePublicQuery(String(b.query ?? b.q ?? ""), {
      partyNames: Array.isArray(b.party_names) ? b.party_names : [],
      confidentialNames: Array.isArray(b.confidential_names) ? b.confidential_names : [],
      throwOnDetect: false,
    });
    if (!guard.ok) {
      return res(400, { ok: false, error: { code: "CONFIDENTIAL_IN_PUBLIC_SEARCH", categories: guard.error.categories, match_counts: guard.error.match_counts }, verification_status: "NOT VERIFIED" });
    }
  }

    // Wave 8：注入 supabaseStore（createSupabaseStoreAdapter 草稿）時，由它驅動公開資料路由
  if (deps.supabaseStore && ["statutes", "judgments", "research", "sentiment"].includes(route)) {
    try {
      return await handlePublicRouteViaSupabaseStore({ route, b, jurisdiction, store: deps.supabaseStore, res });
    } catch (e) {
      if (isUpstreamUnavailableError(e)) return upstreamUnavailable(res);
      if (isSchemaMissingError(e)) return schemaNotReady(res);
      return res(500, { ok: false, error: { code: "INTERNAL_ERROR" } });
    }
  }

  const db = deps.db;
  if (!db && !((route === "research" || route === "sentiment") && deps.publicResearchStore)) return res(503, { ok: false, error: { code: "SCHEMA_NOT_READY", message: "資料庫連線未設定" }, execution_status: "STRUCTURAL_OFFLINE" });

  try {
    if (route === "statutes") return await handleStatutes(b, db, res);
    if (route === "judgments") return await handleJudgments(b, db, res);
    if (route === "research") return await handleResearch(b, db, res, deps);
    if (route === "sentiment") return await handleSentiment(b, db, res, deps);
  } catch (e) {
    if (isUpstreamUnavailableError(e)) return upstreamUnavailable(res);
    if (isSchemaMissingError(e)) return schemaNotReady(res);
    return res(500, { ok: false, error: { code: "INTERNAL_ERROR" } });
  }
  return res(500, { ok: false, error: { code: "INTERNAL_ERROR" } });
}

// Wave 14：上游 Supabase 連線失敗一律 503 UPSTREAM_UNAVAILABLE；訊息固定，不含 URL、主機名稱、金鑰或堆疊
function upstreamUnavailable(res) {
  return res(503, { ok: false, error: { code: "UPSTREAM_UNAVAILABLE", message: "上游資料服務暫時無法連線，請稍後再試" }, execution_status: "STRUCTURAL_OFFLINE", verification_status: "NOT VERIFIED" });
}

function schemaNotReady(res) {
  return res(503, { ok: false, error: { code: "SCHEMA_NOT_READY", message: "ai_lawyer_* 資料表尚未建立（migration 尚未套用）" }, execution_status: "STRUCTURAL_OFFLINE", verification_status: "NOT VERIFIED" });
}

function check(r) {
  if (r && r.error) {
    const e = new Error(r.error.message ?? String(r.error));
    e.code = r.error.code;
    throw e;
  }
  return (r && r.data) || [];
}

async function handleStatutes(b, db, res) {
  const query = cleanTerm(b.query ?? b.q ?? b.statute ?? "");
  const statuteName = cleanTerm(b.statute_title ?? "");
  const rawQuery = String(b.query ?? b.q ?? "");
  const ref = b.article
    ? parseArticleReference(/^第/.test(String(b.article)) ? String(b.article) : "第 " + String(b.article) + " 條")
    : parseArticleReference(rawQuery);
  const articleKey = ref ? ref.article_key : (b.article ? String(b.article).replace(/^第\s*|\s*條$/g, "").replace("之", "-") : extractArticleKey(rawQuery));
  const limit = clampLimit(b.limit);
  const asOf = b.as_of_date || null;

  // 1) 找法規
  let statutes = [];
  const nameTerm = statuteName || query.replace(/第\s*[0-9一二三四五六七八九十百千零〇]+\s*(?:[-之]\s*[0-9一二三四五六七八九十]+\s*)?條(?:\s*之\s*[0-9一二三四五六七八九十]+)?/g, "").trim();
  if (/^[A-Z][0-9]{7}$/.test(query)) {
    statutes = check(await db.select("ai_lawyer_statutes", { filters: { statute_code: query }, limit: 5 }));
  } else if (nameTerm) {
    statutes = check(await db.select("ai_lawyer_statutes", { ilike: { title: "%" + nameTerm + "%" }, limit: 10 }));
  }

  // 2) 條文
  let articles = [];
  if (statutes.length && articleKey) {
    articles = check(await db.select("ai_lawyer_statute_articles", {
      filters: { statute_id: statutes[0].id, article_key: articleKey, entry_type: "article" }, limit,
    }));
  } else if (statutes.length) {
    articles = check(await db.select("ai_lawyer_statute_articles", { filters: { statute_id: statutes[0].id, entry_type: "article" }, limit, order: "ordinal" }));
  } else if (query) {
    articles = check(await db.select("ai_lawyer_statute_articles", { ilike: { content: "%" + query + "%" }, filters: { entry_type: "article" }, limit }));
  }

  // 3) 版本（時點）
  let versions = [];
  let pit = null;
  if (statutes.length) {
    versions = check(await db.select("ai_lawyer_statute_versions", { filters: { statute_id: statutes[0].id }, limit: 50 }));
    if (asOf) {
      const dated = versions.filter((v) => v.effective_from);
      const matched = dated.filter((v) => inHalfOpenInterval(asOf, v.effective_from, v.effective_to ?? null));
      if (!dated.length) pit = { as_of_date: asOf, version_id: null, verification_status: "NOT VERIFIED", reason: "EFFECTIVE_DATE_UNKNOWN" };
      else if (matched.length === 1 && dated.length === versions.length) pit = { as_of_date: asOf, version_id: matched[0].id, version_label: matched[0].version_label, verification_status: "NOT VERIFIED", reason: "SOURCE_NOT_VERIFIED" };
      else if (matched.length > 1) pit = { as_of_date: asOf, version_id: null, verification_status: "NOT VERIFIED", reason: "AMBIGUOUS_EFFECTIVE_VERSION" };
      else pit = { as_of_date: asOf, version_id: null, verification_status: "NOT VERIFIED", reason: matched.length === 1 ? "OTHER_VERSION_EFFECTIVE_DATE_UNKNOWN" : "NO_EFFECTIVE_VERSION_FOUND" };
      if (pit.version_id) articles = articles.filter((a) => a.version_id === pit.version_id);
    }
  }

  const found = statutes.length > 0 || articles.length > 0;

  // Wave 4：引用驗證（verifyStatuteCitation）。只有 db 能提供標準紀錄時才執行。
  let citation_verification = null;
  if (b.verify_citation === true || b.verify_citation === "true") {
    if (typeof db.selectStandardRecords === "function" && statutes.length) {
      let recs;
      recs = check(await db.selectStandardRecords({ statute_codes: statutes.map((x) => x.statute_code) }));
      const v = verifyStatuteCitation(rawQuery || (statuteName + (articleKey ? "第 " + articleKey + " 條" : "")), recs, {
        as_of_date: asOf,
        jurisdiction: b.jurisdiction || "TW",
        articlesByRecordId: Object.fromEntries(recs.map((r) => [r.record_id, articles.filter((a) => !a.version_id || !r.statute_version_id || a.version_id === r.statute_version_id)])),
      });
      citation_verification = { verification_status: v.verification_status, reason: v.reason ?? null, record: v.record, article: v.article, as_of_date: v.as_of_date, interval_rule: v.interval_rule };
    } else {
      citation_verification = { verification_status: "NOT VERIFIED", reason: "STANDARD_RECORDS_UNAVAILABLE", record: null, article: null };
    }
  }

  return res(200, {
    ok: true,
    data: {
      query,
      article_key: articleKey,
      article_reference: ref ? {
        article_key: ref.article_key,
        arabic: normalizeArticleReference(ref, "arabic"),
        zh: normalizeArticleReference(ref, "zh"),
        paragraph_no: ref.paragraph_no,
        subparagraph_no: ref.subparagraph_no,
        item_no: ref.item_no,
        segment: ref.segment,
      } : null,
      citation_verification,
      statutes: statutes.map((s) => ({ id: s.id, statute_code: s.statute_code, title: s.title, status: s.status, official_url: s.official_url, latest_amended_date: s.latest_amended_date ?? null })),
      versions: versions.map((v) => ({ id: v.id, version_label: v.version_label, effective_from: v.effective_from ?? null, effective_to: v.effective_to ?? null, is_current: v.is_current ?? null, content_sha256: v.content_sha256 })),
      point_in_time: pit,
      interval_rule: "[effective_from, effective_to)",
      articles: articles.map((a) => ({ id: a.id, version_id: a.version_id, article_no: a.article_no_raw, article_key: a.article_key, chapter_path: a.chapter_path ?? null, content: a.content, content_sha256: a.content_sha256 })),
    },
    sources: statutes.map((s) => sourceOf({ ...s, verification_status: "NOT VERIFIED" })),
    verification_status: "NOT VERIFIED",
    uncertainties: found ? (asOf && pit && pit.reason ? [pit.reason] : []) : ["MISSING_LEGAL_SOURCE"],
    ...(found ? {} : { error: undefined }),
  });
}

async function handleJudgments(b, db, res) {
  const query = cleanTerm(b.query ?? b.q ?? "");
  const limit = clampLimit(b.limit);
  const filters = {};
  if (b.jid) filters.jid = String(b.jid);
  let rows;
  if (b.jid) rows = check(await db.select("ai_lawyer_judgments", { filters, limit }));
  else if (query) rows = check(await db.select("ai_lawyer_judgments", { ilike: { title: "%" + query + "%" }, limit }));
  else rows = check(await db.select("ai_lawyer_judgments", { filters: {}, limit }));
  // Wave 4：離線解析呼叫端提供的裁判內容（不上網、不擷取司法院網站）
  let offline_parse = null;
  try {
    if (b.judicial_open_data && typeof b.judicial_open_data === "object") {
      const p = parseJudicialOpenData(b.judicial_open_data, { retrieved_at: b.retrieved_at ?? null });
      offline_parse = { source_format: p.source_format, parsed: p.parsed, record: p.record, missing_fields: p.missing_fields };
    } else if (typeof b.uploaded_text === "string" && b.uploaded_text.trim()) {
      const p = parseUploadedTxt(b.uploaded_text, { file_name: b.file_name ?? null, retrieved_at: b.retrieved_at ?? null });
      offline_parse = { source_format: p.source_format, parsed: p.parsed, record: p.record, missing_fields: p.missing_fields };
    }
  } catch (e) {
    offline_parse = { error: "JUDGMENT_PARSE_FAILED", message: String(e?.message ?? e) };
  }
  return res(200, {
    data: {
      query,
      judgments: rows,
      offline_parse,
      live_scraping: JUDICIAL_SCRAPING_STATUS,
      source_note: "司法院裁判書查詢系統自動擷取為 BLOCKED（bot-defense 503）；司法院裁判書開放 API 需申請帳號。此路由只讀已入庫資料或呼叫端提供的離線內容。",
    },
    sources: rows.map(sourceOf),
    verification_status: rows.length ? "NOT VERIFIED" : "NOT VERIFIED",
    uncertainties: rows.length ? [] : ["MISSING_LEGAL_SOURCE"],
  });
}

async function layer2FromStore(store, kind, query, b) {
  if (!store) return null;
  const names = [...(Array.isArray(b.party_names) ? b.party_names : [])];
  const rows = kind === "news" ? await store.searchNews(query, { limit: clampLimit(b.limit), partyNames: names }) : await store.searchSentiment(query, { limit: clampLimit(b.limit), partyNames: names });
  return rows.map((r) => {
    const { full_text, ...rest } = r;
    return { ...rest, full_text_allowed: false, verification_status: r.verification_status === "CONFIRMED" ? "REQUIRES REVIEW" : (r.verification_status ?? "NOT VERIFIED") };
  });
}

async function handleResearch(b, db, res, deps = {}) {
  const query = cleanTerm(b.query ?? b.q ?? "");
  const limit = clampLimit(b.limit);
  const statutes = query ? check(await db.select("ai_lawyer_statutes", { ilike: { title: "%" + query + "%" }, limit })) : [];
  const articles = query ? check(await db.select("ai_lawyer_statute_articles", { ilike: { content: "%" + query + "%" }, filters: { entry_type: "article" }, limit })) : [];
  const layer2_public = await layer2FromStore(deps.publicResearchStore, "news", query, b);
  return res(200, {
    data: { query, statutes, articles, ...(layer2_public ? { layer2_public_metadata: layer2_public, layer2_note: "第二層公開新聞／公告只提供中繼資料，永不標為 CONFIRMED，不構成法律依據。" } : {}), article_key: parseArticleReference(String(b.query ?? b.q ?? ""))?.article_key ?? null, note: "只檢索已入庫的固定法律知識；即時外部檢索未在本草稿啟用。" },
    sources: statutes.map((s) => sourceOf({ ...s, verification_status: "NOT VERIFIED" })),
    verification_status: "NOT VERIFIED",
    uncertainties: statutes.length || articles.length ? [] : ["MISSING_LEGAL_SOURCE"],
  });
}

async function handleSentiment(b, db, res, deps = {}) {
  const query = cleanTerm(b.query ?? b.q ?? "");
  const limit = clampLimit(b.limit);
  const news = query
    ? check(await db.select("ai_lawyer_news_items", { ilike: { title: "%" + query + "%" }, limit }))
    : check(await db.select("ai_lawyer_news_items", { filters: {}, limit, order: "published_at" }));
  return res(200, {
    data: {
      query,
      news: news.map((n) => ({ id: n.id, source_name: n.source_name, source_url: n.source_url, title: n.title, summary: n.summary ?? null, published_at: n.published_at ?? null })),
      ...await (async () => {
        if (!deps.publicResearchStore) return {};
        return {
          layer2_public_metadata: await layer2FromStore(deps.publicResearchStore, "news", query, b),
          sentiment_snapshots: await layer2FromStore(deps.publicResearchStore, "sentiment", query, b),
        };
      })(),
      note: "新聞與公開輿論僅作背景參考，不構成法律依據。",
    },
    sources: news.map((n) => sourceOf({ ...n, verification_status: "NOT VERIFIED" })),
    verification_status: "NOT VERIFIED",
  });
}

// ---------------------------------------------------------------------------
// Wave 4：需登入的 7 條路由 → 注入的 reasoningHandler / caseMemoryStore
// ---------------------------------------------------------------------------

/**
 * deps.caseMemoryStore：case-memory-store.mjs 的 store（所有方法第一個參數是 user_id，內部做 case_id + user_id 隔離）
 * deps.reasoningHandler(ctx)：Bot 03 / Bot 04 推理介面，ctx = { route, user, body, caseMemory }
 *   caseMemory 是綁定目前使用者的受限介面，不能指定其他 user_id。
 * body.case_memory_action（選填）：直接操作案件記憶，例如 list_facts、add_fact、transition_evidence…
 */
const CASE_MEMORY_ACTIONS = Object.freeze({
  create_case: { needsCase: false },
  list_cases: { needsCase: false },
  add_fact: { needsCase: true },
  list_facts: { needsCase: true },
  add_evidence: { needsCase: true },
  list_evidence: { needsCase: true },
  transition_evidence: { needsCase: true },
  add_debate_round: { needsCase: true },
  list_debate_rounds: { needsCase: true },
  add_citation_audit: { needsCase: true },
  list_citation_audits: { needsCase: true },
});

export function bindCaseMemoryForUser(store, user_id) {
  const bound = {};
  for (const [action, meta] of Object.entries(CASE_MEMORY_ACTIONS)) {
    bound[action] = async (args = {}) => {
      const method0 = action.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      if (!meta.needsCase) return store[method0](user_id, args);
      const { case_id, evidence_id, new_tier, confirmation, ...rest } = args;
      const method = action.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      if (action === "transition_evidence") return store.transitionEvidence(user_id, case_id, evidence_id, new_tier, confirmation ?? {});
      return store[method](user_id, case_id, rest);
    };
  }
  return Object.freeze(bound);
}

function caseMemoryErrorStatus(code) {
  if (["CASE_NOT_FOUND_OR_FORBIDDEN", "NOT_FOUND_OR_FORBIDDEN", "RLS_DENIED"].includes(code)) return 403;
  if (["EVIDENCE_CONFIRM_REQUIRES_USER_CONFIRMATION", "EVIDENCE_CONFIRM_REQUIRES_OCR_RESULT", "EVIDENCE_CONFIRM_MUST_BE_OWNER"].includes(code)) return 409;
  return 400;
}

async function handleAuthenticatedCaseRoute({ route, body, user, deps, res }) {
  const store = deps.caseMemoryStore ?? null;
  const sbStore = deps.supabaseStore ?? null;

  // Wave 8：沒有 caseMemoryStore、只有 supabaseStore 時，以帶呼叫者 JWT 的轉接器檢查案件歸屬與資料表狀態
  if (!store && sbStore) {
    if (typeof body.case_memory_action === "string") {
      return res(501, { ok: false, error: { code: "CASE_MEMORY_NOT_CONFIGURED" }, execution_status: "STRUCTURAL_OFFLINE" });
    }
    if (body.user_id !== undefined && body.user_id !== user.id) return res(403, { ok: false, error: { code: "FORBIDDEN_CASE_ACCESS" } });
    // 指定 case_id：確認案件屬於本人（RLS + user_id 條件）；未指定：只探測第三層資料表是否存在
    const probe = body.case_id
      ? await sbStore.searchCaseMemory(body.case_id, "")
      : await sbStore.probeCaseMemorySchema();
    if (!probe.ok) {
      if (probe.error?.code === "UPSTREAM_UNAVAILABLE") return upstreamUnavailable(res);
      if (probe.error?.code === "SCHEMA_NOT_READY") return schemaNotReady(res);
      if (probe.status === 403) return res(403, { ok: false, error: { code: probe.error?.code ?? "FORBIDDEN_CASE_ACCESS" }, verification_status: "NOT VERIFIED" });
      if (probe.status === 401) return res(401, { ok: false, error: { code: "UNAUTHORIZED" } });
      return res(probe.status ?? 500, { ok: false, error: { code: probe.error?.code ?? "DB_ERROR" }, verification_status: "NOT VERIFIED" });
    }
    if (typeof deps.reasoningHandler !== "function") {
      return res(501, {
        ok: false,
        data: { route, implemented: false },
        error: { code: "ROUTE_NOT_IMPLEMENTED", message: "未注入 reasoningHandler" },
        execution_status: "STRUCTURAL_OFFLINE",
        verification_status: "NOT VERIFIED",
      });
    }
    try {
      const out = await deps.reasoningHandler({ route, user: { id: user.id }, body, caseMemory: null, supabaseStore: sbStore, caseMemorySearch: body.case_id ? probe.data : null });
      const patch = out && typeof out === "object" ? out : { data: out };
      return res(patch.status ?? 200, {
        ok: patch.ok ?? true,
        data: patch.data ?? null,
        sources: Array.isArray(patch.sources) ? patch.sources : [],
        verification_status: VERIFICATION_STATUSES.includes(patch.verification_status) ? patch.verification_status : "NOT VERIFIED",
        execution_status: patch.execution_status ?? "RULE_ONLY",
        uncertainties: Array.isArray(patch.uncertainties) ? patch.uncertainties : [],
        requires_human_review: patch.requires_human_review ?? true,
        ...(patch.error ? { error: patch.error } : {}),
      });
    } catch (e) {
      if (isUpstreamUnavailableError(e)) return upstreamUnavailable(res);
      if (isSchemaMissingError(e)) return schemaNotReady(res);
      return res(500, { ok: false, error: { code: "INTERNAL_ERROR" } });
    }
  }
  const caseMemory = store ? bindCaseMemoryForUser(store, user.id) : null;
  const action = typeof body.case_memory_action === "string" ? body.case_memory_action : null;

  if (action) {
    if (!caseMemory) return res(501, { ok: false, error: { code: "CASE_MEMORY_NOT_CONFIGURED" }, execution_status: "STRUCTURAL_OFFLINE" });
    if (!CASE_MEMORY_ACTIONS[action]) return res(400, { ok: false, error: { code: "UNKNOWN_CASE_MEMORY_ACTION", allowed: Object.keys(CASE_MEMORY_ACTIONS) } });
    // 呼叫端不得指定其他使用者
    if (body.user_id !== undefined && body.user_id !== user.id) return res(403, { ok: false, error: { code: "FORBIDDEN_CASE_ACCESS" } });
    try {
      const args = { ...(body.payload && typeof body.payload === "object" ? body.payload : {}) };
      if (CASE_MEMORY_ACTIONS[action].needsCase) args.case_id = body.case_id;
      const result = await caseMemory[action](args);
      // 本機 PG 轉接器在 RLS 過濾掉目標列時回傳 null／空陣列；一律視為找不到或無權存取
      const expectsRow = !action.startsWith("list_");
      if (result === null || result === undefined || (expectsRow && (typeof result !== "object" || Array.isArray(result)))) return res(403, { ok: false, error: { code: "NOT_FOUND_OR_FORBIDDEN" }, verification_status: "NOT VERIFIED" });
      if (Array.isArray(result) && CASE_MEMORY_ACTIONS[action].needsCase && action.startsWith("list_") && result.length === 0 && store) {
        const mine = await store.listCases(user.id);
        if (!mine.some((c) => c.id === body.case_id)) return res(403, { ok: false, error: { code: "CASE_NOT_FOUND_OR_FORBIDDEN" }, verification_status: "NOT VERIFIED" });
      }
      return res(200, { ok: true, data: { route, case_memory_action: action, result }, execution_status: "RULE_ONLY", verification_status: "PENDING" });
    } catch (e) {
      const code = typeof e?.code === "string" ? e.code : "CASE_MEMORY_ERROR";
      return res(caseMemoryErrorStatus(code), { ok: false, error: { code }, verification_status: "NOT VERIFIED" });
    }
  }

  if (typeof deps.reasoningHandler !== "function") {
    return res(501, {
      ok: false,
      data: { route, implemented: false },
      error: { code: "ROUTE_NOT_IMPLEMENTED", message: "未注入 reasoningHandler" },
      execution_status: "STRUCTURAL_OFFLINE",
      verification_status: "NOT VERIFIED",
    });
  }

  // 若指定 case_id，先確認案件屬於本人
  if (body.case_id && store) {
    try {
      const mine = await store.listCases(user.id);
      if (!mine.some((c) => c.id === body.case_id)) return res(403, { ok: false, error: { code: "FORBIDDEN_CASE_ACCESS" } });
    } catch (e) {
      return res(caseMemoryErrorStatus(e?.code), { ok: false, error: { code: typeof e?.code === "string" ? e.code : "CASE_MEMORY_ERROR" } });
    }
  }

  try {
    const out = await deps.reasoningHandler({ route, user: { id: user.id }, body, caseMemory });
    const patch = out && typeof out === "object" ? out : { data: out };
    return res(patch.status ?? 200, {
      ok: patch.ok ?? true,
      data: patch.data ?? null,
      sources: Array.isArray(patch.sources) ? patch.sources : [],
      verification_status: VERIFICATION_STATUSES.includes(patch.verification_status) ? patch.verification_status : "NOT VERIFIED",
      execution_status: patch.execution_status ?? "RULE_ONLY",
      uncertainties: Array.isArray(patch.uncertainties) ? patch.uncertainties : [],
      requires_human_review: patch.requires_human_review ?? true,
      ...(patch.error ? { error: patch.error } : {}),
    });
  } catch (e) {
    return res(500, { ok: false, error: { code: "INTERNAL_ERROR" } });
  }
}

// ---------------------------------------------------------------------------
// Wave 8：公開資料路由 → supabaseStore（草稿，從未部署）
// ---------------------------------------------------------------------------
function fromStoreResult(r, res, build) {
  if (!r || r.ok === false) {
    const code = r?.error?.code ?? "DB_ERROR";
    const status = r?.status ?? 500;
    if (code === "SCHEMA_NOT_READY") return schemaNotReady(res);
    if (code === "UPSTREAM_UNAVAILABLE") return upstreamUnavailable(res);
    return res(status, { ok: false, error: { code, ...(r?.error?.categories ? { categories: r.error.categories, match_counts: r.error.match_counts } : {}) }, verification_status: "NOT VERIFIED" });
  }
  return build(r.data);
}

async function handlePublicRouteViaSupabaseStore({ route, b, jurisdiction, store, res }) {
  const query = String(b.query ?? b.q ?? "");
  const jur = String(b.jurisdiction || jurisdiction || "TW").toUpperCase();

  if (route === "statutes") {
    const r = await store.searchStatutes(query || String(b.statute_title ?? ""), { jurisdiction: jur, limit: b.limit });
    return fromStoreResult(r, res, (d) => {
      const notIndexed = d.reason === "JURISDICTION_NOT_INDEXED";
      return res(200, {
        ok: true,
        data: { query, statutes: d.results ?? [], items: d.items ?? d.results ?? [], total: d.total ?? 0, jurisdiction: jur, ...(notIndexed ? { reason: "JURISDICTION_NOT_INDEXED", reason_note: d.reason_note ?? "該法域尚未建庫" } : {}) },
        verification_status: notIndexed ? "NOT VERIFIED" : ((d.total ?? 0) > 0 ? "PENDING" : "NOT VERIFIED"),
        execution_status: "RULE_ONLY",
      });
    });
  }

  if (route === "judgments") {
    const r = await store.searchJudgments({
      court: b.court, case_type: b.case_type, word: b.word, case_number: b.case_number ?? b.case_no,
      cause: b.cause, date_from: b.date_from, date_to: b.date_to, query: query || undefined, keywords: b.keywords,
      jurisdiction: jur, limit: b.limit,
    });
    return fromStoreResult(r, res, (d) => res(200, {
      ok: true,
      data: { query, judgments: d.items ?? [], items: d.items ?? [], total: d.total ?? 0, jurisdiction: jur, judicial_source_status: "BLOCKED", ...(d.reason ? { reason: d.reason, reason_note: d.reason_note ?? null } : {}) },
      verification_status: d.verification_status === "CONFIRMED" ? "CONFIRMED" : "NOT VERIFIED",
      execution_status: "RULE_ONLY",
    }));
  }

  // research / sentiment：機密防護已在 dispatchLegalRoute 執行；轉接器內部再檢查一次
  const r = await store.searchLayer2(query, { partyNames: Array.isArray(b.party_names) ? b.party_names : [], confidentialNames: Array.isArray(b.confidential_names) ? b.confidential_names : [], limit: b.limit });
  return fromStoreResult(r, res, (d) => {
    const items = (d.items ?? []).map((n) => { const { full_text, ...rest } = n; return { ...rest, full_text_allowed: false, verification_status: n.verification_status === "CONFIRMED" ? "NOT VERIFIED" : (n.verification_status ?? "NOT VERIFIED") }; });
    const data = route === "research"
      ? { query, layer2_public_metadata: items, total: items.length, layer2_note: "第二層公開資訊僅供參考，不作為法律依據" }
      : { query, layer2_public_metadata: items, sentiment_snapshots: [], total: items.length, layer2_note: "第二層公開資訊僅供參考，不作為法律依據" };
    return res(200, { ok: true, data, verification_status: "NOT VERIFIED", execution_status: "RULE_ONLY" });
  });
}

export { searchStatutes };
