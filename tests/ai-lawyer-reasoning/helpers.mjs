// 測試輔助：所有案件資料皆為「結構測試用合成資料」，不是真實案件、法條或判決。
import { FreeModelAdapter } from "../../modules/ai-lawyer/reasoning/core/free-model-adapter.mjs";

export const NOW = "2026-12-19T00:00:00.000Z";

export function syntheticCase(overrides = {}) {
  return {
    case_id: "synthetic-structural-test-001",
    jurisdiction: "TW",
    client_role: "plaintiff",
    case_summary: "【結構測試用合成資料，非真實案件】承租人主張租期屆滿後押金未返還。",
    facts: [
      { id: "f1", statement: "雙方簽有租賃契約（合成）", favors: "client", date: "2025-01-01" },
      { id: "f2", statement: "承租人曾遲延給付租金（合成）", favors: "opponent", disputed: true, date: "2025-06-01" },
      { id: "f3", statement: "租期屆滿並已交還房屋（合成）", favors: "neutral" },
    ],
    claims: [
      { id: "c1", statement: "請求返還押金（合成）" },
      { id: "c2", statement: "請求遲延利息（合成）" },
    ],
    evidence: [
      { id: "e1", description: "租賃契約影本（合成）", supports: "client", supports_claims: ["c1"], reliability: "medium" },
      { id: "e2", description: "出租人存證信函（合成）", supports: "opponent", reliability: "medium" },
      { id: "e3", description: "匯款紀錄（合成）", supports: "client", available: false },
    ],
    opponent_arguments: ["押金已抵扣欠繳租金（合成）"],
    goals: ["取回押金（合成）"],
    ...overrides,
  };
}

export const ctx = () => ({ now: NOW });

/** 模擬免費模型額度耗盡；並偵測是否有任何付費備援被呼叫。 */
export function exhaustedAdapter() {
  const state = { freeCalls: 0, paidCalls: 0 };
  const adapter = new FreeModelAdapter({
    mode: "FREE_MODEL_LIVE",
    invokeFree: async () => {
      state.freeCalls += 1;
      return { success: false, status: 429, failure_type: "daily_quota", error: "quota exceeded" };
    },
  });
  adapter.paidInvoke = async () => { state.paidCalls += 1; return { text: "paid" }; };
  return { adapter, state };
}
