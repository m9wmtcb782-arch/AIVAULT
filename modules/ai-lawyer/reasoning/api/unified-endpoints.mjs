/**
 * 預留統一 API 介面（由 Bot 01 掛載至統一 API 入口）。
 * 本檔只提供與框架無關的處理函式：輸入為已解析的 JSON body，輸出為 { http_status, body }。
 * 不做任何驗證／授權判斷，也不呼叫任何外部服務；存取控制由 Bot 01 的入口負責。
 */
import { ENGINES } from "../engines/index.mjs";
import { runSixRoundDebate } from "../orchestrator/six-round-debate.mjs";
import { STATUS } from "../core/errors.mjs";
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";
import { createOfflineAdapter } from "../core/free-model-adapter.mjs";

export const LEGAL_API_ROUTES = Object.freeze([
  { method: "POST", path: "/api/legal/intake", engines: ["03-fact-investigation"] },
  { method: "POST", path: "/api/legal/case-analysis", engines: ["03-fact-investigation", "04-evidence-analysis", "05-legal-application", "06-proponent-advocacy"] },
  { method: "POST", path: "/api/legal/evidence", engines: ["04-evidence-analysis"] },
  { method: "POST", path: "/api/legal/opponent-analysis", engines: ["07-opponent-advocacy"], supports_six_round_debate: true },
  { method: "POST", path: "/api/legal/strategy", engines: ["09-procedure-limitation-risk", "10-settlement-negotiation"], supports_six_round_debate: true },
  { method: "POST", path: "/api/legal/documents", engines: ["11-legal-documents"] },
]);

const HTTP_BY_CODE = {
  INVALID_INPUT: 400,
  ADVERSE_FACT_SUPPRESSED: 400,
  CITATION_REQUIRED: 422,
  MISSING_LEGAL_SOURCE: 422,
  PAID_PROVIDER_FORBIDDEN: 403,
  FREE_QUOTA_EXHAUSTED: 429,
  ENGINE_EXECUTION_FAILED: 500,
};

function errorBody(endpoint, error) {
  return { http_status: HTTP_BY_CODE[error.code] || 500, body: { ok: false, endpoint, status: STATUS.BLOCKED, error } };
}

function execOf(data, mode) {
  if (data && data.execution_status) return data.execution_status;
  const rs = (data && (data.engine_results || (data.intake ? [data.intake] : []))) || [];
  if (rs.some((r) => r && r.execution_status === "MODEL_AVAILABLE")) return "MODEL_AVAILABLE";
  return mode === "STRUCTURAL_OFFLINE" ? "STRUCTURAL_OFFLINE" : "RULE_ONLY";
}

function envelope(endpoint, status, data, mode) {
  return {
    http_status: 200,
    body: {
      ok: true,
      endpoint,
      status,
      data,
      requires_human_review: true,
      not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      verification_mode: mode,
      execution_status: execOf(data, mode),
      ai_reasoning_performed: execOf(data, mode) === "MODEL_AVAILABLE",
    },
  };
}

async function runEngines(ids, caseInput, context) {
  const results = [];
  for (const id of ids) results.push(await ENGINES[id].run(caseInput, context));
  return results;
}

export async function handleLegalRequest(path, body, context = {}) {
  const route = LEGAL_API_ROUTES.find((r) => r.path === path);
  if (!route) {
    return { http_status: 404, body: { ok: false, endpoint: path, status: STATUS.BLOCKED, error: { code: "INVALID_INPUT", message: "未知的 API 路徑", details: {}, engine_id: null, paid_fallback_attempted: false } } };
  }
  const ctx = { ...context, modelAdapter: context.modelAdapter || createOfflineAdapter() };
  const mode = ctx.modelAdapter.verificationMode;
  if (!body || typeof body !== "object" || !body.case || typeof body.case !== "object") {
    return errorBody(path, { code: "INVALID_INPUT", message: "請求必須包含 case 物件", details: {}, engine_id: null, paid_fallback_attempted: false });
  }
  const caseInput = { ...body.case };
  if (body.options && body.options.document_type && !caseInput.requested_document_type) caseInput.requested_document_type = body.options.document_type;

  if (path === "/api/legal/intake") {
    const [r] = await runEngines(route.engines, caseInput, ctx);
    if (r.error) return errorBody(path, r.error);
    return envelope(path, r.status, { accepted: true, normalized_case: caseInput, intake: r }, mode);
  }

  if ((path === "/api/legal/opponent-analysis" || path === "/api/legal/strategy") && !(body.options && body.options.skip_debate === true)) {
    const debate = await runSixRoundDebate(caseInput, ctx);
    if (debate.error) return errorBody(path, debate.error);
    if (path === "/api/legal/opponent-analysis") {
      return envelope(path, debate.status, { opponent_round: debate.rounds[1], judge_review_round: debate.rounds[2], debate }, mode);
    }
    return envelope(path, debate.status, { strategy_round: debate.rounds[4], final_report: debate.final_report, debate }, mode);
  }

  const results = await runEngines(route.engines, caseInput, ctx);
  const failed = results.find((r) => r.error);
  if (failed) return errorBody(path, failed.error);
  const data = { engine_results: results };
  if (path === "/api/legal/documents") data.document = results[0].output.document;
  return envelope(path, STATUS.NOT_VERIFIED, data, mode);
}

export const handlers = Object.freeze(
  Object.fromEntries(LEGAL_API_ROUTES.map((r) => [r.path, (body, context) => handleLegalRequest(r.path, body, context)])),
);

// Wave 3：零網路 Router Handler（legal-research route 多路由分流用）
export { handleLegalRouterRequest, handleLegalRoute, resolveRouterRoute, buildCaseFromBody, ROUTER_ROUTES, ROUTER_ERROR_CODES, AI_DISCLOSURE } from "./router-handler.mjs";
export { SENTIMENT_ROUTE, VOICE_SESSION_ROUTE, ROUTER_ALL_ROUTES } from "./router-handler.mjs";
export { handleLegalApiRoute, DATA_LAYER_DELEGATED_ROUTES, UNIFIED_LEGAL_API_ROUTES_11, REASONING_ROUTES_8 } from "./router-handler.mjs";
