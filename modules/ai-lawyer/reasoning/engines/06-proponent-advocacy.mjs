/** 06 當事人主張及正方論證引擎：整理當事人主張與支持基礎，同時承認弱點；不捏造有利結論。 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "06-proponent-advocacy",
  name: "06 當事人主張及正方論證引擎",
  description: "整理當事人一方的主張、支持事實與證據，並同步揭露各主張的弱點；不保證勝訴、不捏造有利結論。",
  analyze(input, h) {
    const evidence = list(input.evidence);
    const facts = list(input.facts);
    const claims = list(input.claims);
    const base = claims.length ? claims : [{ id: "claim-implied", statement: txt(input.case_summary) }];
    const args = base.map((c, i) => {
      const cid = txt(c.id) || "claim-" + (i + 1);
      const support = evidence.filter((e) => list(e.supports_claims).includes(cid) && e.available !== false).map((e) => txt(e.id) || "evidence");
      const favorable = facts.filter((f) => f.favors === "client").map((f, j) => txt(f.id) || "fact-" + (j + 1));
      return {
        argument_id: "arg-" + (i + 1),
        claim_id: cid,
        position: txt(c.statement),
        supporting_evidence_ids: support,
        supporting_fact_ids: favorable,
        strength: support.length ? "HAS_EVIDENCE_REQUIRES_REVIEW" : "UNSUPPORTED_SO_FAR",
        conclusion_status: "NOT VERIFIED",
      };
    });
    const weaknesses = h.extractedAdverse.map((a) => a.adverse_id);
    h.trace.add("build_arguments", "整理當事人主張與正方論點 " + args.length + " 項。");
    h.trace.add("acknowledge_weaknesses", "同時揭露弱點 " + weaknesses.length + " 項，不以有利結論掩蓋。");
    return { output: { arguments: args, weaknesses_acknowledged: weaknesses, win_probability: null, note: "本引擎不提供勝訴率或保證結果。" } };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
