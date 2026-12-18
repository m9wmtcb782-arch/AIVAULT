import test from "node:test";
import assert from "node:assert/strict";
import { TIANHENG_ECONOMIC_ENGINES, getEconomicEngine, TIANHENG_ECONOMIC_AI_VERSION } from "../src/engine-manifest.mjs";
import { runTianhengEconomicAI } from "../src/orchestrator.mjs";

test("定義二十四個唯一且完整的全球經濟 AI 推理與判斷引擎", () => {
  assert.equal(TIANHENG_ECONOMIC_ENGINES.length, 24);
  assert.equal(new Set(TIANHENG_ECONOMIC_ENGINES.map((x) => x.id)).size, 24);
  assert.equal(TIANHENG_ECONOMIC_AI_VERSION, "0.2.0");
  assert.equal(getEconomicEngine("GE12").name, "第一階段跨引擎綜合研判");
  assert.equal(getEconomicEngine("GE24").name, "第二階段綜合決策與反方裁決");
  assert.equal(TIANHENG_ECONOMIC_ENGINES.filter((x) => x.layer === "ANALYSIS").length, 12);
  assert.equal(TIANHENG_ECONOMIC_ENGINES.filter((x) => x.layer === "JUDGMENT").length, 12);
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
  assert.equal(result.results.length, 24);
});

test("合格介接器依序執行二十四引擎，第二批判斷引擎取得第一批結果", async () => {
  const calls = [];
  const adapter = {
    provider: "test-only",
    model: "stub",
    costStatus: "CONFIRMED_FREE",
    paidFallback: false,
    trustedServerContext: true,
    generate: async ({systemPrompt,userPrompt,maxOutputTokens}) => {
      calls.push({systemPrompt,userPrompt,maxOutputTokens});
      return {status:"NOT VERIFIED", findings:[], limitations:["test stub"]};
    }
  };
  const result = await runTianhengEconomicAI({
    question: "分析全球經濟風險",
    context: {evidence:[]},
    modelAdapter: adapter,
    maxOutputTokens: 999
  });
  assert.equal(calls.length, 24);
  assert.equal(result.results.length, 24);
  assert.equal(new Set(calls.map((x) => x.systemPrompt)).size, 24);
  assert.ok(calls.every((x) => x.maxOutputTokens === 450));
  assert.equal(result.execution_order[0], "GE01");
  assert.equal(result.execution_order[11], "GE12");
  assert.equal(result.execution_order[12], "GE13");
  assert.equal(result.execution_order[23], "GE24");
  assert.match(calls[12].userPrompt, /第一階段 GE01–GE12 分析結果/);
  assert.match(calls[23].userPrompt, /前二十三引擎完整結果/);
});

test("GE12 只接收 GE01–GE11；GE13–GE23 接收第一階段；GE24 接收前二十三結果", async () => {
  const calls = [];
  const adapter = {
    provider: "test-only", model: "stub", costStatus: "CONFIRMED_FREE",
    paidFallback: false, trustedServerContext: true,
    generate: async ({userPrompt}) => {
      calls.push(userPrompt);
      return {status:"NOT VERIFIED", findings:[]};
    }
  };
  await runTianhengEconomicAI({question:"測試",modelAdapter:adapter});
  assert.match(calls[11], /GE01/);
  assert.doesNotMatch(calls[11], /GE12/);
  assert.match(calls[12], /GE12/);
  assert.doesNotMatch(calls[12], /GE13/);
  assert.match(calls[23], /GE23/);
});

test("模型呼叫失敗後停止，不執行後續引擎並標記 BLOCKED", async () => {
  const calls = [];
  const adapter = {
    provider: "test-only", model: "stub", costStatus: "CONFIRMED_FREE",
    paidFallback: false, trustedServerContext: true,
    generate: async ({systemPrompt}) => {
      calls.push(systemPrompt);
      if (calls.length === 3) throw new Error("synthetic failure");
      return {status:"NOT VERIFIED", findings:[]};
    }
  };
  const result = await runTianhengEconomicAI({question:"測試",modelAdapter:adapter});
  assert.equal(calls.length, 3);
  assert.equal(result.results[2].engine_id, "GE03");
  assert.equal(result.results[2].status, "REQUIRES_TEST");
  assert.equal(result.results[3].engine_id, "GE04");
  assert.equal(result.results[3].status, "BLOCKED");
  assert.equal(result.results[23].status, "BLOCKED");
});

test("引擎回報 BLOCKED 時停止後續呼叫", async () => {
  const calls = [];
  const adapter = {
    provider: "test-only", model: "stub", costStatus: "CONFIRMED_FREE",
    paidFallback: false, trustedServerContext: true,
    generate: async () => {
      calls.push(1);
      return {status: calls.length === 2 ? "BLOCKED" : "NOT VERIFIED", findings:[]};
    }
  };
  const result = await runTianhengEconomicAI({question:"測試",modelAdapter:adapter});
  assert.equal(calls.length, 2);
  assert.equal(result.results[1].status, "BLOCKED");
  assert.equal(result.results[2].status, "BLOCKED");
});
