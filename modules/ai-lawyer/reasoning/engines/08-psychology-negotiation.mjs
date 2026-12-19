/** 08 心理及談判分析：只做標示為假設的利益／談判分析，不做心理診斷。 */
import { defineEngine, priorRound } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "08-psychology-negotiation",
  name: "08 心理及談判分析",
  description: "整理當事人目標、可能的談判選項與風險；所有心理推論均標示為假設，不做心理或精神狀態診斷。",
  analyze(input, h) {
    const goals = list(input.goals).map(txt).filter(Boolean);
    const r2 = priorRound(input, 2);
    const r3 = priorRound(input, 3);
    const pressure = h.extractedAdverse.filter((a) => a.severity === "high").length;
    h.trace.add("read_prior_rounds", "第 2 輪" + (r2 ? "已" : "未") + "取得；第 3 輪" + (r3 ? "已" : "未") + "取得。");
    return {
      output: {
        interests: goals.length ? goals : ["未提供當事人目標，需向當事人確認"],
        hypotheses: [
          { hypothesis_id: "psy-1", statement: "若不利事實較多，對方談判籌碼可能較強（假設，非事實認定）。", label: "HYPOTHESIS", high_severity_adverse_count: pressure },
          { hypothesis_id: "psy-2", statement: "當事人對訴訟成本與時間的承受度會影響和解意願（假設，需向當事人確認）。", label: "HYPOTHESIS" },
        ],
        negotiation_options: [
          { option: "直接協商", note: "需評估對方攻擊點與證據強弱" },
          { option: "第三方調解", note: "可降低對立，但結果不確定" },
          { option: "續行訴訟程序", note: "成本與風險較高，須評估不利事實" },
        ],
        diagnosis: null,
      },
      uncertainties: [{ uncertainty_id: "08-u-hypothesis", kind: "assumption", description: "心理與談判推論均為假設，未經當事人確認。", severity: "medium" }],
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
