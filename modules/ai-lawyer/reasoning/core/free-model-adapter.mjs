/**
 * 與供應商無關的「免費模型」轉接介面。
 *
 * - 不寫死任何 AI 供應商、不讀取也不保存任何金鑰。實際呼叫由整合者（Bot 01）注入
 *   invokeFree(request)，可包裝第一基地既有的免費模型通道，例如
 *   supabase/functions/ai-gateway（自動順序僅用免費 gemini/groq；付費 grok 需
 *   PAID_API_ALLOW 明確授權）。本模組本身不發出任何網路請求。
 * - 免費額度耗盡時一律丟出 FREE_QUOTA_EXHAUSTED；沒有任何付費備援路徑。
 * - 離線結構模式（預設）：不呼叫任何模型，回傳內容明確標記
 *   verification_mode: "STRUCTURAL_OFFLINE"，只用於單元測試與結構驗證，
 *   不代表模型推理結果，也不代表真實法律資料。
 */
import { LegalReasoningError, ERROR_CODES, freeQuotaExhausted } from "./errors.mjs";
import { executionStatusFromModel } from "./execution-status.mjs";

export const VERIFICATION_MODES = Object.freeze({
  STRUCTURAL_OFFLINE: "STRUCTURAL_OFFLINE",
  FREE_MODEL_LIVE: "FREE_MODEL_LIVE",
});

/** 第一基地既有、可重用的免費模型通道（僅供文件與整合參考；本模組不直接呼叫）。 */
export const BASE1_FREE_MODEL_PATHS = Object.freeze([
  {
    path: "supabase/functions/ai-gateway/index.ts",
    note: "共用 AI 閘道；自動供應商順序僅使用免費 gemini/groq，付費 grok 需明確要求且 PAID_API_ALLOW 含 gateway_grok_explicit。具配額事件紀錄（daily_quota / 429）。",
  },
  {
    path: "supabase/functions/dark-star-ebook-ingest/smallmodel.ts",
    note: "後台協作池小模型（HF Space 池模式），失敗回 null。屬暗星協作池，僅可唯讀參考，不得修改。",
  },
]);

const PAID_PROVIDER_HINTS = ["grok", "xai", "openai", "gpt", "anthropic", "claude", "elevenlabs", "magic_hour", "fish"];

const QUOTA_PATTERNS = [
  /quota/i,
  /resource_exhausted/i,
  /rate[ _-]?limit/i,
  /insufficient_quota/i,
  /免費額度/,
  /額度(不足|用完|耗盡)/,
];

/** 判斷轉接結果是否代表免費額度耗盡。 */
export function isQuotaExhaustedSignal(result) {
  if (!result || typeof result !== "object") return false;
  if (result.quota_exhausted === true) return true;
  if (Number(result.status) === 429 || Number(result.http_status) === 429) return true;
  const text = [result.error, result.code, result.failure_type, result.message]
    .filter((x) => typeof x === "string")
    .join(" ");
  return QUOTA_PATTERNS.some((re) => re.test(text));
}

function assertNotPaid(provider) {
  if (!provider) return;
  const p = String(provider).toLowerCase();
  if (PAID_PROVIDER_HINTS.some((h) => p.includes(h))) {
    throw new LegalReasoningError(
      ERROR_CODES.PAID_PROVIDER_FORBIDDEN,
      "AI LAWYER 推理引擎只允許免費模型；拒絕付費供應商：" + p,
      { paid_fallback_attempted: false },
    );
  }
}

export class FreeModelAdapter {
  /**
   * @param {object} [options]
   * @param {"STRUCTURAL_OFFLINE"|"FREE_MODEL_LIVE"} [options.mode]
   * @param {(request: object) => Promise<object>} [options.invokeFree] 由整合者注入的免費模型呼叫
   * @param {string} [options.providerLabel] 僅作紀錄用的標籤（不得是付費供應商）
   */
  constructor(options = {}) {
    this.mode = options.mode || VERIFICATION_MODES.STRUCTURAL_OFFLINE;
    if (!Object.values(VERIFICATION_MODES).includes(this.mode)) {
      throw new LegalReasoningError(ERROR_CODES.INVALID_INPUT, "未知的 verification mode：" + this.mode);
    }
    assertNotPaid(options.providerLabel);
    this.providerLabel = options.providerLabel || null;
    this.invokeFree = typeof options.invokeFree === "function" ? options.invokeFree : null;
    this.calls = 0;
  }

