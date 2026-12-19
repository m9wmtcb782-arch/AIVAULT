/** 04 證據分析：逐項評估證據方向、可得性與各主張的證據覆蓋。 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "04-evidence-analysis",
  name: "04 證據分析",
  description: "分析證據對當事人／對方的支持方向、可得性、證明力，以及各項主張是否有證據支撐。",
  analyze(input, h) {
    const evidence = list(input.evidence);
    const items = evidence.map((e, i) => ({
      evidence_id: txt(e.id) || "evidence-" + (i + 1),
      description: txt(e.description),
      supports: e.supports || "neutral",
      available: e.available !== false,
      reliability: e.reliability || "unknown",
      supports_claims: list(e.supports_claims),
    }));
    const coverage = list(input.claims).map((c) => {
      const cid = txt(c.id) || "claim";
      const supporting = items.filter((e) => e.supports_claims.includes(cid) && e.available).map((e) => e.evidence_id);
      return { claim_id: cid, statement: txt(c.statement), supporting_evidence: supporting, covered: supporting.length > 0 };
    });
    const gaps = coverage.filter((c) => !c.covered).map((c) => "主張 " + c.claim_id + " 缺乏可用證據");
    if (!items.length) gaps.push("未提供任何證據");
    h.trace.add("assess_evidence", "評估證據 " + items.length + " 項。");
    h.trace.add("claim_coverage", "主張 " + coverage.length + " 項，其中無證據支撐 " + coverage.filter((c) => !c.covered).length + " 項。");
    return {
      output: { evidence_items: items, gaps, claim_coverage: coverage },
      uncertainties: items.some((e) => e.reliability === "unknown")
        ? [{ uncertainty_id: "04-u-reliability", kind: "assumption", description: "部分證據未標示證明力，暫以 unknown 處理。", severity: "low" }]
        : [],
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
