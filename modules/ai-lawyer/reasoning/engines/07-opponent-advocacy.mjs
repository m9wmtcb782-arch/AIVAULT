/** 07 反方攻防：站在對方立場，找出對當事人最不利的攻擊點。 */
import { defineEngine, priorRound } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

const engine = await defineEngine({
  engineId: "07-opponent-advocacy",
  name: "07 反方攻防",
  description: "模擬對方律師會如何攻擊：利用不利事實、證據缺口、有爭執事實與對方已提出的論點。",
  analyze(input, h) {
    const attacks = [];
    for (const a of h.extractedAdverse) {
      if (a.basis === "structural_gap" && a.adverse_id === "adv-gap-sources") continue;
      attacks.push({
        attack_id: "atk-" + (attacks.length + 1),
        target: a.related_ids,
        based_on_adverse_id: a.adverse_id,
        argument: "對方可能主張：" + a.description,
        severity: a.severity,
      });
    }
    for (const o of list(input.opponent_arguments).map(txt).filter(Boolean)) {
      attacks.push({ attack_id: "atk-" + (attacks.length + 1), target: [], based_on_adverse_id: null, argument: "對方已提出／預期提出：" + o, severity: "medium" });
    }
    const r1 = priorRound(input, 1);
    h.trace.add("read_round1", r1 ? "已讀取第 1 輪己方主張。" : "未附第 1 輪結果，直接依案件輸入分析。");
    h.trace.add("build_attacks", "整理對方可能攻擊 " + attacks.length + " 項。");
    return {
      output: {
        attacks,
        anticipated_opponent_arguments: list(input.opponent_arguments).map(txt).filter(Boolean),
        round1_argument_count: r1 ? list(r1.summary && r1.summary.arguments).length : 0,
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
