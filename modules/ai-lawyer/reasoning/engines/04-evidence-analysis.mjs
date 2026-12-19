/**
 * 04 證據分析引擎。
 * 硬性規則：不得僅因文件存在就認定其內容真實或具證明力
 * （document_existence_does_not_prove_authenticity）。
 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

export const AUTHENTICITY_RULE_NOTICE =
  "文件存在不等於內容真實，也不等於具有證明力；真實性、關聯性與證明力須分別查證。";

const engine = await defineEngine({
  engineId: "04-evidence-analysis",
  name: "04 證據分析引擎",
  description: "分析證據對當事人／對方的支持方向、可得性，以及各項主張是否有證據支撐；逐項標示真實性與證明力的查證狀態，不因文件存在即認定真實或有證明力。",
  analyze(input, h) {
    const evidence = list(input.evidence);
    const items = evidence.map((e, i) => {
      const authenticity = ["verified", "disputed"].includes(e.authenticity_status) ? e.authenticity_status : "unverified";
      const probative = ["assessed", "disputed"].includes(e.probative_value_status) ? e.probative_value_status : "not_assessed";
      return {
        evidence_id: txt(e.id) || "evidence-" + (i + 1),
        description: txt(e.description),
        supports: e.supports || "neutral",
        available: e.available !== false,
        reliability: e.reliability || "unknown",
        supports_claims: list(e.supports_claims),
        exists: e.available !== false,
        authenticity_status: authenticity,
        authenticity_verified: authenticity === "verified",
        probative_value_status: probative,
        probative_value_verified: probative === "assessed",
        source_chain: list(e.source_chain),
        verification_status: authenticity === "verified" && probative === "assessed" ? "REQUIRES REVIEW" : "NOT VERIFIED",
        note: AUTHENTICITY_RULE_NOTICE,
      };
    });
    const coverage = list(input.claims).map((c) => {
      const cid = txt(c.id) || "claim";
      const supporting = items.filter((e) => e.supports_claims.includes(cid) && e.available).map((e) => e.evidence_id);
      return { claim_id: cid, statement: txt(c.statement), supporting_evidence: supporting, covered: supporting.length > 0 };
    });
    const gaps = coverage.filter((c) => !c.covered).map((c) => "主張 " + c.claim_id + " 缺乏可用證據");
    if (!items.length) gaps.push("未提供任何證據");
    const unverified = items.filter((e) => !e.authenticity_verified || !e.probative_value_verified);
    h.trace.add("assess_evidence", "評估證據 " + items.length + " 項。");
    h.trace.add("authenticity_rule", AUTHENTICITY_RULE_NOTICE + " 真實性或證明力尚未查證：" + unverified.length + " 項。");
    h.trace.add("claim_coverage", "主張 " + coverage.length + " 項，其中無證據支撐 " + coverage.filter((c) => !c.covered).length + " 項。");
    return {
      output: {
        evidence_items: items,
        gaps,
        claim_coverage: coverage,
        document_existence_does_not_prove_authenticity: true,
        authenticity_rule_notice: AUTHENTICITY_RULE_NOTICE,
        unverified_authenticity_or_probative_ids: unverified.map((e) => e.evidence_id),
      },
      adverse_facts: unverified.map((e) => ({
        adverse_id: "adv-04-unverified-" + e.evidence_id,
        kind: "evidentiary_gap",
        description: "證據 " + e.evidence_id + " 的真實性或證明力尚未查證；文件存在不能證明其內容真實。",
        basis: "analysis",
        related_ids: [e.evidence_id],
        severity: "medium",
        verification_status: "NOT VERIFIED",
      })),
      uncertainties: [
        ...(items.some((e) => e.reliability === "unknown")
          ? [{ uncertainty_id: "04-u-reliability", kind: "assumption", description: "部分證據未標示證明力，暫以 unknown 處理。", severity: "low" }]
          : []),
        ...(unverified.length
          ? [{ uncertainty_id: "04-u-authenticity", kind: "unverified_source", description: "部分證據真實性或證明力尚未查證。", severity: "medium" }]
          : []),
      ],
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