  get verificationMode() {
    return this.mode;
  }

  /**
   * @returns {Promise<{ok: boolean, text: string|null, verification_mode: string, quota: object}>}
   */
  async generate(request = {}) {
    assertNotPaid(request.provider);
    if (request.allow_paid_fallback === true) {
      throw new LegalReasoningError(ERROR_CODES.PAID_PROVIDER_FORBIDDEN, "不允許要求付費備援", { paid_fallback_attempted: false });
    }
    if (this.mode === VERIFICATION_MODES.STRUCTURAL_OFFLINE) {
      return {
        ok: true,
        text: null,
        verification_mode: VERIFICATION_MODES.STRUCTURAL_OFFLINE,
        note: "離線結構模式：未呼叫任何模型；輸出僅為確定性結構分析，不是模型推理，也不是真實法律資料。",
        quota: { state: "NOT_APPLICABLE_OFFLINE", paid_fallback_attempted: false },
        execution_status: "STRUCTURAL_OFFLINE",
        ai_reasoning_performed: false,
      };
    }
    if (!this.invokeFree) {
      throw new LegalReasoningError(ERROR_CODES.ENGINE_EXECUTION_FAILED, "FREE_MODEL_LIVE 模式需要注入 invokeFree");
    }
    this.calls += 1;
    let result;
    try {
      result = await this.invokeFree({ ...request, free_only: true });
    } catch (err) {
      if (isQuotaExhaustedSignal({ error: err && err.message, status: err && err.status })) {
        throw freeQuotaExhausted({ provider: this.providerLabel, execution_status: "MODEL_UNAVAILABLE" });
      }
      throw new LegalReasoningError(ERROR_CODES.ENGINE_EXECUTION_FAILED, "免費模型呼叫失敗：" + (err && err.message), {
        paid_fallback_attempted: false,
      });
    }
    if (isQuotaExhaustedSignal(result)) {
      throw freeQuotaExhausted({
        provider: this.providerLabel,
        signal: (result && (result.failure_type || result.code || result.status)) || null,
        execution_status: "MODEL_UNAVAILABLE",
      });
    }
    if (result && result.success === false) {
      throw new LegalReasoningError(ERROR_CODES.ENGINE_EXECUTION_FAILED, "免費模型回傳失敗：" + (result.error || "unknown"), {
        paid_fallback_attempted: false,
      });
    }
    const text = result && typeof result.text === "string" ? result.text : result && typeof result.answer === "string" ? result.answer : null;
    return {
      ok: true,
      text,
      verification_mode: VERIFICATION_MODES.FREE_MODEL_LIVE,
      quota: { state: "AVAILABLE_OR_UNKNOWN", paid_fallback_attempted: false },
      execution_status: executionStatusFromModel({ verification_mode: VERIFICATION_MODES.FREE_MODEL_LIVE, text }),
      ai_reasoning_performed: typeof text === "string" && text.trim().length > 0,
    };
  }
}

export function createOfflineAdapter() {
  return new FreeModelAdapter({ mode: VERIFICATION_MODES.STRUCTURAL_OFFLINE });
}

/**
 * 免費層供應商轉接介面（預留）：groq_free、gemini_free。
 *
 * - 只定義設定／請求／回應契約；不含任何端點網址、金鑰或網路程式碼。
 * - 絕不自動發出外部呼叫：必須同時有「注入的 transport」與「allowExternalCall: true」。
 *   預設 allowExternalCall: false，任何對外呼叫都會被擋下，回傳 STRUCTURAL_OFFLINE。
 * - 缺少 transport、被限流、額度耗盡或 transport 失敗時，安全退回
 *   MODEL_UNAVAILABLE / RULE_ONLY / STRUCTURAL_OFFLINE，不會改用付費服務。
 */
export const FREE_TIER_PROVIDERS = Object.freeze({
  groq_free: Object.freeze({
    id: "groq_free",
    tier: "FREE",
    request_contract: Object.freeze({ prompt: "string", system: "string?", max_tokens: "integer?", response_format: "text|json" }),
    response_contract: Object.freeze({ text: "string|null", status: "integer?", quota_exhausted: "boolean?" }),
    note: "僅限免費層；金鑰由整合端在 transport 內部處理，本模組不讀取也不保存。",
  }),
  gemini_free: Object.freeze({
    id: "gemini_free",
    tier: "FREE",
    request_contract: Object.freeze({ prompt: "string", system: "string?", max_tokens: "integer?", response_format: "text|json" }),
    response_contract: Object.freeze({ text: "string|null", status: "integer?", quota_exhausted: "boolean?" }),
    note: "僅限免費層；金鑰由整合端在 transport 內部處理，本模組不讀取也不保存。",
  }),
});

