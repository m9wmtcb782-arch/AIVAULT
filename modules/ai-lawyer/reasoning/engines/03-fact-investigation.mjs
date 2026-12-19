/** 03 案情調查：整理時間軸、爭執事實、缺漏資訊。 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "03-fact-investigation",
  name: "03 案情調查",
  description: "依輸入整理事實時間軸、有爭執的事實與尚待查明的資訊。",
  analyze(input, h) {
    const facts = list(input.facts);
    const timeline = facts
      .map((f, i) => ({ fact_id: txt(f.id) || "fact-" + (i + 1), date: txt(f.date) || null, statement: txt(f.statement), favors: f.favors || "neutral" }))
      .sort((a, b) => (a.date && b.date ? a.date.localeCompare(b.date) : a.date ? -1 : b.date ? 1 : 0));
    const disputed = timeline.filter((t) => facts.find((f, i) => (txt(f.id) || "fact-" + (i + 1)) === t.fact_id && f.disputed));
    const missing = [];
    if (!facts.length) missing.push("未提供具體事實");
    if (facts.some((f) => !txt(f.date))) missing.push("部分事實缺少日期，時間軸不完整");
    if (!txt(input.client_role)) missing.push("未指定當事人在程序中的地位");
    if (!list(input.evidence).length) missing.push("未提供證據");
    h.trace.add("build_timeline", "整理事實 " + timeline.length + " 項，其中有爭執 " + disputed.length + " 項。");
    h.trace.add("identify_missing", "缺漏資訊 " + missing.length + " 項。");
    return {
      output: {
        timeline,
        disputed_facts: disputed,
        missing_information: missing,
        parties: { client_role: txt(input.client_role) || "unknown" },
        case_summary: txt(input.case_summary),
      },
      uncertainties: missing.map((m, i) => ({ uncertainty_id: "03-u-missing-" + (i + 1), kind: "missing_fact", description: m, severity: "medium" })),
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
