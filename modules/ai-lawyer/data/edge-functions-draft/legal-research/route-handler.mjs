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
    const user = deps.getUser ? await deps.getUser(authHeader) : null;
    if (!user || !user.id) return res(401, { ok: false, error: { code: "UNAUTHORIZED" } });
    // 案件類路由屬 Bot 03 / Bot 04 範圍；Bot 02 草稿只負責分流、驗證登入，不實作推理。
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

  const db = deps.db;
  if (!db) return res(503, { ok: false, error: { code: "SCHEMA_NOT_READY", message: "資料庫連線未設定" }, execution_status: "STRUCTURAL_OFFLINE" });

  try {
    if (route === "statutes") return await handleStatutes(b, db, res);
    if (route === "judgments") return await handleJudgments(b, db, res);
    if (route === "research") return await handleResearch(b, db, res);
    if (route === "sentiment") return await handleSentiment(b, db, res);
  } catch (e) {
    if (isSchemaMissingError(e)) return schemaNotReady(res);
    return res(500, { ok: false, error: { code: "INTERNAL_ERROR" } });
  }
  return res(500, { ok: false, error: { code: "INTERNAL_ERROR" } });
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
  const articleKey = b.article ? String(b.article).replace(/^第\s*|\s*條$/g, "").replace("之", "-") : extractArticleKey(String(b.query ?? b.q ?? ""));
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
  return res(200, {
    ok: true,
    data: {
      query,
      article_key: articleKey,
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
  return res(200, {
    data: {
      query,
      judgments: rows,
      source_note: "司法院裁判書查詢系統自動擷取為 BLOCKED（bot-defense 503）；司法院裁判書開放 API 需申請帳號。此路由只讀已入庫資料。",
    },
    sources: rows.map(sourceOf),
    verification_status: rows.length ? "NOT VERIFIED" : "NOT VERIFIED",
    uncertainties: rows.length ? [] : ["MISSING_LEGAL_SOURCE"],
  });
}

async function handleResearch(b, db, res) {
  const query = cleanTerm(b.query ?? b.q ?? "");
  const limit = clampLimit(b.limit);
  const statutes = query ? check(await db.select("ai_lawyer_statutes", { ilike: { title: "%" + query + "%" }, limit })) : [];
  const articles = query ? check(await db.select("ai_lawyer_statute_articles", { ilike: { content: "%" + query + "%" }, filters: { entry_type: "article" }, limit })) : [];
  return res(200, {
    data: { query, statutes, articles, note: "只檢索已入庫的固定法律知識；即時外部檢索未在本草稿啟用。" },
    sources: statutes.map((s) => sourceOf({ ...s, verification_status: "NOT VERIFIED" })),
    verification_status: "NOT VERIFIED",
    uncertainties: statutes.length || articles.length ? [] : ["MISSING_LEGAL_SOURCE"],
  });
}

async function handleSentiment(b, db, res) {
  const query = cleanTerm(b.query ?? b.q ?? "");
  const limit = clampLimit(b.limit);
  const news = query
    ? check(await db.select("ai_lawyer_news_items", { ilike: { title: "%" + query + "%" }, limit }))
    : check(await db.select("ai_lawyer_news_items", { filters: {}, limit, order: "published_at" }));
  return res(200, {
    data: {
      query,
      news: news.map((n) => ({ id: n.id, source_name: n.source_name, source_url: n.source_url, title: n.title, summary: n.summary ?? null, published_at: n.published_at ?? null })),
      note: "新聞與公開輿論僅作背景參考，不構成法律依據。",
    },
    sources: news.map((n) => sourceOf({ ...n, verification_status: "NOT VERIFIED" })),
    verification_status: "NOT VERIFIED",
  });
}
