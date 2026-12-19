/** 10 法律文書：產生草稿，強制附引用（或 REQUIRES_VERIFIED_CITATION）、人工覆核與非律師聲明。 */
import { defineEngine, debate } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { enforceDocumentCompliance, mergeAdverseFacts } from "../core/guardrails.mjs";

const engine = await defineEngine({
  engineId: "10-legal-documents",
  name: "10 法律文書",
  description: "依案件資料產生法律文書草稿骨架；每份草稿必附來源引用或 REQUIRES_VERIFIED_CITATION 標記、requires_human_review: true 與非持牌律師聲明。",
  analyze(input, h) {
    const type = txt(input.requested_document_type) || "案件分析意見草稿";
    const facts = list(input.facts);
    const adverse = mergeAdverseFacts(h.extractedAdverse, list(debate(input).adverse_facts));
    const citations = h.legalSources.map((s) => ({ ...s }));
    const draft = enforceDocumentCompliance({
      document_type: type,
      title: type + "（AI 輔助草稿，待人工覆核）",
      sections: [
        { heading: "一、案件概要", content: txt(input.case_summary) },
        { heading: "二、事實", content: facts.length ? facts.map((f, i) => (i + 1) + ". " + txt(f.statement)).join("\n") : "（未提供事實）" },
        { heading: "三、主張", content: list(input.claims).length ? list(input.claims).map((c, i) => (i + 1) + ". " + txt(c.statement)).join("\n") : "（未提供主張）" },
        { heading: "四、對當事人不利事項", content: adverse.map((a, i) => (i + 1) + ". " + a.description).join("\n") },
        { heading: "五、法律依據", content: citations.some((c) => c.verification_status === "VERIFIED_LOCAL_DATASET") ? "見來源引用（適用性待人工覆核）。" : "法律依據尚待查證（REQUIRES_VERIFIED_CITATION），本草稿不引用任何未經查證的法條或判決。" },
      ],
      source_citations: citations,
      adverse_facts: adverse,
    });
    h.trace.add("draft_document", "產生「" + type + "」草稿骨架。");
    h.trace.add("document_guardrail", "已強制 requires_human_review=true、非持牌律師聲明，引用 " + draft.source_citations.length + " 筆。");
    return { output: { document: draft } };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
