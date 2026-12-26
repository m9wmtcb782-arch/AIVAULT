import { analyzeOpponentBrief } from "../analysis/opponent-brief-analyzer.mjs";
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
    // Wave 15：有對造書狀時自動分析；沒有時輸出不變。
    const brief = input.opponent_brief ?? input.opponent_brief_text;
    if (brief === undefined || brief === null || brief === "") return { output: { arguments: args, weaknesses_acknowledged: weaknesses, win_probability: null, note: "本引擎不提供勝訴率或保證結果。" } };
    const briefInput = typeof brief === "string" ? { brief_text: brief } : { ...brief };
    const analysis = analyzeOpponentBrief({
      ...briefInput,
      our_timeline: briefInput.our_timeline ?? input.our_timeline ?? input.timeline ?? [],
      our_evidence: briefInput.our_evidence ?? input.evidence ?? [],
      our_facts: briefInput.our_facts ?? input.facts ?? [],
      verified_citations: briefInput.verified_citations ?? input.verified_citations ?? [],
      jurisdiction: briefInput.jurisdiction ?? input.jurisdiction ?? "TW",
    });
    h.trace.add("opponent_brief_analysis", "分析對造書狀：主張 " + analysis.opponent_claims.length + " 項、引用 " + analysis.opponent_cited_authorities.length + " 項、衝突 " + analysis.conflicts_with_our_case.length + " 項。");
    return { output: { arguments: args, weaknesses_acknowledged: weaknesses, win_probability: null, note: "本引擎不提供勝訴率或保證結果。", opponent_brief_analysis: analysis, unverified_opponent_citations: analysis.unverified_opponent_citations, opponent_brief_conflicts: analysis.conflicts_with_our_case } };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
