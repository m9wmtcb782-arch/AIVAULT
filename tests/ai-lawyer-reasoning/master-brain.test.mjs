// 藍圖第 7 章 Master Brain 編排骨架測試，以及第 6 章六輪辯論每輪紀錄測試。
import test from "node:test";
import assert from "node:assert/strict";
import { runMasterBrain, buildProactiveFollowUps, buildKnowledgeDispatch } from "../../modules/ai-lawyer/reasoning/orchestrator/master-brain.mjs";
import { runSixRoundDebate } from "../../modules/ai-lawyer/reasoning/orchestrator/six-round-debate.mjs";
import * as entry from "../../modules/ai-lawyer/reasoning/index.mjs";
import { STANDARD_FIELDS_20 } from "../../modules/ai-lawyer/reasoning/core/blueprint-contract.mjs";
import { syntheticCase, ctx, exhaustedAdapter } from "./helpers.mjs";

test("[contract] index.mjs 匯出 Master Brain", () => {
  assert.equal(typeof entry.runMasterBrain, "function");
  assert.equal(typeof entry.buildKnowledgeDispatch, "function");
});

test("[contract] 第 6 章：每輪都記錄 input / output / data_citations / revision_reason", async () => {
  const d = await runSixRoundDebate(syntheticCase(), ctx());
  for (const r of d.rounds) {
    assert.ok(r.input && r.input.case && r.input.case.case_summary, "round " + r.round + " input");
    assert.ok(r.output && typeof r.output === "object", "round " + r.round + " output");
    assert.ok(Array.isArray(r.data_citations) && r.data_citations.length >= 1, "round " + r.round + " data_citations");
    assert.ok(typeof r.revision_reason === "string" && r.revision_reason.length > 0, "round " + r.round + " revision_reason");
    assert.equal(r.input.prior_rounds.length, r.round - 1);
    for (const c of r.data_citations) assert.equal(c.citation, null, "pending 來源不得有引用內容");
  }
  assert.equal(new Set(d.rounds.map((r) => r.revision_reason)).size, 6);
});

test("[contract] Master Brain：主動追問因事實缺漏、證據未查證、時效日期不確定而觸發", async () => {
  const fu = buildProactiveFollowUps(syntheticCase());
  const triggers = new Set(fu.map((q) => q.trigger));
  assert.ok(triggers.has("missing_facts"), "f3 無日期");
  assert.ok(triggers.has("unverified_evidence"));
  assert.ok(triggers.has("uncertain_limitation_date"));
  const complete = buildProactiveFollowUps(syntheticCase({
    facts: [{ id: "f1", statement: "合成", date: "2025-01-01" }],
    evidence: [{ id: "e1", description: "合成", authenticity_status: "verified" }],
    key_dates: { event_date: "2025-01-01", knowledge_date: "2025-01-02" },
  }));
  assert.equal(complete.length, 0);
});

test("[contract] Master Brain：三層知識調度契約對齊 PR #157，且不發出網路或付費呼叫", () => {
  const d = buildKnowledgeDispatch(syntheticCase(), { request_live_search: true });
  assert.equal(d.fixed_knowledge_base.data_layer, "FIXED_LEGAL_KNOWLEDGE");
  assert.equal(d.live_web_search.data_layer, "LIVE_RESEARCH");
  assert.equal(d.case_memory.data_layer, "CASE_MEMORY");
  assert.equal(d.live_web_search.executed, false);
  assert.equal(d.network_calls_performed, 0);
  assert.equal(d.paid_api_calls_performed, 0);
  assert.deepEqual(d.standard_fields, [...STANDARD_FIELDS_20]);
});

test("[contract] Master Brain：案件記憶跨案件資料會被拒絕（PR #157 assertCaseMemoryScope）", () => {
  const d = buildKnowledgeDispatch(syntheticCase({ knowledge_context: { case_memory: [
    { layer: "CASE_MEMORY", case_id: "synthetic-structural-test-001" },
    { layer: "CASE_MEMORY", case_id: "another-case" },
  ] } }));
  assert.equal(d.case_memory.scope_check.status, "REJECTED");
  assert.equal(d.case_memory.record_count, 0);
});

test("[contract] Master Brain：編排 12 引擎與六輪辯論，輸出附執行與查證狀態、不利事實", async () => {
  const m = await runMasterBrain({ case: syntheticCase() }, ctx());
  assert.equal(m.ok, true, JSON.stringify(m.error));
  assert.equal(m.engines_orchestrated.length, 12);
  assert.deepEqual(m.debate_rounds.map((r) => r.name), ["正方主張", "反方攻擊", "法院觀點", "證據重新檢查", "策略修正", "最終整合"]);
  assert.equal(m.execution_status, "STRUCTURAL_OFFLINE");
  assert.equal(m.ai_reasoning_performed, false);
  assert.equal(m.verification_status, "NOT VERIFIED");
  assert.ok(m.adverse_facts.some((a) => a.adverse_id === "adv-f2"));
  assert.ok(m.proactive_follow_up_questions.length > 0);
  assert.equal(m.requires_human_review, true);
  assert.match(m.not_licensed_attorney_disclaimer, /不得冒充持牌律師/);
  for (const c of m.data_citations) assert.equal(c.citation, null);
});

test("[contract] Master Brain：無效輸入 BLOCKED；免費額度耗盡 MODEL_UNAVAILABLE 且無付費備援", async () => {
  const bad = await runMasterBrain({ case: {} }, ctx());
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, "INVALID_INPUT");
  const { adapter, state } = exhaustedAdapter();
  const m = await runMasterBrain({ case: syntheticCase() }, { ...ctx(), modelAdapter: adapter });
  assert.equal(m.ok, false);
  assert.equal(m.error.code, "FREE_QUOTA_EXHAUSTED");
  assert.equal(m.execution_status, "MODEL_UNAVAILABLE");
  assert.equal(state.paidCalls, 0);
});
