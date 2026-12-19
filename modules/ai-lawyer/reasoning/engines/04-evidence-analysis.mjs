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


/**
 * Wave 4：舉證責任矩陣。只整理「誰主張、誰應舉證、現有證據與缺口」，
 * 不判定舉證責任的最終法律歸屬；每列 verification_status 為 NOT VERIFIED 或 REQUIRES REVIEW。
 */
export function buildBurdenOfProofMatrix(input, items, contradictions) {
  const claims = list(input.claims);
  const issues = list(input.legal_issues);
  const facts = list(input.facts);
  const contradicted = new Set(list(contradictions).flatMap((c) => c.evidence_ids));
  const clientLabel = "當事人（委託方）";
  const rows = [];
  const evidenceFor = (claimId) => items.filter((e) => e.supports_claims.includes(claimId));
  const row = (issue_id, issue_summary, asserting_party, burden_bearer, ev, gaps, directions, review) => ({
    issue_id,
    issue_summary,
    asserting_party,
    burden_bearer,
    existing_evidence_ids: ev,
    evidentiary_gaps: gaps,
    corroboration_directions: directions,
    verification_status: review ? "REQUIRES REVIEW" : "NOT VERIFIED",
    burden_allocation_final: false,
    note: "舉證責任歸屬為初步整理，須依已驗證法源與法院見解由人工確認；文件存在不代表內容真實。",
  });
  claims.forEach((c, i) => {
    const cid = txt(c && c.id) || "claim-" + (i + 1);
    const ev = evidenceFor(cid);
    const usable = ev.filter((e) => e.available);
    const gaps = [];
    if (!usable.length) gaps.push("主張 " + cid + " 沒有可用的支持證據");
    const unver = ev.filter((e) => !e.authenticity_verified || !e.probative_value_verified);
    if (unver.length) gaps.push("證據 " + unver.map((e) => e.evidence_id).join("、") + " 的真實性或證明力尚未查證");
    const contra = ev.filter((e) => contradicted.has(e.evidence_id));
    if (contra.length) gaps.push("證據 " + contra.map((e) => e.evidence_id).join("、") + " 與其他證據矛盾，尚未釐清");
    const directions = [];
    if (!usable.length) directions.push("蒐集能直接證明主張要件事實的書證、物證或人證");
    if (unver.length) directions.push("取得原始文件、來源鏈或第三方紀錄以補強真實性");
    if (contra.length) directions.push("釐清矛盾證據的形成時間與來源，必要時聲請調查證據");
    if (!directions.length) directions.push("確認現有證據能否涵蓋各項要件事實");
    rows.push(row(cid, txt(c && c.statement) || cid, clientLabel, clientLabel + "（對自己有利之主張事實，初步認定；待確認）", ev.map((e) => e.evidence_id), gaps, directions, contra.length > 0 || unver.length > 0));
  });
  issues.forEach((iss, i) => {
    const text = typeof iss === "string" ? iss : txt(iss && (iss.summary || iss.statement || iss.issue));
    const iid = (iss && typeof iss === "object" && txt(iss.id)) || "issue-" + (i + 1);
    rows.push(row(iid, text || iid, "待確認", "待確認（須依爭點性質與法源判斷）", [], ["爭點的舉證責任歸屬與證據尚未整理"], ["釐清爭點的要件事實，並對應現有證據"], true));
  });
  facts.filter((f) => f && (f.disputed === true || f.favors === "opponent")).forEach((f, i) => {
    const fid = txt(f.id) || "fact-" + (i + 1);
    const opponentAsserts = f.favors === "opponent";
    const related = items.filter((e) => list(f.evidence_ids).map(String).includes(e.evidence_id));
    const gaps = related.length ? [] : ["爭執或不利事實 " + fid + " 尚未對應具體證據"];
    rows.push(row("fact-" + fid, txt(f.statement) || fid, opponentAsserts ? "對方（初步判斷）" : "待確認", opponentAsserts ? "對方（對其主張之抗辯事實，初步認定；待確認）" : "待確認", related.map((e) => e.evidence_id), gaps, ["確認該事實由何方主張，並蒐集反證或補強證據"], true));
  });
  return rows;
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
    h.trace.add("burden_of_proof_matrix", "建立舉證責任矩陣（初步整理，非最終歸屬）。");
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
        burden_of_proof_matrix: buildBurdenOfProofMatrix(input, items, contradictions),
        // Wave 9：依爭點分類的必備證據清單檢查缺口。
        ...(input.issue_taxonomy_context ? { issue_taxonomy_evidence_check: (() => {
          const t = input.issue_taxonomy_context;
          const evText = items.map((e) => e.description).join("\n");
          const checklist = list(t.required_evidence_checklist).map((e) => ({ evidence_id: e.evidence_id, label: e.label, found_in_submitted_evidence: evText.includes(txt(e.label).slice(0, 4)), document_existence_does_not_prove_authenticity: true }));
          return { case_type_id: t.case_type_id, label: t.label, checklist, missing_checklist_items: checklist.filter((e) => !e.found_in_submitted_evidence).map((e) => e.label), verification_status: "REQUIRES REVIEW" };
        })() } : {}),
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
