// 六輪閉環辯論編排器測試。
//  [contract] 驗證輪次順序、引擎配置、狀態傳遞與不利事實保存。
//  [pending Bot 02] 辯論中的法律結論品質須待真實法規／判決資料串接後驗證。
import test from "node:test";
import assert from "node:assert/strict";
import { runSixRoundDebate, ROUND_PLAN } from "../../modules/ai-lawyer/reasoning/orchestrator/six-round-debate.mjs";
import { validateDef } from "../../modules/ai-lawyer/reasoning/core/validator.mjs";
import { syntheticCase, ctx, exhaustedAdapter } from "./helpers.mjs";

test("[contract] 六輪順序與各輪引擎配置正確", async () => {
  assert.deepEqual(ROUND_PLAN.map((r) => r.name), ["正方主張", "反方攻擊", "法院觀點", "證據重新檢查", "策略修正", "最終整合"]);
  assert.deepEqual(ROUND_PLAN.map((r) => r.engines), [
    ["03-fact-investigation", "04-evidence-analysis", "05-legal-application", "06-proponent-advocacy"],
    ["07-opponent-advocacy"],
    ["08-court-perspective"],
    ["04-evidence-analysis", "03-fact-investigation"],
    ["09-procedure-limitation-risk", "10-settlement-negotiation"],
    ["11-legal-documents", "12-integrated-strategy-review"],
  ]);
  const d = await runSixRoundDebate(syntheticCase(), ctx());
  assert.equal(d.error, undefined, JSON.stringify(d.error));
  assert.equal(d.rounds.length, 6);
  assert.deepEqual(d.rounds.map((r) => r.engine_results.map((e) => e.engine_id)), ROUND_PLAN.map((r) => r.engines));
  assert.deepEqual(await validateDef(d, "common.schema.json", "SixRoundDebateResult"), []);
});

test("[contract] 每一輪都收到前一輪累積的不利事實（carried_adverse_fact_ids）", async () => {
  const d = await runSixRoundDebate(syntheticCase(), ctx());
  for (let i = 1; i < 6; i++) {
    const prev = d.rounds[i - 1].adverse_facts.map((a) => a.adverse_id);
    assert.deepEqual(d.rounds[i].carried_adverse_fact_ids, prev, "第 " + (i + 1) + " 輪");
    assert.deepEqual(d.rounds[i].prior_round_refs, Array.from({ length: i }, (_, k) => k + 1));
  }
});

test("[contract] 不利事實跨輪只增不減，並完整出現在最終報告", async () => {
  const d = await runSixRoundDebate(syntheticCase(), ctx());
  for (let i = 1; i < 6; i++) {
    const prev = new Set(d.rounds[i - 1].adverse_facts.map((a) => a.adverse_id));
    const cur = new Set(d.rounds[i].adverse_facts.map((a) => a.adverse_id));
    for (const id of prev) assert.ok(cur.has(id), "第 " + (i + 1) + " 輪遺失 " + id);
  }
  const finalIds = d.final_report.adverse_facts_summary.map((a) => a.adverse_id);
  for (const id of ["adv-f2", "adv-e2", "adv-missing-e3", "adv-gap-c2", "adv-07-opp-1", "adv-09-procedure"]) assert.ok(finalIds.includes(id), id);
});

test("[contract] 不確定性逐輪傳遞", async () => {
  const d = await runSixRoundDebate(syntheticCase(), ctx());
  for (let i = 1; i < 6; i++) {
    const prev = d.rounds[i - 1].uncertainties.map((u) => u.uncertainty_id);
    for (const id of prev) assert.ok(d.rounds[i].received_uncertainty_ids.includes(id));
  }
  assert.ok(d.final_report.uncertainty_list.some((u) => u.kind === "missing_legal_data"));
});

test("[contract] 第 2 輪讀到第 1 輪正方主張；第 3 輪為法院觀點且不做確定性裁判預測", async () => {
  const d = await runSixRoundDebate(syntheticCase(), ctx());
  const r2 = d.rounds[1].engine_results[0];
  assert.ok(r2.output.round1_argument_count > 0);
  assert.ok(d.rounds[1].summary.attacks.length > 0);
  assert.equal(d.rounds[2].output.no_deterministic_ruling_prediction, true);
  assert.equal(d.rounds[2].output.ruling_prediction, null);
});

test("[contract] 第 5 輪策略修正保留先前所有不利事項，並附期限計算依據", async () => {
  const d = await runSixRoundDebate(syntheticCase(), ctx());
  const ids = new Set(d.rounds[4].adverse_facts.map((a) => a.adverse_id));
  for (const a of d.rounds[3].adverse_facts) assert.ok(ids.has(a.adverse_id), a.adverse_id);
  for (const c of d.rounds[4].output.deadline_calculations) {
    assert.ok(c.calculation_basis);
    assert.ok(Array.isArray(c.pending_verification_conditions) && c.pending_verification_conditions.length > 0);
  }
});

test("[contract] 第 6 輪最終報告：不利事實摘要、不確定性清單、人工覆核、非律師聲明、文書草稿", async () => {
  const d = await runSixRoundDebate(syntheticCase(), ctx());
  const f = d.final_report;
  assert.ok(f.adverse_facts_summary.length > 0);
  assert.ok(f.uncertainty_list.length > 0);
  assert.equal(f.requires_human_review, true);
  assert.match(f.not_licensed_attorney_disclaimer, /不得冒充持牌律師/);
  assert.equal(f.document_draft.requires_human_review, true);
  assert.ok(f.document_draft.adverse_facts.some((a) => a.adverse_id === "adv-f2"));
  assert.ok(f.integrated_review.review_checklist.length > 0);
  assert.equal(f.citation_consistency_check.performed, true);
  assert.equal(d.requires_human_review, true);
  assert.equal(d.verification_mode, "STRUCTURAL_OFFLINE");
});

test("[pending Bot 02] 辯論整體狀態為 NOT VERIFIED（法律資料待串接），不宣稱法律結論成立", async () => {
  const d = await runSixRoundDebate(syntheticCase(), ctx());
  assert.equal(d.status, "NOT VERIFIED");
  assert.equal(d.final_report.legal_data_status, "PENDING_BOT02");
  for (const r of d.rounds) for (const e of r.engine_results) assert.equal(e.legal_sources[0].citation, null);
});

test("[contract] 無效案件輸入：BLOCKED + INVALID_INPUT", async () => {
  const d = await runSixRoundDebate({ facts: [] }, ctx());
  assert.equal(d.status, "BLOCKED");
  assert.equal(d.error.code, "INVALID_INPUT");
  assert.equal(d.rounds.length, 0);
});

test("[contract] 免費額度耗盡：辯論在第 1 輪停止並回報 FREE_QUOTA_EXHAUSTED，無付費備援", async () => {
  const { adapter, state } = exhaustedAdapter();
  const d = await runSixRoundDebate(syntheticCase(), { ...ctx(), modelAdapter: adapter });
  assert.equal(d.status, "BLOCKED");
  assert.equal(d.error.code, "FREE_QUOTA_EXHAUSTED");
  assert.equal(d.rounds.length, 1);
  assert.equal(state.paidCalls, 0);
});
