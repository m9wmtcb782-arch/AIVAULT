/** 10 和解、協商及解決方案引擎：比較和解、協商、調解、訴訟等方案；建議僅供人工決策參考。 */
import { defineEngine, debate, priorRound } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { mergeAdverseFacts } from "../core/guardrails.mjs";

const engine = await defineEngine({
  engineId: "10-settlement-negotiation",
  name: "10 和解、協商及解決方案引擎",
  description: "比較和解、協商、調解、訴訟等解決方案的利弊與風險，並整理談判考量；不保證結果。",
  analyze(input, h) {
    const adverse = mergeAdverseFacts(h.extractedAdverse, list(debate(input).adverse_facts));
    const high = adverse.filter((a) => a.severity === "high").length;
    const r4 = priorRound(input, 4);
    const options = [
      { option_id: "opt-settle", option: "和解", pros: ["可控制結果", "節省時間與費用"], cons: ["需雙方合意", "可能須讓步"], risks_from_adverse: high },
      { option_id: "opt-negotiate", option: "協商", pros: ["成本較低", "保留關係"], cons: ["需對方同意"], risks_from_adverse: high },
      { option_id: "opt-mediate", option: "調解", pros: ["第三方協助", "程序較彈性"], cons: ["結果不確定"], risks_from_adverse: high },
      { option_id: "opt-litigate", option: "訴訟", pros: ["有強制力的判斷"], cons: ["時間與費用成本", "受不利事實與證據缺口影響"], risks_from_adverse: high },
    ];
    const considerations = [
      { item: "不利事項對談判籌碼的影響", detail: "高嚴重度不利事項 " + high + " 項" },
      { item: "證據補強程度", detail: "證據 " + list(input.evidence).length + " 項" },
      { item: "證據重新檢查結果", detail: r4 ? "已參考第 4 輪證據重新檢查" : "未取得第 4 輪結果" },
      { item: "當事人目標", detail: list(input.goals).map(txt).filter(Boolean).join("；") || "未提供，需向當事人確認" },
    ];
    h.trace.add("compare_options", "比較 " + options.length + " 種和解／解決方案；高嚴重度不利事項 " + high + " 項。");
    return {
      output: {
        options,
        negotiation_considerations: considerations,
        recommendation: {
          suggested_next_step: high > 0 ? "先處理高嚴重度不利事項並補強證據，再評估和解或訴訟。" : "確認事實與證據後，評估和解、協商或程序途徑。",
          decision_status: "REQUIRES_HUMAN_REVIEW",
          guarantee: null,
        },
      },
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
