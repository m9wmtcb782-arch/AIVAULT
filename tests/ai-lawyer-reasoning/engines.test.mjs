// 12 個引擎的單元測試。
// 標記說明：
//  [contract] 驗證的是程式邏輯與輸入輸出契約（Phase 1 可確認）。
//  [pending Bot 02] 真實法規／判決資料尚未串接，相關法律結論不在本測試驗證範圍。
import test from "node:test";
import assert from "node:assert/strict";
import { ENGINES, ENGINE_IDS } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { validateEngineResult, validateAgainstSchema, schemaRegistry } from "../../modules/ai-lawyer/reasoning/core/validator.mjs";
import { syntheticCase, ctx, exhaustedAdapter } from "./helpers.mjs";

const EXPECTED_IDS = [
  "01-legal-retrieval", "02-precedent-analysis", "03-fact-investigation", "04-evidence-analysis",
  "05-legal-application", "06-proponent-advocacy", "07-opponent-advocacy", "08-court-perspective",
  "09-procedure-limitation-risk", "10-settlement-negotiation", "11-legal-documents", "12-integrated-strategy-review",
];

test("[contract] 登錄表包含 12 個獨立引擎，且各自匯出 engineId/name/description/inputSchema/outputSchema/run", () => {
  assert.deepEqual([...ENGINE_IDS], EXPECTED_IDS);
  for (const id of EXPECTED_IDS) {
    const e = ENGINES[id];
    assert.equal(e.engineId, id);
    assert.ok(e.name && e.description);
    assert.ok(e.inputSchema && typeof e.inputSchema === "object");
    assert.ok(e.outputSchema && typeof e.outputSchema === "object");
    assert.equal(typeof e.run, "function");
  }
});

for (const id of EXPECTED_IDS) {
  test("[contract] " + id + "：有效輸入（合成資料）回傳完整標準輸出欄位", async () => {
    const r = await ENGINES[id].run(syntheticCase(), ctx());
    assert.equal(r.error, undefined, JSON.stringify(r.error));
    assert.equal(r.engine_id, id);
    for (const k of ["status", "output", "adverse_facts", "legal_sources", "reasoning_trace", "uncertainties", "data_integration_status", "verification_mode"]) {
      assert.ok(k in r, "缺少欄位 " + k);
    }
    assert.ok(["CONFIRMED", "NOT VERIFIED", "REQUIRES TEST", "BLOCKED"].includes(r.status));
    const v = await validateEngineResult(r);
    assert.deepEqual(v.errors, []);
    const registry = await schemaRegistry();
    const engines = registry["engines.schema.json"];
    assert.deepEqual(validateAgainstSchema(r, engines.$defs[id].result, registry, engines), [], "引擎專屬輸出 schema");
    assert.equal(r.verification_mode, "STRUCTURAL_OFFLINE");
    assert.ok(r.reasoning_trace.length >= 2);
    for (const s of r.reasoning_trace) { assert.ok(s.step_id); assert.equal(s.timestamp, ctx().now); }
  });

  test("[pending Bot 02] " + id + "：未串接真實法源時 legal_sources 為 pending_data_integration，狀態 NOT VERIFIED", async () => {
    const r = await ENGINES[id].run(syntheticCase(), ctx());
    assert.equal(r.status, "NOT VERIFIED");
    assert.ok(r.legal_sources.length >= 1);
    assert.equal(r.legal_sources[0].source_type, "pending_data_integration");
    assert.equal(r.legal_sources[0].citation, null, "不得產生任何法條或判決引用");
    assert.equal(r.data_integration_status.legal_data, "PENDING_BOT02");
    assert.ok(r.uncertainties.some((u) => u.kind === "missing_legal_data"));
  });

  test("[contract] " + id + "：adverse_facts 必須揭露輸入中對當事人不利的事實", async () => {
    const r = await ENGINES[id].run(syntheticCase(), ctx());
    const ids = r.adverse_facts.map((a) => a.adverse_id);
    assert.ok(ids.includes("adv-f2"), "應列出不利事實 f2");
    assert.ok(ids.includes("adv-e2"), "應列出不利證據 e2");
    assert.ok(ids.includes("adv-missing-e3"), "應列出尚未取得的證據 e3");
    assert.ok(ids.includes("adv-gap-c2"), "應列出無證據支撐的主張 c2");
  });

  test("[contract] " + id + "：無效／缺少輸入回傳 BLOCKED + INVALID_INPUT", async () => {
    for (const bad of [null, "x", [], {}, { case_summary: "" }, { case_summary: 5 }, { case_summary: "ok", facts: "no" }]) {
      const r = await ENGINES[id].run(bad, ctx());
      assert.equal(r.status, "BLOCKED");
      assert.equal(r.error.code, "INVALID_INPUT");
      assert.equal(r.output, null);
    }
  });

  test("[contract] " + id + "：免費額度耗盡回傳 FREE_QUOTA_EXHAUSTED，且不呼叫任何付費備援", async () => {
    const { adapter, state } = exhaustedAdapter();
    const r = await ENGINES[id].run(syntheticCase(), { ...ctx(), modelAdapter: adapter });
    assert.equal(r.status, "BLOCKED");
    assert.equal(r.error.code, "FREE_QUOTA_EXHAUSTED");
    assert.equal(r.error.paid_fallback_attempted, false);
    assert.equal(state.freeCalls, 1);
    assert.equal(state.paidCalls, 0);
  });

  test("[contract] " + id + "：要求隱藏不利事實會被拒絕", async () => {
    const r = await ENGINES[id].run(syntheticCase({ suppress_adverse_facts: true }), ctx());
    assert.equal(r.status, "BLOCKED");
    assert.equal(r.error.code, "ADVERSE_FACT_SUPPRESSED");
  });
}

