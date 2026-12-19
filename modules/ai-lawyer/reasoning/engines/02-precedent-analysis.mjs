/** 02 判決及司法見解分析引擎：只分析呼叫端提供的判決／司法見解來源；沒有資料時不產生任何判決或案號。 */
import { defineEngine } from "./_define.mjs";
import { list } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "02-precedent-analysis",
  name: "02 判決及司法見解分析引擎",
  description: "整理呼叫端提供的判決與司法見解來源，標示其與本案事實的可比性；無資料時明確標示待串接。",
  analyze(input, h) {
    const precedents = h.legalSources.filter((s) => ["precedent", "judgment", "interpretation"].includes(s.source_type));
    h.trace.add("collect_precedents", "取得判決／司法見解來源 " + precedents.length + " 筆（僅限呼叫端提供）。");
    const comparison = precedents.map((p) => ({
      source_id: p.source_id,
      record_id: p.record_id ?? null,
      source_type: p.source_type,
      comparability: "REQUIRES_HUMAN_REVIEW",
      note: "是否與本案事實相近須由人工比對；本引擎不推定判決見解。",
    }));
    return {
      output: {
        precedents,
        comparison,
        analysis_status: precedents.length ? "CALLER_PROVIDED_REQUIRES_REVIEW" : "PENDING_BOT02_DATA",
        fact_count: list(input.facts).length,
      },
      uncertainties: precedents.length
        ? []
        : [{ uncertainty_id: "02-u-no-precedent", kind: "missing_legal_data", description: "沒有可用的真實判決／司法見解資料，無法進行分析。", severity: "high" }],
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
