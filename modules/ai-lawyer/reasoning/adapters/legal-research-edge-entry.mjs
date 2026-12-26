/**
 * Wave 21（階段 2 方案 A）：零資料庫多路由 Edge 入口（草稿，未部署）。
 *
 * - 供 legal-research 多路由分流使用的獨立入口；不修改 Bot 02 的 modules/ai-lawyer/data/。
 * - CORS：預設只回應允許清單內的 Origin（預設含 https://m9wmtcb782-arch.github.io）；allowAllOrigins: true 時回 *。
 *   Allow-Methods 含 GET；Allow-Headers 含 x-client-info。OPTIONS 預檢回 204。
 * - GET／POST route=health：回報 production guard 結果（只含環境變數名稱，不含任何金鑰原值）。
 * - 沒有 route 且提供 legacyV29Handler 時，原樣交給 v29 流程，並補上 CORS 標頭。
 * - 預設接上 Bot 03 reasoningHandler 與 production guard；零資料庫模式下 8 條推理路由不依賴任何資料表。
 * - 7 條案件路由仍要求已驗證使用者；body.user_id 與登入者不一致、或案件不屬於登入者時回 403。
 * - 3 條純資料庫查詢路由（statutes／judgments／research）在零資料庫模式下誠實回 503 SCHEMA_NOT_READY。
 * - 本模組不讀取環境變數、不直接發出網路請求；env 與 fetchImpl 由呼叫端注入。
 */
import { createEdgeFunctionReasoningHandler, AUTHENTICATED_REASONING_ROUTES_7 } from "./edge-function-reasoning-bridge.mjs";
import { inspectReasoningProductionConfig } from "../runtime/production-readiness-guard.mjs";
import { verifyStatuteSnapshot } from "../rules/statute-snapshot-verifier.mjs";
import { scrubSecretValues } from "../runtime/free-tier-route-enrichment.mjs";

export const DEFAULT_ALLOWED_ORIGINS = Object.freeze(["https://m9wmtcb782-arch.github.io"]);
export const EDGE_ENTRY_REASONING_ROUTES_8 = Object.freeze([...AUTHENTICATED_REASONING_ROUTES_7, "sentiment"]);
export const EDGE_ENTRY_DB_QUERY_ROUTES_3 = Object.freeze(["statutes", "judgments", "research"]);
export const EDGE_ENTRY_SUPPORTED_ROUTES = Object.freeze(["health", ...EDGE_ENTRY_REASONING_ROUTES_8, ...EDGE_ENTRY_DB_QUERY_ROUTES_3]);

const AI_DISCLOSURE = "本回覆由 AIVAULT AI LAWYER 系統產生，AI 不是持牌律師，內容僅供參考，重要事項請諮詢合格律師並經人工覆核。";
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

function normalizeRoute(v) {
  const s = txt(v);
  if (!s) return "";
  return s.replace(/^\/?api\/legal\//, "").replace(/^\/+|\/+$/g, "");
}

function headerOf(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === lower) return v;
  return null;
}

async function readRequest(request) {
  const req = request && typeof request === "object" ? request : {};
  const method = (txt(req.method) || "POST").toUpperCase();
  const url = typeof req.url === "string" ? req.url : "http://local/";
  let queryRoute = null;
  const query = {};
  try {
    const u = new URL(url, "http://local");
    for (const [k, v] of u.searchParams.entries()) query[k] = v;
    queryRoute = u.searchParams.get("route");
  } catch (_) { /* ignore */ }
  if (isObj(req.query)) {
    for (const [k, v] of Object.entries(req.query)) query[k] = v;
    if (typeof req.query.route === "string") queryRoute = req.query.route;
  }
  let raw = "";
  let body = null;
  let bodyProvided = false;
  if (req.body !== undefined && req.body !== null && typeof req.body !== "function" && typeof req.body === "object" && !(typeof req.text === "function")) {
    body = req.body;
    bodyProvided = true;
    try { raw = JSON.stringify(req.body); } catch (_) { raw = ""; }
  } else if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && typeof req.text === "function") {
    try { raw = await req.text(); } catch (_) { raw = ""; }
    if (raw) { try { body = JSON.parse(raw); } catch (_) { body = null; } }
    bodyProvided = true;
  } else if (typeof req.body === "string") {
    raw = req.body;
    try { body = raw ? JSON.parse(raw) : null; } catch (_) { body = null; }
    bodyProvided = true;
  }
  const bodyRoute = isObj(body) && typeof body.route === "string" ? body.route : null;
  const q = txt(queryRoute);
  const route = normalizeRoute(q || bodyRoute || "");
  return { method, url, headers: req.headers, origin: headerOf(req.headers, "origin"), query, body, raw, bodyProvided, route, hasRoute: Boolean(route), original: request };
}

