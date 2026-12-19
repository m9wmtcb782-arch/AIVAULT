/**
 * AIVAULT AI LAWYER — Bot 03 推理工程：標準化錯誤。
 * 零外部相依；Node.js 與 Deno / Edge 皆可載入。
 */

export const ERROR_CODES = Object.freeze({
  INVALID_INPUT: "INVALID_INPUT",
  FREE_QUOTA_EXHAUSTED: "FREE_QUOTA_EXHAUSTED",
  MISSING_LEGAL_SOURCE: "MISSING_LEGAL_SOURCE",
  CITATION_REQUIRED: "CITATION_REQUIRED",
  ENGINE_EXECUTION_FAILED: "ENGINE_EXECUTION_FAILED",
  HUMAN_REVIEW_REQUIRED: "HUMAN_REVIEW_REQUIRED",
  ADVERSE_FACT_SUPPRESSED: "ADVERSE_FACT_SUPPRESSED",
  PAID_PROVIDER_FORBIDDEN: "PAID_PROVIDER_FORBIDDEN",
});

export const STATUS = Object.freeze({
  CONFIRMED: "CONFIRMED",
  NOT_VERIFIED: "NOT VERIFIED",
  REQUIRES_TEST: "REQUIRES TEST",
  BLOCKED: "BLOCKED",
});

export class LegalReasoningError extends Error {
  /**
   * @param {string} code  ERROR_CODES 之一
   * @param {string} message
   * @param {object} [details]
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = "LegalReasoningError";
    this.code = Object.values(ERROR_CODES).includes(code) ? code : ERROR_CODES.ENGINE_EXECUTION_FAILED;
    this.details = details && typeof details === "object" ? details : {};
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      details: this.details,
      paid_fallback_attempted: false,
    };
  }
}

export function isLegalReasoningError(err) {
  return !!err && (err instanceof LegalReasoningError || err.name === "LegalReasoningError");
}

/**
 * 免費額度耗盡：一律以 FREE_QUOTA_EXHAUSTED 明確失敗。
 * 本模組不提供、也不允許任何付費 API 的備援路徑。
 */
export function freeQuotaExhausted(details = {}) {
  return new LegalReasoningError(
    ERROR_CODES.FREE_QUOTA_EXHAUSTED,
    "免費模型額度已用完；依規定明確回報額度不足，不得靜默切換付費 API。",
    { ...details, paid_fallback_attempted: false },
  );
}

export function toEngineError(err, engineId = null) {
  if (isLegalReasoningError(err)) {
    return { code: err.code, message: err.message, details: err.details, engine_id: engineId, paid_fallback_attempted: false };
  }
  return {
    code: ERROR_CODES.ENGINE_EXECUTION_FAILED,
    message: err && err.message ? String(err.message) : "引擎執行失敗",
    details: {},
    engine_id: engineId,
    paid_fallback_attempted: false,
  };
}
