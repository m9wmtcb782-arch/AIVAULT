import { opponentBriefForInput } from "../engines/07-opponent-advocacy.mjs";
/**
 * 六輪閉環辯論編排器（藍圖第 6 章）
 * 1. 正方主張（03、04、05、06）
 * 2. 反方攻擊（07）
 * 3. 法院觀點（08）
 * 4. 證據重新檢查（04、03）
 * 5. 策略修正（09、10）
 * 6. 最終整合（11、12）
 *
 * 每一輪都記錄並保留 input（輸入）、output（輸出）、data_citations（資料引用）、
 * revision_reason（修正原因）；不利事實跨輪只累積、不刪除。
 */
import { tagEngineProvenance, summarizeProvenance } from "../core/provenance-tagger.mjs";
import { ENGINES } from "../engines/index.mjs";
import { STATUS, toEngineError } from "../core/errors.mjs";
import { validateCaseInput, validateDef } from "../core/validator.mjs";
import { mergeAdverseFacts, assertAdverseFactsPreserved, NOT_LICENSED_ATTORNEY_DISCLAIMER, normalizeLegalSources } from "../core/guardrails.mjs";
import { createOfflineAdapter } from "../core/free-model-adapter.mjs";
import { executionStatusFromModel, executionNotice, assertNotImpersonatingAI } from "../core/execution-status.mjs";
import { analysisStatusToBlueprint, toBlueprintVerification } from "../core/blueprint-contract.mjs";

export const ROUND_PLAN = Object.freeze([
  { round: 1, name: "正方主張", engines: ["03-fact-investigation", "04-evidence-analysis", "05-legal-application", "06-proponent-advocacy"], revision_reason: "初始輪：依案件輸入建立正方主張，無前輪修正。" },
  { round: 2, name: "反方攻擊", engines: ["07-opponent-advocacy"], revision_reason: "依第 1 輪正方主張，從對方立場檢驗抗辯與攻擊點。" },
  { round: 3, name: "法院觀點", engines: ["08-court-perspective"], revision_reason: "依第 1–2 輪攻防，從法院角度整理可能爭點；不做確定性裁判預測。" },
  { round: 4, name: "證據重新檢查", engines: ["04-evidence-analysis", "03-fact-investigation"], revision_reason: "依第 2 輪攻擊與第 3 輪法院可能提問，重新檢查證據真實性、證明力與事實缺漏。" },
  { round: 5, name: "策略修正", engines: ["09-procedure-limitation-risk", "10-settlement-negotiation"], revision_reason: "依第 2–4 輪的攻擊、法院觀點與證據重新檢查結果，修正程序風險評估與和解／解決方案。" },
  { round: 6, name: "最終整合", engines: ["11-legal-documents", "12-integrated-strategy-review"], revision_reason: "整合第 1–5 輪結果，產生文件草稿、引用一致性檢查與最終覆核清單。" },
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
      return { predicted_issues: (by["08-court-perspective"] || {}).predicted_issues || [], court_questions: (by["08-court-perspective"] || {}).court_questions || [], no_deterministic_ruling_prediction: true, ruling_prediction: null };
    case 4:
      return {
        evidence_items: (by["04-evidence-analysis"] || {}).evidence_items || [],
        unverified_authenticity_or_probative_ids: (by["04-evidence-analysis"] || {}).unverified_authenticity_or_probative_ids || [],
        evidence_gaps: (by["04-evidence-analysis"] || {}).gaps || [],
        missing_information: (by["03-fact-investigation"] || {}).missing_information || [],
        interview_questions: (by["03-fact-investigation"] || {}).interview_questions || [],
      };
    case 5:
      return { deadline_calculations: (by["09-procedure-limitation-risk"] || {}).deadline_calculations || [], risks: (by["09-procedure-limitation-risk"] || {}).risks || [], options: (by["10-settlement-negotiation"] || {}).options || [], recommendation: (by["10-settlement-negotiation"] || {}).recommendation || null };
    case 6:
      return { document: (by["11-legal-documents"] || {}).document || null, citation_consistency_check: (by["11-legal-documents"] || {}).citation_consistency_check || null, integrated_review: by["12-integrated-strategy-review"] || {} };
    default:
      return {};
  }
}

