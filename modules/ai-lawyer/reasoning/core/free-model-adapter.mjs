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
