/**
 * Wave 11：免費層（groq_free / gemini_free）標準 HTTP 傳輸。
 *
 * - 零外部相依；預設不發出任何外部呼叫。
 * - 只允許 groq_free 與 gemini_free；其他或付費供應商回 PAID_PROVIDER_BLOCKED。
 * - buildFreeTierHttpRequest 只組請求，不做網路 I/O；apiKey 不會出現在任何回傳的紀錄或錯誤字串。
 * - 429 或額度耗盡：FREE_QUOTA_EXHAUSTED / MODEL_UNAVAILABLE / fallback RULE_ONLY，paid_fallback_attempted: false。
 * - 成功回應一律經過 validateModelRawResponse 檢查。
 */
import { validateModelRawResponse } from "../prompts/engine-prompt-packs.mjs";

export const FREE_TIER_HTTP_PROVIDERS = Object.freeze(["groq_free", "gemini_free"]);

const DEFAULT_MODELS = Object.freeze({ groq_free: "llama-3.1-8b-instant", gemini_free: "gemini-1.5-flash" });
const txt = (v) => (typeof v === "string" ? v.trim() : "");

function redact(value, apiKey) {
  const key = typeof apiKey === "string" ? apiKey : "";
  if (typeof value === "string") {
    let s = key ? value.split(key).join("[REDACTED]") : value;
    s = s.replace(/(Bearer\s+)[A-Za-z0-9._\-]+/g, "$1[REDACTED]").replace(/([?&]key=)[^&\s"]+/g, "$1[REDACTED]");
    return s;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, apiKey));
  if (value && typeof value === "object") {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = /^(authorization|x-goog-api-key|api[_-]?key)$/i.test(k) ? "[REDACTED]" : redact(v, apiKey);
    return o;
  }
  return value;
}

export function sanitizeFreeTierLog(value, apiKey) {
  return redact(value, apiKey);
}

function blocked(provider) {
  return {
    ok: false,
    provider: typeof provider === "string" ? provider : null,
    error_code: "PAID_PROVIDER_BLOCKED",
    error: "只允許免費層供應商 groq_free / gemini_free；其他或付費供應商一律拒絕。",
    execution_status: "STRUCTURAL_OFFLINE",
    fallback_execution_status: "RULE_ONLY",
    paid_fallback_attempted: false,
    external_calls: 0,
  };
}

function promptParts(promptPack) {
  const p = promptPack && typeof promptPack === "object" ? promptPack : {};
  const system = txt(p.system_prompt) || txt(p.system);
  const user = txt(p.user_prompt) || txt(p.prompt) || (typeof promptPack === "string" ? promptPack : "");
  return { system, user };
}

/** 純請求建構：回傳 { url, method, headers, body }，不做網路 I/O。 */
export function buildFreeTierHttpRequest({ provider, model, promptPack, apiKey, options = {} } = {}) {
  if (!FREE_TIER_HTTP_PROVIDERS.includes(provider)) return blocked(provider);
  const m = txt(model) || DEFAULT_MODELS[provider];
  const { system, user } = promptParts(promptPack);
  const key = typeof apiKey === "string" ? apiKey : "";
  const maxTokens = Number.isInteger(options.max_tokens) && options.max_tokens > 0 ? options.max_tokens : undefined;
  let req;
  if (provider === "groq_free") {
    const messages = [];
    if (system) messages.push({ role: "system", content: system });
    messages.push({ role: "user", content: user });
    const payload = { model: m, messages, response_format: { type: "json_object" } };
    if (maxTokens) payload.max_tokens = maxTokens;
    req = {
      url: "https://api.groq.com/openai/v1/chat/completions",
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify(payload),
    };
  } else {
    const payload = {
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { responseMimeType: "application/json", ...(maxTokens ? { maxOutputTokens: maxTokens } : {}) },
    };
    if (system) payload.systemInstruction = { parts: [{ text: system }] };
    req = {
      url: "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(m) + ":generateContent",
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(payload),
    };
  }
  return {
    ok: true,
    provider,
    model: m,
    ...req,
    sanitized: { url: req.url, method: req.method, headers: redact(req.headers, key), body: req.body },
    api_key_in_url: false,
  };
}

function parseBody(b) {
  if (b && typeof b === "object") return b;
  if (typeof b === "string") { try { return JSON.parse(b); } catch { return { raw_text: b }; } }
  return {};
}

function quotaSignal(status, body) {
  if (status === 429) return true;
  const s = JSON.stringify(body || {}).toLowerCase();
  return /resource_exhausted|quota|rate.?limit|insufficient_quota/.test(s) && status >= 400;
}

/** 純回應解析。 */
export function parseFreeTierHttpResponse(provider, status, responseBody) {
  if (!FREE_TIER_HTTP_PROVIDERS.includes(provider)) return blocked(provider);
  const body = parseBody(responseBody);
  if (quotaSignal(Number(status), body)) {
    return { ok: false, provider, http_status: status, error_code: "FREE_QUOTA_EXHAUSTED", execution_status: "MODEL_UNAVAILABLE", fallback_execution_status: "RULE_ONLY", paid_fallback_attempted: false, text: null };
  }
  if (Number(status) < 200 || Number(status) >= 300) {
    return { ok: false, provider, http_status: status, error_code: "FREE_PROVIDER_HTTP_ERROR", execution_status: "MODEL_UNAVAILABLE", fallback_execution_status: "RULE_ONLY", paid_fallback_attempted: false, text: null };
  }
  let text = null;
  if (provider === "groq_free") text = body?.choices?.[0]?.message?.content ?? null;
  else text = body?.candidates?.[0]?.content?.parts?.map((p) => p?.text ?? "").join("") || null;
  if (typeof text !== "string" || !text.trim()) {
    return { ok: false, provider, http_status: status, error_code: "FREE_PROVIDER_EMPTY_RESPONSE", execution_status: "MODEL_UNAVAILABLE", fallback_execution_status: "RULE_ONLY", paid_fallback_attempted: false, text: null };
  }
  return { ok: true, provider, http_status: status, text };
}

function offline(provider, reason) {
  return {
    ok: false,
    provider,
    offline_reason: reason,
    execution_status: "STRUCTURAL_OFFLINE",
    fallback_execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    external_calls: 0,
    paid_fallback_attempted: false,
    requires_human_review: true,
    verification_status: "REQUIRES REVIEW",
  };
}

/**
 * @param {object} cfg { provider, fetchImpl, allowExternalCall, apiKey, model, options }
 */
export function createFreeTierHttpTransport(cfg = {}) {
  const provider = cfg.provider;
  const apiKey = typeof cfg.apiKey === "string" ? cfg.apiKey : "";

  async function execute(engineId, promptPack, callOptions = {}) {
    if (!FREE_TIER_HTTP_PROVIDERS.includes(provider)) return blocked(provider);
    const allow = (callOptions.allowExternalCall ?? cfg.allowExternalCall) === true;
    if (!allow) return offline(provider, "EXTERNAL_CALL_NOT_ALLOWED");
    if (typeof cfg.fetchImpl !== "function") return offline(provider, "FETCH_IMPL_NOT_PROVIDED");
    if (!apiKey) return offline(provider, "API_KEY_NOT_PROVIDED");
    const req = buildFreeTierHttpRequest({ provider, model: callOptions.model || cfg.model, promptPack, apiKey, options: { ...(cfg.options || {}), ...callOptions } });
    let status;
    let bodyText;
    let calls = 0;
    try {
      calls = 1;
      const res = await cfg.fetchImpl(req.url, { method: req.method, headers: req.headers, body: req.body });
      status = res && typeof res.status === "number" ? res.status : 0;
      bodyText = res && typeof res.text === "function" ? await res.text() : res && res.body !== undefined ? res.body : res;
    } catch (e) {
      return redact({ ok: false, provider, error_code: "FREE_PROVIDER_REQUEST_FAILED", error: String(e && e.message ? e.message : e), execution_status: "MODEL_UNAVAILABLE", fallback_execution_status: "RULE_ONLY", paid_fallback_attempted: false, external_calls: calls, requires_human_review: true }, apiKey);
    }
    const parsed = parseFreeTierHttpResponse(provider, status, bodyText);
    if (!parsed.ok) return { ...parsed, external_calls: calls, ai_reasoning_performed: false, requires_human_review: true, verification_status: "REQUIRES REVIEW" };
    const v = validateModelRawResponse(engineId, parsed.text, callOptions.validator_options || {});
    const base = { provider, engine_id: engineId, http_status: status, external_calls: calls, paid_fallback_attempted: false, requires_human_review: true, ai_reasoning_performed: false };
    if (!v.valid) {
      return redact({ ...base, ok: false, model_text: parsed.text, validation: v, violations: v.violations, execution_status: "REQUIRES_REVIEW", fallback_execution_status: "RULE_ONLY", verification_status: v.verification_status === "REJECTED" ? "REJECTED" : "REQUIRES REVIEW" }, apiKey);
    }
    return redact({ ...base, ok: true, model_output: v.parsed, validation: v, violations: [], execution_status: "REQUIRES_REVIEW", model_output_status: "VALIDATED_PENDING_HUMAN_REVIEW", verification_status: "REQUIRES REVIEW" }, apiKey);
  }

  return { provider, execute, executeFreeTierEngineCall: execute };
}

/** 一次性呼叫。input: { engineId, promptPack, callOptions }；cfg 同 createFreeTierHttpTransport。 */
export async function executeFreeTierEngineCall(cfg = {}, input = {}) {
  const t = createFreeTierHttpTransport(cfg);
  return t.execute(input.engineId ?? input.engine_id ?? null, input.promptPack ?? input.prompt_pack ?? {}, input.callOptions || {});
}
