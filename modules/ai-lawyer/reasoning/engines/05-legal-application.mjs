/** 05 法律涵攝及要件分析引擎：以「主張 → 構成要件 → 事實／證據 → 涵攝」架構整理；要件須來自已驗證法源，否則標示待確認。 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "05-legal-application",
  name: "05 法律涵攝及要件分析引擎",
  description: "將主張對應到事實與證據，建立構成要件與涵攝檢查表；法律構成要件在未串接已驗證法源前一律標示待確認。",
  analyze(input, h) {
    const verified = h.legalSources.filter((s) => s.verification_status === "VERIFIED_LOCAL_DATASET");
    const facts = list(input.facts);
    const evidence = list(input.evidence);
    const issues = [...new Set([...list(input.legal_issues).map(txt), ...list(input.claims).map((c) => txt(c.statement))].filter(Boolean))];
    const elements = issues.map((issue, i) => {
      const supportingFacts = facts.map((f, j) => ({ f, id: txt(f.id) || "fact-" + (j + 1) })).filter((x) => x.f.favors === "client").map((x) => x.id);
      const opposingFacts = facts.map((f, j) => ({ f, id: txt(f.id) || "fact-" + (j + 1) })).filter((x) => x.f.favors === "opponent" || x.f.unfavorable_to_client).map((x) => x.id);
      return {
        issue_id: "issue-" + (i + 1),
        issue,
        legal_elements: verified.length ? verified.map((s) => ({ source_id: s.source_id, record_id: s.record_id ?? null, status: "REQUIRES_HUMAN_REVIEW" })) : [],
        elements_status: verified.length ? "SOURCE_ATTACHED_REQUIRES_REVIEW" : "PENDING_VERIFIED_SOURCE",
        supporting_fact_ids: supportingFacts,
        opposing_fact_ids: opposingFacts,
        evidence_count: evidence.length,
        subsumption: "NOT VERIFIED",
      };
    });
    h.trace.add("frame_issues", "整理爭點 " + issues.length + " 項。");
    h.trace.add("elements_check", verified.length ? "已附可追溯法源，構成要件仍須人工確認。" : "無已驗證法源，構成要件待 Bot 02 資料。");
    return {
      output: { issues, elements_check: elements, application_status: verified.length ? "REQUIRES_HUMAN_REVIEW" : "PENDING_BOT02_DATA" },
      adverse_facts: elements
        .filter((e) => e.opposing_fact_ids.length)
        .map((e) => ({
          adverse_id: "adv-05-" + e.issue_id,
          kind: "legal_weakness",
          description: "爭點「" + e.issue + "」存在對當事人不利之事實，涵攝結果可能不利。",
          basis: "analysis",
          related_ids: e.opposing_fact_ids,
          severity: "high",
          verification_status: "NOT VERIFIED",
        })),
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
