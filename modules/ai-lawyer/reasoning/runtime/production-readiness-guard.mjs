/**
 * Wave 17：Edge Function 啟動前的正式環境設定安全檢查。
 * 純函式、無狀態、不連網、不會拋錯。只看環境變數「名稱」與是否有非空白值，絕不讀出、回傳或記錄任何金鑰內容。
 * 只允許免費層金鑰 GROQ_API_KEY（groq_free）與 GEMINI_API_KEY（gemini_free）；其他 AI／模型／語音金鑰一律忽略，永不呼叫。
 */

export const FREE_TIER_ENV_KEYS = Object.freeze({ GROQ_API_KEY: "groq_free", GEMINI_API_KEY: "gemini_free" });

export const KNOWN_PAID_OR_NON_FREE_ENV_KEYS = Object.freeze([
  "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CLAUDE_API_KEY", "XAI_API_KEY", "DEEPSEEK_API_KEY", "COHERE_API_KEY",
  "MISTRAL_API_KEY", "AZURE_OPENAI_API_KEY", "ELEVENLABS_API_KEY", "FISH_API_KEY", "PERPLEXITY_API_KEY",
  "TOGETHER_API_KEY", "OPENROUTER_API_KEY",
  // Wave 20：付費模型、影音生成與高權限資料庫金鑰，一律忽略且永不呼叫。
  "GROK_API_KEY", "KLING_API_KEY", "SUPABASE_SERVICE_ROLE_KEY",
]);

const PAID_PATTERN = /(OPENAI|ANTHROPIC|CLAUDE|XAI|GROK|KLING|SERVICE_ROLE|DEEPSEEK|COHERE|MISTRAL|ELEVENLABS|FISH|PERPLEXITY|OPENROUTER|PAID).*KEY/i;

function present(v) {
  if (typeof v === "string") return v.trim().length > 0;
  return false;
}

export function inspectReasoningProductionConfig(env = {}) {
  const safeEnv = env && typeof env === "object" && !Array.isArray(env) ? env : {};
  let names = [];
  try { names = Object.keys(safeEnv); } catch { names = []; }
  const available = [];
  const ignored = [];
  for (const name of names) {
    let value;
    try { value = safeEnv[name]; } catch { value = undefined; }
    if (!present(value)) continue;
    if (Object.prototype.hasOwnProperty.call(FREE_TIER_ENV_KEYS, name)) {
      available.push(FREE_TIER_ENV_KEYS[name]);
      continue;
    }
    if (KNOWN_PAID_OR_NON_FREE_ENV_KEYS.includes(name) || PAID_PATTERN.test(name)) {
      ignored.push({ env_name: name, status: "IGNORED_PAID_KEY_NEVER_CALLED", external_calls_allowed: false });
    }
  }
  const order = ["groq_free", "gemini_free"];
  const available_free_providers = order.filter((p) => available.includes(p));
  const freeReady = available_free_providers.length > 0;
  return {
    startup_mode: freeReady ? "FREE_TIER_READY" : "STRUCTURAL_OFFLINE",
    execution_status: "RULE_ONLY",
    fallback_execution_status: "STRUCTURAL_OFFLINE",
    available_free_providers,
    ignored_paid_keys: ignored,
    ignored_paid_key_count: ignored.length,
    paid_fallback_allowed: false,
    zero_cost_enforced: true,
    external_calls: 0,
    external_call_requires_explicit_allow: true,
    crash_safe: true,
    ready_for_offline_reasoning: true,
    contains_raw_secrets: false,
    verification_status: "REQUIRES REVIEW",
    notice: "只檢查環境變數名稱是否存在；不讀取、不回傳任何金鑰內容。付費或未列入允許清單的金鑰一律忽略且永不呼叫。免費層模型只有在單次呼叫明確設定 allowExternalCall: true 時才會使用。",
  };
}
