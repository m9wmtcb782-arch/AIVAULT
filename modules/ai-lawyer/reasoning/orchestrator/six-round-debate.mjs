/**
 * 六輪閉環辯論編排器
 * 1. 己方主張（03、04、05、06）
 * 2. 對方律師攻擊（07）
 * 3. 法官角度審查（01、02、05、11）
 * 4. 心理及談判分析（08）
 * 5. 法律策略修正（09，納入第 2–4 輪）
 * 6. 最終攻防報告（10、12）
 * 每一輪的輸出、不利事實與不確定性都會傳給下一輪；不利事實只會累積，不會被移除。
 */
import { ENGINES } from "../engines/index.mjs";
import { STATUS, toEngineError } from "../core/errors.mjs";
import { validateCaseInput, validateDef } from "../core/validator.mjs";
import { mergeAdverseFacts, assertAdverseFactsPreserved, NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";
import { createOfflineAdapter } from "../core/free-model-adapter.mjs";

export const ROUND_PLAN = Object.freeze([
  { round: 1, name: "己方主張", engines: ["03-fact-investigation", "04-evidence-analysis", "05-legal-application", "06-proponent-advocacy"] },
  { round: 2, name: "對方律師攻擊", engines: ["07-opponent-advocacy"] },
  { round: 3, name: "法官角度審查", engines: ["01-legal-retrieval", "02-precedent-analysis", "05-legal-application", "11-litigation-risk"] },
  { round: 4, name: "心理及談判分析", engines: ["08-psychology-negotiation"] },
  { round: 5, name: "法律策略修正", engines: ["09-debate-strategy"] },
  { round: 6, name: "最終攻防報告", engines: ["10-legal-documents", "12-resolution-strategy"] },
]);

function mergeUncertainties(...groups) {
  const out = [];
  const seen = new Set();
  for (const g of groups) for (const u of g || []) {
    if (u && !seen.has(u.uncertainty_id)) { seen.add(u.uncertainty_id); out.push(u); }
  }
  return out;
}

function summarize(round, results) {
  const by = Object.fromEntries(results.map((r) => [r.engine_id, r.output || {}]));
  switch (round) {
    case 1:
      return { arguments: (by["06-proponent-advocacy"] || {}).arguments || [], timeline: (by["03-fact-investigation"] || {}).timeline || [], evidence_gaps: (by["04-evidence-analysis"] || {}).gaps || [], issues: (by["05-legal-application"] || {}).issues || [] };
    case 2:
      return { attacks: (by["07-opponent-advocacy"] || {}).attacks || [] };
    case 3:
      return { retrieval: by["01-legal-retrieval"] || {}, precedents: (by["02-precedent-analysis"] || {}).analysis_status || null, risks: (by["11-litigation-risk"] || {}).risks || [], judge_review_note: (by["11-litigation-risk"] || {}).judge_review_note || null };
    case 4:
      return { negotiation_options: (by["08-psychology-negotiation"] || {}).negotiation_options || [], hypotheses: (by["08-psychology-negotiation"] || {}).hypotheses || [] };
    case 5:
      return { revisions: (by["09-debate-strategy"] || {}).revisions || [], strategy_points: (by["09-debate-strategy"] || {}).strategy_points || [], incorporated_rounds: (by["09-debate-strategy"] || {}).incorporated_rounds || [] };
    case 6:
      return { document: (by["10-legal-documents"] || {}).document || null, resolution: by["12-resolution-strategy"] || {} };
    default:
      return {};
  }
}

/**
 * @param {object} caseInput LegalCaseInput
 * @param {object} [context] { modelAdapter, now, debateId }
 */
export async function runSixRoundDebate(caseInput, context = {}) {
  const adapter = context.modelAdapter || createOfflineAdapter();
  const ctx = { ...context, modelAdapter: adapter };
  const debateId = context.debateId || (caseInput && caseInput.case_id) || "debate-" + Date.now();
  const verificationMode = adapter.verificationMode || "STRUCTURAL_OFFLINE";
  try {
    await validateCaseInput(caseInput);
  } catch (err) {
    return {
      debate_id: debateId,
      status: STATUS.BLOCKED,
      rounds: [],
      final_report: { adverse_facts_summary: [], uncertainty_list: [], requires_human_review: true, not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER },
      adverse_facts: [],
      uncertainties: [],
      requires_human_review: true,
      not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      verification_mode: verificationMode,
      error: toEngineError(err, null),
    };
  }

  const rounds = [];
  let adverse = [];
  let uncertainties = [];
  let blocked = null;

  for (const plan of ROUND_PLAN) {
    const carriedIds = adverse.map((a) => a.adverse_id);
    const roundInput = {
      ...caseInput,
      debate_context: {
        current_round: plan.round,
        rounds: rounds.map((r) => ({ round: r.round, name: r.name, summary: r.summary, adverse_facts: r.adverse_facts, uncertainties: r.uncertainties })),
        adverse_facts: adverse,
        uncertainties,
      },
    };
    const results = [];
    for (const id of plan.engines) results.push(await ENGINES[id].run(roundInput, ctx));
    const failed = results.find((r) => r.error);
    const roundAdverse = mergeAdverseFacts(adverse, ...results.map((r) => r.adverse_facts));
    assertAdverseFactsPreserved(adverse, roundAdverse, "第 " + plan.round + " 輪");
    const roundUnc = mergeUncertainties(uncertainties, ...results.map((r) => r.uncertainties));
    const roundResult = {
      round: plan.round,
      name: plan.name,
      engines_used: plan.engines,
      status: failed ? STATUS.BLOCKED : STATUS.NOT_VERIFIED,
      engine_results: results,
      summary: summarize(plan.round, results),
      adverse_facts: roundAdverse,
      uncertainties: roundUnc,
      carried_adverse_fact_ids: carriedIds,
      prior_round_refs: rounds.map((r) => r.round),
      received_uncertainty_ids: uncertainties.map((u) => u.uncertainty_id),
    };
    if (failed) roundResult.error = failed.error;
    rounds.push(roundResult);
    adverse = roundAdverse;
    uncertainties = roundUnc;
    if (failed) { blocked = failed.error; break; }
  }

  const last = rounds[rounds.length - 1];
  const doc = last && last.round === 6 ? last.summary.document : null;
  const resolution = last && last.round === 6 ? last.summary.resolution : null;
  const finalReport = {
    adverse_facts_summary: adverse,
    uncertainty_list: uncertainties,
    document_draft: doc,
    resolution,
    round_summaries: rounds.map((r) => ({ round: r.round, name: r.name, status: r.status })),
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    legal_data_status: "PENDING_BOT02",
    note: "本報告為 AI 輔助結構分析；尚未串接真實法規／判決資料，法律結論均 NOT VERIFIED。",
  };
  const result = {
    debate_id: debateId,
    status: blocked ? STATUS.BLOCKED : STATUS.NOT_VERIFIED,
    rounds,
    final_report: finalReport,
    adverse_facts: adverse,
    uncertainties,
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    verification_mode: verificationMode,
  };
  if (blocked) result.error = blocked;
  if (!blocked) {
    const errs = await validateDef(result, "common.schema.json", "SixRoundDebateResult");
    if (errs.length) { result.status = STATUS.BLOCKED; result.error = { code: "ENGINE_EXECUTION_FAILED", message: "辯論結果不符合規格", details: { errors: errs }, engine_id: null, paid_fallback_attempted: false }; }
  }
  return result;
}