function envelope(route, patch = {}) {
  return {
    ok: patch.ok ?? true,
    route,
    jurisdiction: patch.jurisdiction || "TW",
    data: patch.data ?? null,
    sources: patch.sources ?? [],
    verification_status: patch.verification_status ?? "NOT VERIFIED",
    execution_status: patch.execution_status ?? "RULE_ONLY",
    uncertainties: patch.uncertainties ?? [],
    requires_human_review: patch.requires_human_review ?? true,
    ai_disclosure: AI_DISCLOSURE,
    generated_at: new Date().toISOString(),
    ...(patch.extra || {}),
    ...(patch.error ? { error: patch.error } : {}),
  };
}

function summarizeSnapshot(snapshot) {
  if (snapshot === undefined || snapshot === null) return { provided: false, all_valid: false, verified_count: 0, rejected_count: 0, statute_text_pending_bot02: true };
  let r;
  try { r = verifyStatuteSnapshot(snapshot); } catch (_) { r = null; }
  if (!r) return { provided: true, all_valid: false, verified_count: 0, rejected_count: 0, statute_text_pending_bot02: true };
  if (typeof r.valid === "boolean" && !Array.isArray(r.verified_records)) {
    return { provided: true, all_valid: r.valid, verified_count: r.valid ? 1 : 0, rejected_count: r.valid ? 0 : 1, statute_text_pending_bot02: !r.valid };
  }
  const allValid = r.all_valid === true;
  return {
    provided: true,
    all_valid: allValid,
    verified_count: r.verified_count ?? 0,
    rejected_count: r.rejected_count ?? 0,
    snapshot_sha256_valid: r.snapshot_sha256 ? r.snapshot_sha256.valid ?? null : null,
    statute_text_pending_bot02: !allValid,
  };
}

/**
 * @param {object} options
 *  allowedOrigins?, allowAllOrigins?, env?, fetchImpl?, allowExternalCall?, enableFreeTierModel?,
 *  resolveUser?(request, authHeader) => { id } | null,
 *  caseOwners? { [case_id]: user_id }, authorizeCase?({ userId, caseId, route, body }) => boolean,
 *  dbStore?, zeroDbMode?, legacyV29Handler?, verifiedFeeSnapshot?, verifiedPeriodSnapshot?, bot02Modules?, supabaseStore?
 */