export class FreeTierProviderAdapter {
  /**
   * @param {object} options
   * @param {"groq_free"|"gemini_free"} options.provider
   * @param {(req: object) => Promise<object>} [options.transport] 由整合端注入的傳輸函式
   * @param {boolean} [options.allowExternalCall=false] 明確同意才允許呼叫 transport
   * @param {"RULE_ONLY"|"STRUCTURAL_OFFLINE"} [options.fallback="RULE_ONLY"] 模型不可用時的退回狀態
   */
  constructor(options = {}) {
    const cfg = FREE_TIER_PROVIDERS[options.provider];
    if (!cfg) throw new LegalReasoningError(ERROR_CODES.INVALID_INPUT, "只允許免費層供應商 groq_free / gemini_free：" + options.provider);
    this.provider = cfg.id;
    this.config = cfg;
    this.transport = typeof options.transport === "function" ? options.transport : null;
    this.allowExternalCall = options.allowExternalCall === true;
    this.fallback = options.fallback === "STRUCTURAL_OFFLINE" ? "STRUCTURAL_OFFLINE" : "RULE_ONLY";
    this.transportCalls = 0;
  }

  get verificationMode() {
    return this.transportCalls > 0 ? VERIFICATION_MODES.FREE_MODEL_LIVE : VERIFICATION_MODES.STRUCTURAL_OFFLINE;
  }

  unavailable(reason, extra = {}) {
    return {
      ok: false,
      text: null,
      provider: this.provider,
      reason,
      model_execution_status: "MODEL_UNAVAILABLE",
      execution_status: this.fallback,
      ai_reasoning_performed: false,
      verification_mode: VERIFICATION_MODES.STRUCTURAL_OFFLINE,
      paid_fallback_attempted: false,
      external_call_performed: false,
      ...extra,
    };
  }

  async generate(request = {}) {
    if (request.allow_paid_fallback === true) {
      throw new LegalReasoningError(ERROR_CODES.PAID_PROVIDER_FORBIDDEN, "不允許要求付費備援", { paid_fallback_attempted: false });
    }
    if (!this.allowExternalCall) return this.unavailable("EXTERNAL_CALL_NOT_ALLOWED", { execution_status: "STRUCTURAL_OFFLINE", model_execution_status: "MODEL_UNAVAILABLE" });
    if (!this.transport) return this.unavailable("TRANSPORT_MISSING");
    this.transportCalls += 1;
    let res;
    try {
      res = await this.transport({ provider: this.provider, tier: "FREE", free_only: true, prompt: request.prompt ?? "", system: request.system ?? null, response_format: request.response_format || "text" });
    } catch (err) {
      const quota = isQuotaExhaustedSignal({ error: err && err.message, status: err && err.status });
      return this.unavailable(quota ? "FREE_QUOTA_EXHAUSTED" : "TRANSPORT_FAILED", { external_call_performed: true, error_code: quota ? "FREE_QUOTA_EXHAUSTED" : "ENGINE_EXECUTION_FAILED" });
    }
    if (isQuotaExhaustedSignal(res)) return this.unavailable("FREE_QUOTA_EXHAUSTED", { external_call_performed: true, error_code: "FREE_QUOTA_EXHAUSTED" });
    if (res && res.success === false) return this.unavailable("PROVIDER_FAILED", { external_call_performed: true });
    const text = res && typeof res.text === "string" ? res.text : null;
    if (!text || !text.trim()) return this.unavailable("EMPTY_RESPONSE", { external_call_performed: true });
    return {
      ok: true,
      text,
      provider: this.provider,
      execution_status: "MODEL_AVAILABLE",
      model_execution_status: "MODEL_AVAILABLE",
      ai_reasoning_performed: true,
      verification_mode: VERIFICATION_MODES.FREE_MODEL_LIVE,
      paid_fallback_attempted: false,
      external_call_performed: true,
    };
  }
}
