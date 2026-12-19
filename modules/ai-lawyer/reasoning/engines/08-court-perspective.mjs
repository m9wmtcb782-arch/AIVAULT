/**
 * 08 法院觀點及爭點預測引擎。
 * 硬性規則：不得宣稱能確定預測法官裁判（no_deterministic_ruling_prediction），
 * 只以爭點為中心、可能性方式描述法院可能關注的問題。
 */
import { defineEngine, priorRound } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";

export const NO_DETERMINISTIC_RULING_PREDICTION_NOTICE =
  "本分析僅整理法院可能關注的爭點與疑問，屬可能性與爭點導向的推測，不代表、也不能確定預測法官的裁判結果。";

const engine = await defineEngine({
  engineId: "08-court-perspective",
  name: "08 法院觀點及爭點預測引擎",
  description: "從法院角度整理可能的爭點、法院可能要求說明或補正之處；不做確定性的裁判預測。",
  analyze(input, h) {
    const issues = [...new Set([...list(input.legal_issues).map(txt), ...list(input.claims).map((c) => txt(c.statement))].filter(Boolean))];
    const r2 = priorRound(input, 2);
    const predicted = issues.map((issue, i) => ({
      issue_id: "court-issue-" + (i + 1),
      issue,
      framing: "ISSUE_FOCUSED_POSSIBILITY",
      likelihood_label: "UNCERTAIN",
      court_may_examine: ["請求權或抗辯的法律依據及其適用版本", "支持該爭點的事實與證據之真實性與證明力", "舉證責任分配"],
      verification_status: "NOT VERIFIED",
    }));
    const questions = [];
    for (const c of list(input.claims)) {
      const cid = txt(c.id) || "claim";
      const supported = list(input.evidence).some((e) => list(e.supports_claims).includes(cid) && e.available !== false);
      if (!supported) questions.push({ question_id: "cq-" + (questions.length + 1), question: "主張「" + txt(c.statement) + "」有何證據支持？", related_ids: [cid] });
    }
    for (const f of list(input.facts)) {
      if (f && f.disputed) questions.push({ question_id: "cq-" + (questions.length + 1), question: "有爭執的事實「" + txt(f.statement) + "」如何證明？", related_ids: [txt(f.id)].filter(Boolean) });
    }
    if (!questions.length) questions.push({ question_id: "cq-1", question: "各項主張的法律依據與證據關聯為何？", related_ids: [] });
    h.trace.add("court_perspective", "整理法院可能關注的爭點 " + predicted.length + " 項、可能提問 " + questions.length + " 項。");
    h.trace.add("no_deterministic_prediction", NO_DETERMINISTIC_RULING_PREDICTION_NOTICE);
    return {
      output: {
        predicted_issues: predicted,
        court_questions: questions,
        round2_attack_count: r2 ? list(r2.summary && r2.summary.attacks).length : 0,
        no_deterministic_ruling_prediction: true,
        ruling_prediction: null,
        prediction_notice: NO_DETERMINISTIC_RULING_PREDICTION_NOTICE,
      },
      uncertainties: [{ uncertainty_id: "08-u-court", kind: "assumption", description: "法院觀點為爭點導向的可能性推測，不能預測裁判結果。", severity: "medium" }],
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