function dataCitations(results, fallbackInput) {
  const out = [];
  const seen = new Set();
  const all = results.length ? results.flatMap((r) => list(r.legal_sources)) : normalizeLegalSources(fallbackInput || {}, "debate");
  for (const s of all) {
    const key = [s.source_id, s.record_id || "", s.verification_status].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...s, blueprint_verification_status: s.blueprint_verification_status || toBlueprintVerification(s.verification_status) });
  }
  return out;
}
const list = (v) => (Array.isArray(v) ? v : []);

function emptyReport() {
  return { adverse_facts_summary: [], uncertainty_list: [], requires_human_review: true, not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER };
}

function roundResultSummarySafe(n, results) { try { return summarize(n, results); } catch (_) { return { round: n }; } }

/**
 * @param {object} caseInput LegalCaseInput
 * @param {object} [context] { modelAdapter, now, debateId }
 */
export async function runSixRoundDebate(caseInput, context = {}) {
  const adapter = context.modelAdapter || createOfflineAdapter();
  const ctx = { ...context, modelAdapter: adapter };
  const debateId = context.debateId || (caseInput && caseInput.case_id) || "debate-" + Date.now();
  const verificationMode = adapter.verificationMode || "STRUCTURAL_OFFLINE";
  const executionStatus = verificationMode === "STRUCTURAL_OFFLINE" ? "STRUCTURAL_OFFLINE" : "RULE_ONLY";
  try {
    await validateCaseInput(caseInput);
  } catch (err) {
    return {
      debate_id: debateId,
      status: STATUS.BLOCKED,
      rounds: [],
      final_report: emptyReport(),
      adverse_facts: [],
      uncertainties: [],
      requires_human_review: true,
      not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      verification_mode: verificationMode,
      execution_status: executionStatus,
      ai_reasoning_performed: false,
      error: toEngineError(err, null),
    };
  }

  const rounds = [];
  let adverse = [];
  let uncertainties = [];
  let blocked = null;
  const caseSnapshot = JSON.parse(JSON.stringify({ ...caseInput, debate_context: undefined }));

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
    const roundExecution = failed && failed.error && failed.error.code === "FREE_QUOTA_EXHAUSTED"
      ? "MODEL_UNAVAILABLE"
      : results.some((r) => r.execution_status === "MODEL_AVAILABLE") ? "MODEL_AVAILABLE" : executionStatusFromModel({ verification_mode: verificationMode });
    const roundResult = {
      round: plan.round,
      name: plan.name,
      engines_used: plan.engines,
      status: failed ? STATUS.BLOCKED : STATUS.NOT_VERIFIED,
      verification_status: failed ? "PENDING" : "NOT VERIFIED",
      execution_status: roundExecution,
      ai_reasoning_performed: roundExecution === "MODEL_AVAILABLE",
      input: {
        case: caseSnapshot,
        prior_rounds: rounds.map((r) => ({ round: r.round, name: r.name, summary: r.summary })),
        carried_adverse_facts: adverse,
        carried_uncertainties: uncertainties,
      },
      output: summarize(plan.round, results),
      data_citations: dataCitations(results, caseInput),
      revision_reason: plan.revision_reason,
      engine_results: results,
      ...(() => {
        // Wave 16：有對造書狀時，第 2 輪納入對造主張、未查證引用與衝突；第 4 輪標記需查證與反駁的項目。沒有書狀時不新增欄位。
        if (plan.round !== 2 && plan.round !== 4) return {};
        const a = opponentBriefForInput(caseInput);
        if (!a) return {};
        if (plan.round === 2) return { opponent_brief_stress_test: { opponent_claims: a.opponent_claims, unverified_opponent_citations: a.unverified_opponent_citations, conflicts_with_our_case: a.conflicts_with_our_case, rebuttal_angles: a.rebuttal_angles, brief_confirmed: a.brief_confirmed, execution_status: "RULE_ONLY", verification_status: "REQUIRES REVIEW" } };
        return { opponent_brief_evidence_recheck: {
          unverified_opponent_citations: a.unverified_opponent_citations.map((c) => ({ ...c, flag: "EVIDENCE_VERIFICATION_REQUIRED", note: "對造引用尚未查證，須經 Bot 02 或官方來源查證。" })),
          conflicts_with_our_case: a.conflicts_with_our_case.map((c) => ({ ...c, flag: "REBUTTAL_EVIDENCE_RECHECK_REQUIRED", note: "與我方時間軸或證據有衝突，須重新檢查證據並準備反駁。" })),
          source_round: 2,
          execution_status: "RULE_ONLY",
          verification_status: "REQUIRES REVIEW",
        } };
      })(),
      summary: summarize(plan.round, results),
      adverse_facts: roundAdverse,
      uncertainties: roundUnc,
      carried_adverse_fact_ids: carriedIds,
      prior_round_refs: rounds.map((r) => r.round),
      ...(() => {
        const entries = [];
        for (const r of results) entries.push(...(Array.isArray(r.provenance_entries) ? r.provenance_entries : tagEngineProvenance(r, caseInput).provenance_entries));
        const concl = tagEngineProvenance({ engine_id: "debate-round-" + plan.round, output: roundResultSummarySafe(plan.round, results) }, {}).provenance_entries.filter((x) => x.kind === "engine_output");
        entries.push(...concl.map((x) => ({ ...x, kind: "debate_round_conclusion" })));
        return { provenance_entries: entries, provenance_summary: summarizeProvenance(entries) };
      })(),
      received_uncertainty_ids: uncertainties.map((u) => u.uncertainty_id),
    };
    if (failed) roundResult.error = failed.error;
    assertNotImpersonatingAI(roundResult);
    rounds.push(roundResult);
    adverse = roundAdverse;
    uncertainties = roundUnc;
    if (failed) { blocked = failed.error; break; }
  }

  const last = rounds[rounds.length - 1];
  const done6 = last && last.round === 6;
  const doc = done6 ? last.summary.document : null;
  const finalReport = {
    adverse_facts_summary: adverse,
    uncertainty_list: uncertainties,
    document_draft: doc,
    citation_consistency_check: done6 ? last.summary.citation_consistency_check : null,
    integrated_review: done6 ? last.summary.integrated_review : null,
    round_summaries: rounds.map((r) => ({ round: r.round, name: r.name, status: r.status, revision_reason: r.revision_reason })),
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    legal_data_status: "PENDING_BOT02",
    note: "本報告為 AI 輔助結構分析；尚未串接真實法規／判決資料，法律結論均 NOT VERIFIED。",
  };
  const debateExecution = rounds.some((r) => r.execution_status === "MODEL_UNAVAILABLE")
    ? "MODEL_UNAVAILABLE"
    : rounds.some((r) => r.execution_status === "MODEL_AVAILABLE") ? "MODEL_AVAILABLE" : executionStatus;
  const result = {
    debate_id: debateId,
    status: blocked ? STATUS.BLOCKED : STATUS.NOT_VERIFIED,
    verification_status: blocked ? "PENDING" : analysisStatusToBlueprint(STATUS.NOT_VERIFIED),
    rounds,
    final_report: finalReport,
    adverse_facts: adverse,
    uncertainties,
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    verification_mode: verificationMode,
    execution_status: debateExecution,
    execution_notice: executionNotice(debateExecution),
    ai_reasoning_performed: debateExecution === "MODEL_AVAILABLE",
  };
  result.provenance_summary = summarizeProvenance(rounds.flatMap((r) => r.provenance_entries || []));
  if (blocked) result.error = blocked;
  if (!blocked) {
    const errs = await validateDef(result, "common.schema.json", "SixRoundDebateResult");
    if (errs.length) { result.status = STATUS.BLOCKED; result.error = { code: "ENGINE_EXECUTION_FAILED", message: "辯論結果不符合規格", details: { errors: errs }, engine_id: null, paid_fallback_attempted: false }; }
  }
  return result;
}
