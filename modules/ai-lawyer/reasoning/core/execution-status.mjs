/**
 * 藍圖第 13 章執行狀態。
 *
 * STRUCTURAL_OFFLINE：只代表離線結構流程（規則式、確定性），絕不能冒充真實 AI 推理。
 * RULE_ONLY：規則式分析，未使用模型。
 * MODEL_AVAILABLE：免費模型成功回應。
 * MODEL_UNAVAILABLE：免費模型不可用或額度耗盡（不得改用付費模型）。
 * REQUIRES_REVIEW：執行結果需要人工覆核才能使用。
 */
import { EXECUTION_STATUSES } from "./blueprint-contract.mjs";

export { EXECUTION_STATUSES };

export const STRUCTURAL_OFFLINE_NOTICE =
  "STRUCTURAL_OFFLINE：本次僅執行離線結構流程（規則式、確定性），未呼叫任何 AI 模型；輸出不是 AI 推理結果，也不是真實法律資料。";

/**
 * 依模型轉接結果決定執行狀態。
 * @param {object} model FreeModelAdapter.generate() 的回傳
 */
export function executionStatusFromModel(model, options = {}) {
  if (options.modelUnavailable === true) return "MODEL_UNAVAILABLE";
  if (!model || model.verification_mode === "STRUCTURAL_OFFLINE") return "STRUCTURAL_OFFLINE";
  if (model.verification_mode === "FREE_MODEL_LIVE") {
    return typeof model.text === "string" && model.text.trim() ? "MODEL_AVAILABLE" : "RULE_ONLY";
  }
  return "RULE_ONLY";
}

/** 防止離線結構流程被標示為 AI 推理。 */
export function assertNotImpersonatingAI(result) {
  if (!result || typeof result !== "object") return true;
  if (result.execution_status === "STRUCTURAL_OFFLINE") {
    if (result.ai_reasoning_performed !== false) {
      throw new Error("STRUCTURAL_OFFLINE 不得標示為已執行 AI 推理");
    }
    if (result.verification_mode && result.verification_mode !== "STRUCTURAL_OFFLINE") {
      throw new Error("STRUCTURAL_OFFLINE 與 verification_mode 不一致");
    }
  }
  if (result.execution_status !== undefined && !EXECUTION_STATUSES.includes(result.execution_status)) {
    throw new Error("未知的執行狀態：" + result.execution_status);
  }
  return true;
}

export function executionNotice(status) {
  if (status === "STRUCTURAL_OFFLINE") return STRUCTURAL_OFFLINE_NOTICE;
  if (status === "RULE_ONLY") return "RULE_ONLY：以規則式分析完成，未使用模型輸出。";
  if (status === "MODEL_AVAILABLE") return "MODEL_AVAILABLE：免費模型已回應；輸出仍須人工覆核。";
  if (status === "MODEL_UNAVAILABLE") return "MODEL_UNAVAILABLE：免費模型不可用或額度耗盡；不改用付費模型。";
  return "REQUIRES_REVIEW：結果須經人工覆核。";
}
