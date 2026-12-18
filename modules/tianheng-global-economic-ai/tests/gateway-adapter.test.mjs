import test from "node:test";
import assert from "node:assert/strict";
import { createGeminiOnlyGatewayAdapter } from "../src/gateway-adapter.mjs";

test("瀏覽器或未受信任環境一律阻擋", async () => {
  let called = false;
  const adapter = createGeminiOnlyGatewayAdapter({
    serverSideTrustedContext: false,
    freeTierVerified: true,
    invoke: async () => { called = true; return {data:{success:true,provider:"gemini",content:"{}"}}; }
  });
  assert.equal(adapter.trustedServerContext, false);
  await assert.rejects(
    () => adapter.generate({systemPrompt:"s",userPrompt:"u"}),
    (error) => error.code === "UNTRUSTED_CLIENT_CONTEXT"
  );
  assert.equal(called, false);
});

test("未核實免費資格時阻擋呼叫", async () => {
  let called = false;
  const adapter = createGeminiOnlyGatewayAdapter({
    serverSideTrustedContext: true,
    invoke: async () => { called = true; return {data:{success:true,provider:"gemini",content:"{}"}}; }
  });
  assert.equal(adapter.costStatus, "NOT_VERIFIED");
  assert.equal(adapter.paidFallback, false);
  await assert.rejects(
    () => adapter.generate({systemPrompt:"s",userPrompt:"u"}),
    (error) => error.code === "FREE_TIER_NOT_VERIFIED"
  );
  assert.equal(called, false);
});

test("請求只允許 Gemini，且驗證回應供應商", async () => {
  let request;
  const adapter = createGeminiOnlyGatewayAdapter({
    serverSideTrustedContext: true,
    freeTierVerified: true,
    invoke: async (name, options) => {
      request = {name,options};
      return {data:{success:true,provider:"gemini",model:"gemini-3.6-flash",fallback:false,content:'{"status":"NOT VERIFIED"}'}};
    }
  });
  const result = await adapter.generate({
    systemPrompt:"獨立引擎",
    userPrompt:"分析",
    maxOutputTokens:500
  });
  assert.equal(result, '{"status":"NOT VERIFIED"}');
  assert.equal(request.name, "ai-gateway");
  assert.deepEqual(request.options.body.allowed_providers, ["gemini"]);
  assert.equal(request.options.body.provider, "gemini");
  assert.equal(request.options.body.max_tokens, 500);
  assert.equal(request.options.body.agent, "tianheng-global-economic-ai");
});

test("若 Gateway 回退或切換供應商，拒絕結果", async () => {
  const adapter = createGeminiOnlyGatewayAdapter({
    serverSideTrustedContext: true,
    freeTierVerified: true,
    invoke: async () => ({data:{success:true,provider:"groq",fallback:true,content:"{}"}})
  });
  await assert.rejects(
    () => adapter.generate({systemPrompt:"s",userPrompt:"u"}),
    /供應商驗證失敗/
  );
});
