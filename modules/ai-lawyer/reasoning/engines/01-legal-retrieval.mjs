/** 01 法律檢索：整理檢索查詢與候選法源；不捏造法條，未串接資料時標示 pending。 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "01-legal-retrieval",
  name: "01 法律檢索",
  description: "依案件摘要、爭點與主張產生法律檢索查詢，並列出呼叫端提供或待 Bot 02 串接的候選法源。",
  analyze(input, h) {
    const issues = list(input.legal_issues).map(txt).filter(Boolean);
    const claims = list(input.claims).map((c) => txt(c.statement)).filter(Boolean);
    const queries = [...new Set([...issues, ...claims, txt(input.case_summary)])].filter(Boolean).map((q, i) => ({
      query_id: "q-" + (i + 1),
      query: q,
      jurisdiction: txt(input.jurisdiction) || null,
    }));
    h.trace.add("build_queries", "產生 " + queries.length + " 組檢索查詢。", queries.map((q) => q.query_id));
    const provided = h.legalSources.filter((s) => s.source_type !== "pending_data_integration");
    h.trace.add("collect_sources", provided.length ? "列出呼叫端提供之候選法源 " + provided.length + " 筆（未自行查證）。" : "未取得任何法源；輸出 pending_data_integration。");
    return {
      output: {
        queries,
        candidates: h.legalSources,
        retrieval_status: provided.length ? "CALLER_PROVIDED_UNVERIFIED_OR_LOCAL" : "PENDING_BOT02_DATA",
      },
      uncertainties: provided.length
        ? []
        : [{ uncertainty_id: "01-u-no-retrieval", kind: "missing_legal_data", description: "尚未執行真實法規／判決檢索。", severity: "high" }],
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
