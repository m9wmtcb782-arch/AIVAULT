/** 09 辯論策略：依第 2–4 輪的攻擊、法官審查與談判分析修正策略。 */
import { defineEngine, debate, priorRound } from "./_define.mjs";
import { list } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "09-debate-strategy",
  name: "09 辯論策略",
  description: "整合對方攻擊（第 2 輪）、法官角度審查（第 3 輪）與心理談判分析（第 4 輪），提出策略修正；每項不利事實都須有回應計畫。",
  analyze(input, h) {
    const r2 = priorRound(input, 2);
    const r3 = priorRound(input, 3);
    const r4 = priorRound(input, 4);
    const attacks = r2 ? list(r2.summary && r2.summary.attacks) : [];
    const adverse = [...h.extractedAdverse, ...list(debate(input).adverse_facts)];
    const seen = new Set();
    const revisions = [];
    for (const a of adverse) {
      if (!a || seen.has(a.adverse_id)) continue;
      seen.add(a.adverse_id);
      const plan =
        a.kind === "evidentiary_gap" || a.kind === "missing_information"
          ? "補強或取得證據／資訊，並準備舉證責任說明"
          : a.kind === "unfavorable_fact"
            ? "不隱匿該事實；評估合理解釋、減輕影響或調整主張範圍"
            : "釐清法律依據並準備回應論點";
      revisions.push({ adverse_id: a.adverse_id, issue: a.description, revision: plan, status: "REQUIRES_HUMAN_REVIEW" });
    }
    const strategy = [
      { point: "優先處理高嚴重度不利事實", detail: "高嚴重度不利事項 " + adverse.filter((a) => a && a.severity === "high").length + " 項" },
      { point: "回應對方攻擊", detail: "第 2 輪攻擊 " + attacks.length + " 項" },
      { point: "依法官角度審查調整論證順序", detail: r3 ? "已納入第 3 輪審查" : "未取得第 3 輪審查" },
      { point: "評估談判與訴訟並行", detail: r4 ? "已納入第 4 輪談判分析" : "未取得第 4 輪談判分析" },
    ];
    h.trace.add("read_rounds", "納入輪次：" + [r2 && 2, r3 && 3, r4 && 4].filter(Boolean).join(",") || "無");
    h.trace.add("revise_strategy", "針對 " + revisions.length + " 項不利事項提出修正方向。");
    return {
      output: {
        strategy_points: strategy,
        revisions,
        incorporated_rounds: [r2 && 2, r3 && 3, r4 && 4].filter(Boolean),
      },
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
