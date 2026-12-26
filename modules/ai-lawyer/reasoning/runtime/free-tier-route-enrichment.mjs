/**
 * Wave 21（階段 2 方案 A）：選擇性啟用的免費層模型路徑。
 *
 * - 預設完全離線：未明確設定 allowExternalCall: true 或 enableFreeTierModel: true 時，原樣回傳規則結果，0 次外部呼叫。
 * - 啟用時先經 inspectReasoningProductionConfig(env) 檢查：只允許 GROQ_API_KEY（groq_free）與 GEMINI_API_KEY（gemini_free）；
 *   付費或特權金鑰一律 IGNORED_PAID_KEY_NEVER_CALLED，paid_fallback_allowed: false。
 * - 只透過注入的 fetchImpl 呼叫 providers/free-tier-http-transport.mjs；本模組不直接發出網路請求，也不讀取環境變數。
 * - 模型輸出一律經 validateModelRawResponse（由 transport 內部執行）；成功時 execution_status: "REQUIRES_REVIEW"。
 * - 429／額度耗盡／上游錯誤／逾時／輸出未通過驗證：保留原本確定性規則結果，HTTP 200，附 MODEL_UNAVAILABLE 與 RULE_ONLY 降級欄位。
 * - 回傳內容絕不包含任何金鑰原值。
 */
import { inspectReasoningProductionConfig } from "../runtime/production-readiness-guard.mjs";
import { createFreeTierHttpTransport } from "../providers/free-tier-http-transport.mjs";
import { buildEnginePromptPack } from "../prompts/engine-prompt-packs.mjs";

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

export const FREE_TIER_PROVIDER_ORDER = Object.freeze(["groq_free", "gemini_free"]);
const ENV_BY_PROVIDER = Object.freeze({ groq_free: "GROQ_API_KEY", gemini_free: "GEMINI_API_KEY" });

const ROUTE_ENGINE = Object.freeze({
  intake: "03-fact-investigation",
  "case-analysis": "05-legal-application",
  evidence: "04-evidence-analysis",
  "opponent-analysis": "07-opponent-advocacy",
  strategy: "12-integrated-strategy-review",
  documents: "11-legal-documents",
  "voice-session": "03-fact-investigation",
  sentiment: "08-court-perspective",
});

export function isFreeTierOptIn(options = {}) {
  const o = isObj(options) ? options : {};
  return o.allowExternalCall === true || o.enableFreeTierModel === true;
}

function engineForRoute(route, options) {
  const forced = txt(options.engineId) || txt(options.engine_id);
  return forced || ROUTE_ENGINE[route] || "12-integrated-strategy-review";
}

function promptInputFrom(routeResult, options) {
  if (isObj(options.promptInput)) return options.promptInput;
  const body = isObj(routeResult.body) ? routeResult.body : {};
  const data = isObj(body.data) ? body.data : {};
  const normalized = isObj(data.normalized_case) ? data.normalized_case : null;
  return {
    route: body.route ?? null,
    jurisdiction: body.jurisdiction ?? "TW",
    case_summary: normalized ? normalized.case_summary ?? null : null,
    rule_execution_status: body.execution_status ?? null,
    adverse_facts: Array.isArray(body.adverse_facts) ? body.adverse_facts : [],
  };
}

function collectSecretValues(env) {
  const out = [];
  if (!isObj(env)) return out;
  for (const v of Object.values(env)) if (typeof v === "string" && v.trim().length >= 6) out.push(v.trim());
  return out;
}

/** 深度清除任何環境變數原值（防禦性；transport 本身也會遮蔽）。 */
export function scrubSecretValues(value, secrets) {
  if (!secrets.length) return value;
  if (typeof value === "string") {
    let s = value;
    for (const k of secrets) if (k && s.includes(k)) s = s.split(k).join("[REDACTED]");
    return s;
  }
  if (Array.isArray(value)) return value.map((v) => scrubSecretValues(v, secrets));
  if (isObj(value)) {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = scrubSecretValues(v, secrets);
    return o;
  }
  return value;
}

function withFreeTier(routeResult, freeTier, patch = {}) {
  const body = isObj(routeResult.body) ? routeResult.body : {};
  return { ...routeResult, body: { ...body, ...patch, free_tier: freeTier } };
}

/**
 * @param {{status:number, body:object}} routeResult 規則路由結果（{ status, body }）
 * @param {object} options { allowExternalCall?, enableFreeTierModel?, env?, fetchImpl?, engineId?, promptInput?, model?, timeoutMs? }
 */
