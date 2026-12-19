/**
 * 04 證據分析引擎。
 * 硬性規則：不得僅因文件存在就認定其內容真實或具證明力
 * （document_existence_does_not_prove_authenticity）。
 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

export const AUTHENTICITY_RULE_NOTICE =
  "文件存在不等於內容真實，也不等於具有證明力；真實性、關聯性與證明力須分別查證。";


/**
 * Wave 3：互相矛盾的證據偵測。
 * - 明示矛盾：證據的 contradicts_evidence_ids 指向另一項證據。
 * - 內容矛盾：兩項證據的 asserted_facts（[{ key, value }]）在同一 key 上記載不同 value。
 * 只標示矛盾，不判斷哪一項為真。
 */
export function detectEvidenceContradictions(evidence) {
  const items = list(evidence).map((e, i) => ({ e: e && typeof e === "object" ? e : {}, id: txt(e && e.id) || "evidence-" + (i + 1) }));
  const out = [];
  const seen = new Set();
  const push = (a, b, kind, detail) => {
    const k = [a, b].sort().join("|") + "|" + kind + "|" + detail;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ contradiction_id: "contra-" + (out.length + 1), evidence_ids: [a, b].sort(), kind, detail, resolution: "UNRESOLVED_REQUIRES_REVIEW", verification_status: "REQUIRES REVIEW" });
  };
  for (const { e, id } of items) {
    for (const other of list(e.contradicts_evidence_ids).map(String)) {
      if (items.some((x) => x.id === other) && other !== id) push(id, other, "declared", "證據 " + id + " 明示與證據 " + other + " 矛盾");
    }
  }
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const fa = list(items[i].e.asserted_facts).filter((f) => f && typeof f === "object" && txt(f.key));
      const fb = list(items[j].e.asserted_facts).filter((f) => f && typeof f === "object" && txt(f.key));
      for (const a of fa) {
        for (const b of fb) {
          if (txt(a.key) === txt(b.key) && String(a.value ?? "").trim() !== String(b.value ?? "").trim()) {
            push(items[i].id, items[j].id, "asserted_fact_mismatch", "「" + txt(a.key) + "」：證據 " + items[i].id + " 記載「" + String(a.value ?? "") + "」，證據 " + items[j].id + " 記載「" + String(b.value ?? "") + "」");
          }
        }
      }
    }
  }
  return out;
}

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
    const contradictions = detectEvidenceContradictions(evidence);
    const contradictedIds = new Set(contradictions.flatMap((c) => c.evidence_ids));
    for (const it of items) {
      if (contradictedIds.has(it.evidence_id)) {
        it.contradiction_flag = true;
        it.authenticity_status = it.authenticity_status === "verified" ? "disputed" : it.authenticity_status;
        it.authenticity_verified = false;
        it.verification_status = "REQUIRES REVIEW";
      } else {
        it.contradiction_flag = false;
      }
    }
    h.trace.add("assess_evidence", "評估證據 " + items.length + " 項。");
    h.trace.add("authenticity_rule", AUTHENTICITY_RULE_NOTICE + " 真實性或證明力尚未查證：" + unverified.length + " 項。");
    h.trace.add("evidence_contradictions", "偵測到互相矛盾的證據 " + contradictions.length + " 組；矛盾未解決前不得據以認定事實。");
    h.trace.add("claim_coverage", "主張 " + coverage.length + " 項，其中無證據支撐 " + coverage.filter((c) => !c.covered).length + " 項。");
    return {
      output: {
        evidence_items: items,
        gaps,
        claim_coverage: coverage,
        document_existence_does_not_prove_authenticity: true,
        authenticity_rule_notice: AUTHENTICITY_RULE_NOTICE,
        unverified_authenticity_or_probative_ids: items.filter((e) => !e.authenticity_verified || !e.probative_value_verified).map((e) => e.evidence_id),
        evidence_contradictions: contradictions,
      },
      adverse_facts: [...unverified.map((e) => ({
        adverse_id: "adv-04-unverified-" + e.evidence_id,
        kind: "evidentiary_gap",
        description: "證據 " + e.evidence_id + " 的真實性或證明力尚未查證；文件存在不能證明其內容真實。",
        basis: "analysis",
        related_ids: [e.evidence_id],
        severity: "medium",
        verification_status: "NOT VERIFIED",
      })), ...contradictions.map((c) => ({
        adverse_id: "adv-04-" + c.contradiction_id,
        kind: "unfavorable_fact",
        description: "證據互相矛盾（" + c.evidence_ids.join("、") + "）：" + c.detail + "；矛盾尚未釐清，可能影響事實認定。",
        basis: "analysis",
        related_ids: c.evidence_ids,
        severity: "high",
        verification_status: "REQUIRES REVIEW",
      }))],
      uncertainties: [
        ...contradictions.map((c) => ({ uncertainty_id: "04-u-" + c.contradiction_id, kind: "disputed_fact", description: "互相矛盾的證據尚未釐清：" + c.detail, severity: "high" })),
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