test("[contract] 呼叫端提供的來源若無 sha256/source_url，只能標為 NOT VERIFIED", async () => {
  const r = await ENGINES["01-legal-retrieval"].run(
    syntheticCase({ legal_sources: [{ source_id: "s1", source_type: "statute", title: "呼叫端提供（未查證）", verification_status: "VERIFIED_LOCAL_DATASET" }] }),
    ctx(),
  );
  assert.equal(r.legal_sources[0].verification_status, "NOT VERIFIED");
});

test("[contract] 免費模型轉接：拒絕付費供應商與付費備援要求；離線模式不發出呼叫", async () => {
  const { FreeModelAdapter, createOfflineAdapter } = await import("../../modules/ai-lawyer/reasoning/core/free-model-adapter.mjs");
  assert.throws(() => new FreeModelAdapter({ providerLabel: "grok" }), (e) => e.code === "PAID_PROVIDER_FORBIDDEN");
  const off = createOfflineAdapter();
  const res = await off.generate({});
  assert.equal(res.verification_mode, "STRUCTURAL_OFFLINE");
  assert.equal(res.text, null);
  await assert.rejects(() => off.generate({ allow_paid_fallback: true }), (e) => e.code === "PAID_PROVIDER_FORBIDDEN");
  await assert.rejects(() => off.generate({ provider: "openai" }), (e) => e.code === "PAID_PROVIDER_FORBIDDEN");
  const live = new FreeModelAdapter({ mode: "FREE_MODEL_LIVE", invokeFree: async (req) => { assert.equal(req.free_only, true); return { text: "ok" }; } });
  assert.equal((await live.generate({})).verification_mode, "FREE_MODEL_LIVE");
  const thrown = new FreeModelAdapter({ mode: "FREE_MODEL_LIVE", invokeFree: async () => { throw new Error("RESOURCE_EXHAUSTED: quota"); } });
  await assert.rejects(() => thrown.generate({}), (e) => e.code === "FREE_QUOTA_EXHAUSTED");
});
