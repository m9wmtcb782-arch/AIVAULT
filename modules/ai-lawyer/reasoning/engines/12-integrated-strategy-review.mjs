/** 12 整合策略及最終覆核引擎：整合前述分析，產出最終策略與覆核清單，完整揭露不利事實。 */
import { defineEngine, debate, priorRound } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { mergeAdverseFacts } from "../core/guardrails.mjs";

const engine = await defineEngine({
  engineId: "12-integrated-strategy-review",
  name: "12 整合策略及最終覆核引擎",
  description: "整合各輪分析結果，提出整合策略與最終人工覆核清單；完整列出不利事實與待確認事項，不保證結果。",
  analyze(input, h) {
    const adverse = mergeAdverseFacts(h.extractedAdverse, list(debate(input).adverse_facts));
    const rounds = list(debate(input).rounds);
    const r5 = priorRound(input, 5);
    const high = adverse.filter((a) => a.severity === "high");
    const checklist = [
      { item: "所有引用的法條、案號、網址與法規版本", status: "REQUIRES REVIEW" },
      { item: "證據真實性與證明力", status: "REQUIRES REVIEW" },
      { item: "程序期限與時效計算依據", status: "REQUIRES REVIEW" },
      { item: "不利事實是否完整揭露（" + adverse.length + " 項）", status: "REQUIRES REVIEW" },
      { item: "文書草稿是否經合格專業人員覆核", status: "REQUIRES REVIEW" },
    ];
    h.trace.add("integrate", "整合前輪結果 " + rounds.length + " 輪；不利事項 " + adverse.length + " 項，其中高嚴重度 " + high.length + " 項。");
    return {
      output: {
        integrated_strategy: {
          priorities: high.length ? high.map((a) => "優先處理：" + a.description) : ["確認事實、證據與法律依據"],
          strategy_revision_from_round5: r5 ? r5.summary || null : null,
          client_goals: list(input.goals).map(txt).filter(Boolean),
          decision_status: "REQUIRES_HUMAN_REVIEW",
          guarantee: null,
        },
        review_checklist: checklist,
        adverse_facts_summary: adverse,
        rounds_integrated: rounds.map((r) => r.round),
      },
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