export function createLegalResearchEdgeEntry(options = {}) {
  const opts = isObj(options) ? options : {};
  const env = isObj(opts.env) ? opts.env : {};
  const allowedOrigins = Array.isArray(opts.allowedOrigins) ? opts.allowedOrigins.map(String) : [...DEFAULT_ALLOWED_ORIGINS];
  const allowAll = opts.allowAllOrigins === true;
  const dbStore = opts.dbStore ?? null;
  const zeroDbDefault = typeof opts.zeroDbMode === "boolean" ? opts.zeroDbMode : !dbStore;
  const secrets = Object.values(env).filter((v) => typeof v === "string" && v.trim().length >= 6).map((v) => v.trim());

  const reasoningHandler = typeof opts.reasoningHandler === "function"
    ? opts.reasoningHandler
    : createEdgeFunctionReasoningHandler({
      supabaseStore: opts.supabaseStore,
      bot02Modules: opts.bot02Modules,
      env,
      fetchImpl: opts.fetchImpl,
      options: {
        ...(isObj(opts.reasoningOptions) ? opts.reasoningOptions : {}),
        ...(opts.allowExternalCall === true ? { allowExternalCall: true } : {}),
        ...(opts.enableFreeTierModel === true ? { enableFreeTierModel: true } : {}),
        env,
        ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
      },
    });

  function corsHeaders(origin) {
    const h = {
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    if (allowAll) h["Access-Control-Allow-Origin"] = "*";
    else if (origin && allowedOrigins.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
    return h;
  }

  function jsonResponse(status, body, origin, extraHeaders = {}) {
    const safe = scrubSecretValues(body, secrets);
    return new Response(status === 204 ? null : JSON.stringify(safe), {
      status,
      headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
    });
  }

  async function resolveUser(parsed) {
    const authHeader = headerOf(parsed.headers, "authorization");
    if (typeof opts.resolveUser !== "function") return null;
    try {
      const u = await opts.resolveUser(parsed.original, authHeader);
      return u && typeof u === "object" && txt(u.id) ? { id: txt(u.id) } : null;
    } catch (_) {
      return null;
    }
  }

  async function caseForbidden(userId, body, route) {
    if (body.user_id !== undefined && body.user_id !== null && txt(String(body.user_id)) !== userId) return "FORBIDDEN_CASE_ACCESS";
    const caseId = txt(body.case_id);
    if (!caseId) return null;
    if (isObj(opts.caseOwners) && Object.prototype.hasOwnProperty.call(opts.caseOwners, caseId) && txt(String(opts.caseOwners[caseId])) !== userId) return "FORBIDDEN_CASE_ACCESS";
    if (typeof opts.authorizeCase === "function") {
      try { if ((await opts.authorizeCase({ userId, caseId, route, body })) !== true) return "FORBIDDEN_CASE_ACCESS"; } catch (_) { return "FORBIDDEN_CASE_ACCESS"; }
    }
    return null;
  }

  function snapshotReport(body) {
    const fee = body && body.verified_fee_snapshot !== undefined ? body.verified_fee_snapshot : opts.verifiedFeeSnapshot;
    const period = body && body.verified_period_snapshot !== undefined ? body.verified_period_snapshot : opts.verifiedPeriodSnapshot;
    if (fee === undefined && period === undefined) return null;
    return { fee_statutes: summarizeSnapshot(fee), period_statutes: summarizeSnapshot(period) };
  }

  async function dbStoreReady() {
    if (!dbStore) return { ready: false, reason: "NO_DB_STORE" };
    if (typeof dbStore.isReady === "function") {
      try { const r = await dbStore.isReady(); if (r === false || (isObj(r) && (r.ready === false || r.code === "SCHEMA_NOT_READY"))) return { ready: false, reason: "SCHEMA_NOT_READY" }; }
      catch (_) { return { ready: false, reason: "SCHEMA_NOT_READY" }; }
    }
    return { ready: true };
  }

  async function handle(request) {
    const parsed = await readRequest(request);
    const origin = parsed.origin;

    if (parsed.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (!parsed.hasRoute) {
      if (typeof opts.legacyV29Handler === "function") {
        const legacy = await opts.legacyV29Handler(parsed.original);
        if (legacy && typeof legacy === "object" && typeof legacy.status === "number" && legacy.headers && typeof legacy.headers.forEach === "function") {
          const h = new Headers(legacy.headers);
          for (const [k, v] of Object.entries(corsHeaders(origin))) h.set(k, v);
          return new Response(legacy.body, { status: legacy.status, headers: h });
        }
        return legacy;
      }
      return jsonResponse(400, envelope(null, { ok: false, error: { code: "ROUTE_REQUIRED", message: "缺少 route 參數，且未提供 legacy v29 處理函式" }, execution_status: "STRUCTURAL_OFFLINE" }), origin);
    }

    const route = parsed.route;
    const body = isObj(parsed.body) ? { ...parsed.body } : {};
    if (parsed.method === "GET") for (const [k, v] of Object.entries(parsed.query)) if (!(k in body) && k !== "route") body[k] = v;

    if (route === "health") {
      if (!["GET", "POST"].includes(parsed.method)) return jsonResponse(405, envelope("health", { ok: false, error: { code: "METHOD_NOT_ALLOWED" } }), origin);
      const production_config = inspectReasoningProductionConfig(env);
      const store = await dbStoreReady();
      const zero_db_mode = zeroDbDefault || !store.ready;
      return jsonResponse(200, {
        ok: true,
        route: "health",
        zero_db_mode,
        production_config,
        supported_routes: [...EDGE_ENTRY_SUPPORTED_ROUTES],
        reasoning_routes: [...EDGE_ENTRY_REASONING_ROUTES_8],
        db_query_routes: [...EDGE_ENTRY_DB_QUERY_ROUTES_3],
        execution_status: production_config.execution_status,
        verification_status: "REQUIRES REVIEW",
        paid_fallback_allowed: false,
        zero_cost_enforced: true,
        external_calls: 0,
        reasoning_handler_wired: true,
        requires_human_review: true,
        ai_disclosure: AI_DISCLOSURE,
      }, origin);
    }

    if (!EDGE_ENTRY_SUPPORTED_ROUTES.includes(route)) {
      return jsonResponse(400, envelope(route, { ok: false, error: { code: "INVALID_ROUTE", message: "未知的 route：" + route }, verification_status: "NOT VERIFIED" }), origin);
    }

    if (EDGE_ENTRY_DB_QUERY_ROUTES_3.includes(route)) {
      if (!["GET", "POST"].includes(parsed.method)) return jsonResponse(405, envelope(route, { ok: false, error: { code: "METHOD_NOT_ALLOWED" } }), origin);
      const store = await dbStoreReady();
      if (store.ready && !zeroDbDefault) {
        try {
          const fn = typeof dbStore.query === "function" ? dbStore.query.bind(dbStore) : typeof dbStore[route] === "function" ? dbStore[route].bind(dbStore) : null;
          if (fn) {
            const out = await fn({ route, method: parsed.method, body, query: parsed.query });
            const o = isObj(out) ? out : { data: out ?? null };
            if (!(o.status === 503 && isObj(o.error) && o.error.code === "SCHEMA_NOT_READY")) {
              const status = Number.isInteger(o.status) ? o.status : 200;
              return jsonResponse(status, envelope(route, { ok: status < 400, data: o.data ?? null, sources: Array.isArray(o.sources) ? o.sources : [], verification_status: o.verification_status, execution_status: o.execution_status || "RULE_ONLY", error: o.error, extra: { zero_db_mode: false } }), origin);
            }
          }
        } catch (_) { /* 落到誠實的 503 */ }
      }
      return jsonResponse(503, envelope(route, {
        ok: false,
        execution_status: "STRUCTURAL_OFFLINE",
        verification_status: "NOT VERIFIED",
        error: { code: "SCHEMA_NOT_READY", message: "此查詢路由需要 ai_lawyer_* 資料表；目前為零資料庫模式，尚未提供資料層。" },
        extra: { error_code: "SCHEMA_NOT_READY", zero_db_mode: true, delegated_to: "Bot 02" },
      }), origin);
    }

    // 8 條推理路由
    if (parsed.method !== "POST") return jsonResponse(405, envelope(route, { ok: false, error: { code: "METHOD_NOT_ALLOWED", allowed: ["POST"] } }), origin);
    if (parsed.bodyProvided && parsed.raw && parsed.body === null) {
      return jsonResponse(400, envelope(route, { ok: false, error: { code: "INVALID_INPUT", message: "JSON body 無法解析" } }), origin);
    }
    const isAuth = AUTHENTICATED_REASONING_ROUTES_7.includes(route);
    let user = null;
    if (isAuth) {
      user = await resolveUser(parsed);
      if (!user) return jsonResponse(401, envelope(route, { ok: false, error: { code: "UNAUTHORIZED" }, execution_status: "STRUCTURAL_OFFLINE", extra: { zero_db_mode: true } }), origin);
      const forbidden = await caseForbidden(user.id, body, route);
      if (forbidden) return jsonResponse(403, envelope(route, { ok: false, error: { code: forbidden }, verification_status: "NOT VERIFIED", extra: { zero_db_mode: true } }), origin);
    }

    const store = await dbStoreReady();
    const zero_db_mode = zeroDbDefault || !store.ready;
    let out;
    try {
      out = await reasoningHandler({ route, user: user ? { id: user.id } : null, body, caseMemory: null });
    } catch (_) {
      return jsonResponse(500, envelope(route, { ok: false, error: { code: "INTERNAL_ERROR" }, execution_status: "STRUCTURAL_OFFLINE" }), origin);
    }
    const o = isObj(out) ? out : { data: out ?? null };
    const status = Number.isInteger(o.status) ? o.status : 200;
    const snaps = snapshotReport(body);
    const extra = {
      zero_db_mode,
      ...(o.fallback_execution_status ? { fallback_execution_status: o.fallback_execution_status } : {}),
      ...(o.error_code ? { error_code: o.error_code } : {}),
      ...(o.free_tier ? { free_tier: o.free_tier } : {}),
      ...(snaps ? { statute_snapshot_verification: snaps } : {}),
      paid_fallback_allowed: false,
      zero_cost_enforced: true,
    };
    return jsonResponse(status, envelope(route, {
      ok: o.ok ?? status < 400,
      data: o.data ?? null,
      sources: Array.isArray(o.sources) ? o.sources : [],
      verification_status: o.verification_status,
      execution_status: o.execution_status,
      uncertainties: Array.isArray(o.uncertainties) ? o.uncertainties : [],
      requires_human_review: o.requires_human_review,
      error: o.error,
      extra,
    }), origin);
  }

  const entry = (request) => handle(request);
  entry.handle = handle;
  entry.corsHeaders = corsHeaders;
  entry.reasoningHandler = reasoningHandler;
  return entry;
}

export default createLegalResearchEdgeEntry;