export async function applyOptInFreeTierModel(routeResult, options = {}) {
  const o = isObj(options) ? options : {};
  const base = routeResult && typeof routeResult === "object" ? routeResult : { status: 500, body: {} };
  if (!isFreeTierOptIn(o)) return base;
  const env = isObj(o.env) ? o.env : {};
  const secrets = collectSecretValues(env);
  const config = inspectReasoningProductionConfig(env);
  const body = isObj(base.body) ? base.body : {};
  const ruleStatus = txt(body.execution_status) || "STRUCTURAL_OFFLINE";
  const common = {
    opt_in: true,
    production_config: config,
    paid_fallback_allowed: false,
    zero_cost_enforced: true,
    rule_execution_status: ruleStatus,
    attempts: [],
  };

  // 規則路由本身失敗（400／401／403…）時不呼叫模型。
  if (!(base.status >= 200 && base.status < 300) || body.ok === false) {
    return scrubSecretValues(withFreeTier(base, { ...common, attempted: false, external_calls: 0, skip_reason: "RULE_ROUTE_NOT_SUCCESSFUL", execution_status: ruleStatus }), secrets);
  }

  const providers = FREE_TIER_PROVIDER_ORDER.filter((p) => config.available_free_providers.includes(p));
  if (!providers.length) {
    return scrubSecretValues(withFreeTier(base, {
      ...common,
      attempted: false,
      external_calls: 0,
      skip_reason: "NO_FREE_TIER_KEY",
      execution_status: ruleStatus,
      fallback_execution_status: "RULE_ONLY",
    }), secrets);
  }
  if (typeof o.fetchImpl !== "function") {
    return scrubSecretValues(withFreeTier(base, {
      ...common,
      attempted: false,
      external_calls: 0,
      skip_reason: "FETCH_IMPL_NOT_PROVIDED",
      execution_status: ruleStatus,
      fallback_execution_status: "RULE_ONLY",
    }), secrets);
  }

  const route = txt(body.route);
  const engineId = engineForRoute(route, o);
  const pack = buildEnginePromptPack(engineId, promptInputFrom(base, o));
  const attempts = [];
  let externalCalls = 0;
  let lastFailure = null;

  for (const provider of providers) {
    const apiKey = txt(env[ENV_BY_PROVIDER[provider]]);
    const transport = createFreeTierHttpTransport({ provider, apiKey, fetchImpl: o.fetchImpl, allowExternalCall: true, model: o.model });
    let out;
    try {
      out = await transport.execute(engineId, pack, {});
    } catch (e) {
      out = { ok: false, provider, error_code: "FREE_PROVIDER_REQUEST_FAILED", execution_status: "MODEL_UNAVAILABLE", fallback_execution_status: "RULE_ONLY", external_calls: 1 };
    }
    externalCalls += Number(out && out.external_calls) || 0;
    if (out && out.ok === true) {
      attempts.push({ provider, ok: true, http_status: out.http_status ?? null });
      const patched = withFreeTier(base, {
        ...common,
        attempted: true,
        provider,
        engine_id: engineId,
        external_calls: externalCalls,
        attempts,
        model_output: out.model_output ?? null,
        model_output_status: out.model_output_status ?? "VALIDATED_PENDING_HUMAN_REVIEW",
        execution_status: "REQUIRES_REVIEW",
        verification_status: "REQUIRES REVIEW",
        ai_reasoning_performed: true,
        requires_human_review: true,
      }, {
        execution_status: "REQUIRES_REVIEW",
        verification_status: "REQUIRES REVIEW",
        requires_human_review: true,
        ai_reasoning_performed: true,
        network_calls_performed: externalCalls,
      });
      return scrubSecretValues({ status: 200, ...patched, status: 200 }, secrets);
    }
    const invalid = Boolean(out && out.execution_status === "REQUIRES_REVIEW");
    const code = (out && (out.error_code || out.offline_reason)) || (invalid ? "MODEL_OUTPUT_VALIDATION_FAILED" : "FREE_PROVIDER_REQUEST_FAILED");
    attempts.push({ provider, ok: false, http_status: out && out.http_status !== undefined ? out.http_status : null, error_code: code });
    lastFailure = { code, out };
    // 輸出未通過驗證：不再換供應商，直接降級並標記需覆核。
    if (out && out.execution_status === "REQUIRES_REVIEW") break;
  }

  const failureCode = lastFailure ? lastFailure.code : "FREE_PROVIDER_REQUEST_FAILED";
  const invalidOutput = lastFailure && lastFailure.out && lastFailure.out.execution_status === "REQUIRES_REVIEW";
  const degradedStatus = invalidOutput ? "REQUIRES_REVIEW" : "MODEL_UNAVAILABLE";
  const patched = withFreeTier(base, {
    ...common,
    attempted: true,
    external_calls: externalCalls,
    attempts,
    error_code: failureCode,
    execution_status: degradedStatus,
    fallback_execution_status: "RULE_ONLY",
    degraded_to_rule_payload: true,
    ai_reasoning_performed: false,
    requires_human_review: true,
    ...(invalidOutput && lastFailure.out.violations ? { violations: lastFailure.out.violations } : {}),
  }, {
    execution_status: degradedStatus,
    fallback_execution_status: "RULE_ONLY",
    error_code: failureCode,
    requires_human_review: true,
    ai_reasoning_performed: false,
    network_calls_performed: externalCalls,
  });
  // 降級時保留原本確定性規則結果，HTTP 200，讓前台永遠拿得到可用結果。
  return scrubSecretValues({ ...patched, status: 200 }, secrets);
}
