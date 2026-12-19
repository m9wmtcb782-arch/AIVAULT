/** 11 訴訟程序及風險：程序檢核與風險清單；不捏造法定期間或程序規定。 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "11-litigation-risk",
  name: "11 訴訟程序及風險",
  description: "列出程序檢核事項與訴訟風險；法定期間、管轄與程序要件須依已驗證法源確認，未串接前標示待查證。",
  analyze(input, h) {
    const verified = h.legalSources.some((s) => s.verification_status === "VERIFIED_LOCAL_DATASET");
    const checklist = [
      { item: "當事人程序地位", status: txt(input.client_role) ? "PROVIDED" : "MISSING" },
      { item: "管轄法院", status: "REQUIRES_VERIFIED_SOURCE" },
      { item: "法定期間／時效", status: "REQUIRES_VERIFIED_SOURCE", note: "本引擎不推定任何期間天數。" },
      { item: "舉證責任分配", status: "REQUIRES_VERIFIED_SOURCE" },
      { item: "證據保全與取得", status: list(input.evidence).some((e) => e.available === false) ? "RISK_EVIDENCE_UNAVAILABLE" : "REQUIRES_REVIEW" },
    ];
    const risks = h.extractedAdverse
      .filter((a) => a.kind !== "legal_weakness" || a.adverse_id !== "adv-gap-sources")
      .map((a) => ({ risk_id: "risk-" + a.adverse_id, description: a.description, severity: a.severity, source_adverse_id: a.adverse_id }));
    risks.push({ risk_id: "risk-procedure-unverified", description: "程序要件與法定期間尚未以已驗證法源確認", severity: "high", source_adverse_id: null });
    h.trace.add("procedure_checklist", "建立程序檢核 " + checklist.length + " 項；已驗證法源：" + (verified ? "有" : "無") + "。");
    h.trace.add("risk_list", "列出風險 " + risks.length + " 項。");
    return {
      output: { procedural_checklist: checklist, risks, judge_review_note: "法官角度審查：主張須有事實與證據支持，且不得隱匿不利事實。" },
      adverse_facts: [
        {
          adverse_id: "adv-11-procedure",
          kind: "procedural_risk",
          description: "程序要件、管轄與法定期間尚未經已驗證法源確認，存在程序風險。",
          basis: "structural_gap",
          related_ids: [],
          severity: "high",
          verification_status: "NOT VERIFIED",
        },
      ],
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
