import { analyzeOpponentBrief } from "../analysis/opponent-brief-analyzer.mjs";

/** Wave 16：有對造書狀時分析；沒有時回 null，輸出維持原樣。 */
export function opponentBriefForInput(input) {
  const brief = input && (input.opponent_brief ?? input.opponent_brief_text);
  if (brief === undefined || brief === null || brief === "") return null;
  const b = typeof brief === "string" ? { brief_text: brief } : { ...brief };
  return analyzeOpponentBrief({
    ...b,
    our_timeline: b.our_timeline ?? input.our_timeline ?? input.timeline ?? [],
    our_evidence: b.our_evidence ?? input.evidence ?? [],
    our_facts: b.our_facts ?? input.facts ?? [],
    verified_citations: b.verified_citations ?? input.verified_citations ?? [],
    jurisdiction: b.jurisdiction ?? input.jurisdiction ?? "TW",
  });
}
/** 07 對方抗辯及反方攻擊引擎：站在對方立場，找出對當事人最不利的抗辯與攻擊點。 */
import { defineEngine, priorRound } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "07-opponent-advocacy",
  name: "07 對方抗辯及反方攻擊引擎",
  description: "模擬對方會如何抗辯與攻擊：利用不利事實、證據缺口、有爭執事實與對方已提出的論點。",
  analyze(input, h) {
    const attacks = [];
    for (const a of h.extractedAdverse) {
      if (a.basis === "structural_gap" && a.adverse_id === "adv-gap-sources") continue;
      attacks.push({
        attack_id: "atk-" + (attacks.length + 1),
        target: a.related_ids,
        based_on_adverse_id: a.adverse_id,
        argument: "對方可能抗辯／攻擊：" + a.description,
        severity: a.severity,
      });
    }
    for (const o of list(input.opponent_arguments).map(txt).filter(Boolean)) {
      attacks.push({ attack_id: "atk-" + (attacks.length + 1), target: [], based_on_adverse_id: null, argument: "對方已提出／預期提出：" + o, severity: "medium" });
    }
    const r1 = priorRound(input, 1);
    h.trace.add("read_round1", r1 ? "已讀取第 1 輪正方主張。" : "未附第 1 輪結果，直接依案件輸入分析。");
    h.trace.add("build_attacks", "整理對方可能抗辯與攻擊 " + attacks.length + " 項。");
    return {
      output: {
        attacks,
        anticipated_opponent_arguments: list(input.opponent_arguments).map(txt).filter(Boolean),
        round1_argument_count: r1 ? list(r1.summary && r1.summary.arguments).length : 0,
        // Wave 9：爭點分類中的常見反方抗辯（第 2 輪反方攻擊參考）。
        ...(() => { const a = opponentBriefForInput(input); return a ? { opponent_brief_analysis: a, opponent_brief_claims: a.opponent_claims, unverified_opponent_citations: a.unverified_opponent_citations, opponent_brief_conflicts: a.conflicts_with_our_case } : {}; })(),
        ...(input.issue_taxonomy_context ? { common_opponent_defenses: list(input.issue_taxonomy_context.common_opponent_defenses).map((d, i) => ({ defense_id: "tx-07-" + (i + 1), defense: d, case_type_id: input.issue_taxonomy_context.case_type_id, verification_status: "REQUIRES REVIEW" })) } : {}),
      },
      adverse_facts: list(input.opponent_arguments).map(txt).filter(Boolean).map((o, i) => ({
        adverse_id: "adv-07-opp-" + (i + 1),
        kind: "legal_weakness",
        description: "對方論點可能削弱當事人主張：" + o,
        basis: "input",
        related_ids: [],
        severity: "medium",
        verification_status: "NOT VERIFIED",
      })),
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
