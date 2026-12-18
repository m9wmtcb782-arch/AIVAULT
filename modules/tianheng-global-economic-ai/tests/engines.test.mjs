import test from "node:test";
import assert from "node:assert/strict";
import { TIANHENG_ECONOMIC_ENGINES, getEconomicEngine } from "../src/engine-manifest.mjs";
import { runTianhengEconomicAI } from "../src/orchestrator.mjs";

test("定義十二個唯一且完整的全球經濟 AI 推理引擎", () => {
  assert.equal(TIANHENG_ECONOMIC_ENGINES.length, 12);
  assert.equal(new Set(TIANHENG_ECONOMIC_ENGINES.map((x) => x.id)).size, 12);
  assert.equal(getEconomicEngine("GE12").name, "跨引擎綜合研判與反方覆核");
  for (const engine of TIANHENG_ECONOMIC_ENGINES) {
    assert.ok(engine.mission.length > 20);
    assert.ok(engine.systemPrompt.includes("不得虛構"));
    assert.ok(engine.requiredEvidence.length > 5);
  }
});

test("未核實零費用模型時阻擋且不呼叫模型", async () => {
  let called = false;
  const result = await runTianhengEconomicAI({
    question: "分析全球經濟風險",
    modelAdapter: { generate: async () => { called = true; return {}; } }
  });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.provider_called, false);
  assert.equal(called, false);
  assert.equal(result.results.length, 12);
});

test("合格介接器依序執行十二個不同引擎", async () => {
  const calls = [];
  const adapter = {
    provider: "test-only",
    model: "stub",
    costStatus: "CONFIRMED_FREE",
    paidFallback: false,
    trustedServerContext: true,
    generate: async ({systemPrompt}) => {
      calls.push(systemPrompt);
      return {status:"NOT VERIFIED", findings:[], limitations:["test stub"]};
    }
  };
  const result = await runTianhengEconomicAI({
    question: "分析全球經濟風險",
    context: {evidence:[]},
    modelAdapter: adapter
  });
  assert.equal(calls.length, 12);
  assert.equal(result.results.length, 12);
  assert.equal(new Set(calls).size, 12);
  assert.equal(result.execution_order[0], "GE01");
  assert.equal(result.execution_order[11], "GE12");
});
