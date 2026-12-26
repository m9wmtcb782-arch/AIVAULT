/**
 * Wave 13：Edge Function reasoningHandler 橋接。
 *
 * 唯讀盤點：origin/feat/ai-lawyer-bot02-data @ 286ec8244c4931f324d0a956a2b61702c925ddd7
 * 路徑：modules/ai-lawyer/data/edge-functions-draft/legal-research/route-handler.mjs
 *
 * Bot 02 呼叫方式：
 *   deps.reasoningHandler({ route, user: { id }, body, caseMemory })
 *   只有 supabaseStore 時另附：supabaseStore、caseMemorySearch
 * 回傳（patch）：{ status?, ok?, data?, sources?, verification_status?, execution_status?, uncertainties?, requires_human_review?, error? }
 *   Bot 02 再把它包成共同回應格式。
 *
 * 預設完全離線；不輸出任何金鑰。
 */
import { createAiLawyerReasoningRuntime } from "../runtime/reasoning-runtime.mjs";
import { applyOptInFreeTierModel, isFreeTierOptIn } from "../runtime/free-tier-route-enrichment.mjs";

export const BOT02_WAVE8_AUDITED_COMMIT = "286ec824";
export const AUTHENTICATED_REASONING_ROUTES_7 = Object.freeze(["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "voice-session"]);

const txt = (v) => (typeof v === "string" ? v.trim() : "");
const isObj = (v) => v && typeof v === "object";

function fail(status, code, message) {
  return {
    status,
    ok: false,
    data: null,
    sources: [],
    verification_status: status === 403 ? "NOT VERIFIED" : "PENDING",
    execution_status: "STRUCTURAL_OFFLINE",
    uncertainties: [],
    requires_human_review: true,
    error: { code, message },
    external_calls: 0,
  };
}

/**
 * @param {object} cfg { supabaseStore, bot02Modules, freeTierTransport, options }
 * @returns {(ctx) => Promise<object>} 可直接作為 Bot 02 deps.reasoningHandler
 */
export function createEdgeFunctionReasoningHandler({ supabaseStore, bot02Modules, freeTierTransport, options = {}, env, fetchImpl } = {}) {
  const opts = isObj(options) ? options : {};
  const modules = isObj(bot02Modules) ? { ...bot02Modules } : null;
  const runtime = createAiLawyerReasoningRuntime({
    bot02Delegates: opts.bot02Delegates,
    bot02Modules: modules || undefined,
    freeTierTransport,
    options: opts.runtimeOptions || {},
  });
  const caseStore = (modules && modules.caseMemoryStore) || null;

  const handler = async (ctx = {}) => {
    const c = isObj(ctx) ? ctx : {};
    const route = txt(c.route);
    const body = isObj(c.body) ? c.body : {};
    const userId = txt(c.user && c.user.id) || txt(c.user_id);
    const isAuth = AUTHENTICATED_REASONING_ROUTES_7.includes(route);

    if (!isAuth && route !== "sentiment") {
      return fail(404, "INVALID_ROUTE", "此橋接只處理推理路由：" + (route || "（未指定）"));
    }
    if (isAuth && !userId) {
      return fail(401, "UNAUTHORIZED", "需登入的推理路由缺少已驗證的 user_id。");
    }
    if (userId && body.user_id !== undefined && body.user_id !== null && txt(body.user_id) !== userId) {
      return fail(403, "FORBIDDEN_CASE_ACCESS", "請求中的 user_id 與登入使用者不一致。");
    }
    const caseId = txt(body.case_id);
    // 若有案件記憶 store，再確認案件屬於本人（Bot 02 也會先檢查一次）
    if (isAuth && caseId && caseStore && typeof caseStore.listCases === "function") {
      try {
        const mine = await caseStore.listCases(userId);
        if (!(Array.isArray(mine) ? mine : []).some((x) => x && x.id === caseId)) {
          return fail(403, "FORBIDDEN_CASE_ACCESS", "案件不存在或不屬於目前使用者。");
        }
      } catch (e) {
        return fail(403, "FORBIDDEN_CASE_ACCESS", "無法確認案件歸屬。");
      }
    }

    const forwarded = { ...body };
    if (userId) forwarded.user_id = userId; // 一律以已驗證的使用者為準
    const res = await runtime.handleRoute(
      { method: "POST", path: "/api/legal/" + route, body: forwarded },
      { context: { authenticated_user_id: userId || null } },
    );
    // Wave 21：選擇性啟用免費層模型（預設關閉；啟用時由 free-tier-route-enrichment 經 production guard 檢查）。
    const freeTierOptions = isObj(c.freeTierOptions) ? { ...opts, ...c.freeTierOptions } : opts;
    let routeRes = res;
    if (isFreeTierOptIn(freeTierOptions) || isFreeTierOptIn(c)) {
      const merged = { ...freeTierOptions, ...(isFreeTierOptIn(c) ? { allowExternalCall: true } : {}) };
      if (merged.env === undefined && env !== undefined) merged.env = env;
      if (merged.fetchImpl === undefined && fetchImpl !== undefined) merged.fetchImpl = fetchImpl;
      routeRes = await applyOptInFreeTierModel(res, merged);
    }
    const b = isObj(routeRes.body) ? routeRes.body : {};
    const sb = c.supabaseStore ?? supabaseStore ?? null;
    return {
      status: routeRes.status,
      ok: b.ok ?? res.status < 400,
      data: b.data ?? null,
      sources: Array.isArray(b.sources) ? b.sources : [],
      verification_status: b.verification_status ?? "NOT VERIFIED",
      execution_status: b.execution_status ?? "STRUCTURAL_OFFLINE",
      uncertainties: Array.isArray(b.uncertainties) ? b.uncertainties : [],
      requires_human_review: b.requires_human_review ?? true,
      ...(b.error ? { error: b.error } : {}),
      ...(b.fallback_execution_status ? { fallback_execution_status: b.fallback_execution_status } : {}),
      ...(b.error_code ? { error_code: b.error_code } : {}),
      ...(b.free_tier ? { free_tier: b.free_tier } : {}),
      bridge: {
        route,
        authenticated_user_id: userId || null,
        case_id: caseId || null,
        case_memory_bound: Boolean(c.caseMemory),
        supabase_store_available: Boolean(sb),
        case_memory_search_provided: c.caseMemorySearch !== undefined && c.caseMemorySearch !== null,
        allow_external_call: false,
        external_calls: 0,
      },
    };
  };
  handler.runtime = runtime;
  return handler;
}
