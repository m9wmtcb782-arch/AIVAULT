/** 12 解決方案及策略決策：列出解決選項與利弊，建議須揭露不利事實。 */
import { defineEngine, debate } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { mergeAdverseFacts } from "../core/guardrails.mjs";

const engine = await defineEngine({
  engineId: "12-resolution-strategy",
  name: "12 解決方案及策略決策",
  description: "比較協商、調解、訴訟等解決方案的利弊與風險；建議僅供人工決策參考，不保證結果。",
  analyze(input, h) {
    const adverse = mergeAdverseFacts(h.extractedAdverse, list(debate(input).adverse_facts));
    const high = adverse.filter((a) => a.severity === "high").length;
    const options = [
      { option_id: "opt-negotiate", option: "協商和解", pros: ["成本較低", "可控制結果"], cons: ["需對方同意"], risks_from_adverse: high },
      { option_id: "opt-mediate", option: "調解", pros: ["第三方協助", "程序較彈性"], cons: ["結果不確定"] , risks_from_adverse: high },
      { option_id: "opt-litigate", option: "訴訟", pros: ["有強制力的判斷"], cons: ["時間與費用成本", "受不利事實與證據缺口影響"], risks_from_adverse: high },
      { option_id: "opt-collect-evidence", option: "先補強證據與查明事實", pros: ["降低證據缺口風險"], cons: ["可能受法定期間限制（待查證）"], risks_from_adverse: high },
    ];
    h.trace.add("compare_options", "比較 " + options.length + " 種解決方案；高嚴重度不利事項 " + high + " 項。");
    return {
      output: {
        options,
        recommendation: {
          suggested_next_step: high > 0 ? "先處理高嚴重度不利事項並補強證據，再決定是否進入訴訟。" : "確認事實與證據後，評估協商或程序途徑。",
          client_goals: list(input.goals).map(txt).filter(Boolean),
          decision_status: "REQUIRES_HUMAN_REVIEW",
          guarantee: null,
        },
      },
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
