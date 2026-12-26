// Wave 21（階段 2 方案 A）：零資料庫 Edge 入口、case.summary 相容、選擇性免費層模型路徑。
import test from "node:test";
import assert from "node:assert/strict";
import {
  createLegalResearchEdgeEntry, createEdgeFunctionReasoningHandler, buildCaseFromBody, inspectReasoningProductionConfig,
} from "../../modules/ai-lawyer/reasoning/index.mjs";

const GH = "https://m9wmtcb782-arch.github.io";
const DISCLAIMER = "本內容為 AI 輔助之法律分析草稿，並非由持牌律師提供之法律意見，亦不構成律師與當事人關係；不得冒充持牌律師。使用或提交前必須經合格專業人員人工覆核。";
const GOOD_MODEL = JSON.stringify({ output: { summary: "整理" }, adverse_facts: [], legal_sources: [], provenance_entries: [{ origin_type: "AI_INFERENCE", source_ref_id: "e:1" }], requires_human_review: true, not_licensed_attorney_disclaimer: DISCLAIMER });
const SECRETS = {
  GROQ_API_KEY: "gsk_wave21_groq_secret_value",
  GEMINI_API_KEY: "gem_wave21_gemini_secret_value",
  GROK_API_KEY: "grok_wave21_secret_value",
  KLING_API_KEY: "kling_wave21_secret_value",
  SUPABASE_SERVICE_ROLE_KEY: "service_role_wave21_secret_value",
  XAI_API_KEY: "xai_wave21_secret_value",
  OPENAI_API_KEY: "openai_wave21_secret_value",
  ANTHROPIC_API_KEY: "anthropic_wave21_secret_value",
};
const PAID_ONLY = Object.fromEntries(["GROK_API_KEY", "KLING_API_KEY", "SUPABASE_SERVICE_ROLE_KEY", "XAI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"].map((k) => [k, SECRETS[k]]));

async function blocked(fn) {
  const orig = globalThis.fetch;
  let n = 0;
  globalThis.fetch = () => { n += 1; throw new Error("network blocked in offline test"); };
  try { const r = await fn(); return { r, n }; } finally { globalThis.fetch = orig; }
}

function mockFetch(responder) {
  const calls = [];
  const impl = async (url, init) => { calls.push({ url: String(url), init }); return responder(String(url), init, calls.length); };
  impl.calls = calls;
  return impl;
}
const groqOk = () => mockFetch(async () => ({ status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: GOOD_MODEL } }] }) }));
const geminiOk = () => mockFetch(async () => ({ status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: GOOD_MODEL }] } }] }) }));
const status429 = () => mockFetch(async () => ({ status: 429, text: async () => JSON.stringify({ error: { message: "rate limit" } }) }));

const resolveUser = async (_req, auth) => (auth === "Bearer user1" ? { id: "u1" } : auth === "Bearer user2" ? { id: "u2" } : null);

function post(route, body, { auth = "Bearer user1", origin = GH } = {}) {
  return new Request("https://edge.local/functions/v1/legal-research?route=" + route, {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: JSON.stringify({ route, ...body }),
  });
}
async function json(res) { return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json() }; }
function assertNoSecrets(obj) {
  const s = JSON.stringify(obj);
  for (const v of Object.values(SECRETS)) assert.equal(s.includes(v), false, "raw secret leaked");
}
function assertCors(headers) {
  assert.equal(headers.get("access-control-allow-origin"), GH);
  const methods = headers.get("access-control-allow-methods");
  for (const m of ["GET", "POST", "OPTIONS"]) assert.ok(methods.includes(m), "method " + m);
  assert.ok(headers.get("access-control-allow-headers").includes("x-client-info"));
}

test("[wave21] OPTIONS 預檢 204 與 GET/POST route=health 200：CORS 標頭完整、健康檢查不含金鑰原值", async () => {
  const { r, n } = await blocked(async () => {
    const entry = createLegalResearchEdgeEntry({ env: { ...SECRETS }, resolveUser });
    const pre = await entry(new Request("https://edge.local/functions/v1/legal-research", { method: "OPTIONS", headers: { origin: GH, "access-control-request-method": "POST", "access-control-request-headers": "authorization, x-client-info, apikey, content-type" } }));
    assert.equal(pre.status, 204);
    assertCors(pre.headers);
    assert.equal(await pre.text(), "");
    const other = await entry(new Request("https://edge.local/functions/v1/legal-research", { method: "OPTIONS", headers: { origin: "https://evil.example" } }));
    assert.equal(other.status, 204);
    assert.equal(other.headers.get("access-control-allow-origin"), null);
    const all = createLegalResearchEdgeEntry({ allowAllOrigins: true });
    const anyOrigin = await all(new Request("https://edge.local/x", { method: "OPTIONS", headers: { origin: "https://evil.example" } }));
    assert.equal(anyOrigin.headers.get("access-control-allow-origin"), "*");

    const g = await json(await entry(new Request("https://edge.local/functions/v1/legal-research?route=health", { method: "GET", headers: { origin: GH } })));
    assert.equal(g.status, 200);
    assertCors(g.headers);
    assert.equal(g.body.ok, true);
    assert.equal(g.body.route, "health");
    assert.equal(g.body.zero_db_mode, true);
    assert.equal(g.body.paid_fallback_allowed, false);
    assert.equal(g.body.zero_cost_enforced, true);
    assert.equal(g.body.execution_status, g.body.production_config.execution_status);
    assert.deepEqual(g.body.production_config.available_free_providers, ["groq_free", "gemini_free"]);
    assert.equal(g.body.production_config.ignored_paid_key_count, 6);
    for (const k of ["health", "intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "voice-session", "sentiment", "statutes", "judgments", "research"]) assert.ok(g.body.supported_routes.includes(k), k);
    assertNoSecrets(g.body);

    const p = await json(await entry(new Request("https://edge.local/functions/v1/legal-research", { method: "POST", headers: { origin: GH }, body: JSON.stringify({ route: "health" }) })));
    assert.equal(p.status, 200);
    assert.equal(p.body.route, "health");
    assertCors(p.headers);
    assertNoSecrets(p.body);
  });
  assert.equal(n, 0);
  void r;
});

test("[wave21] 零資料庫模式：8 條推理路由不回 501／503；登入隔離 401／403；legacy v29 轉交；3 條資料查詢誠實 503", async () => {
  const { n } = await blocked(async () => {
    let legacyCalls = 0;
    const entry = createLegalResearchEdgeEntry({
      env: {}, resolveUser, caseOwners: { "case-owned-by-u2": "u2" },
      legacyV29Handler: async () => { legacyCalls += 1; return new Response(JSON.stringify({ success: true, source: "v29" }), { status: 200, headers: { "content-type": "application/json" } }); },
    });
    const payloads = {
      intake: { message: "房東不退押金" },
      "case-analysis": { message: "房東不退押金" },
      evidence: { pages: [{ page: 1, text: "租約" }] },
      "opponent-analysis": { case: { summary: "房東不退押金" } },
      strategy: { case: { summary: "房東不退押金" } },
      documents: { case: { summary: "房東不退押金", requested_document_type: "民事起訴狀" } },
      "voice-session": { action: "start" },
      sentiment: { sentiment_summary: "押金爭議的公開討論摘要" },
    };
    for (const [route, body] of Object.entries(payloads)) {
      const res = await json(await entry(post(route, body)));
      assert.equal(res.status, 200, route + " " + JSON.stringify(res.body.error));
      assert.equal(res.body.ok, true, route);
      assert.equal(res.body.zero_db_mode, true, route);
      assert.notEqual(res.body.error && res.body.error.code, "ROUTE_NOT_IMPLEMENTED");
      assert.ok(["STRUCTURAL_OFFLINE", "RULE_ONLY"].includes(res.body.execution_status), route + " " + res.body.execution_status);
      assertCors(res.headers);
    }
    for (const route of ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "voice-session"]) {
      const un = await json(await entry(post(route, payloads[route], { auth: null })));
      assert.equal(un.status, 401, route);
      assert.equal(un.body.error.code, "UNAUTHORIZED");
      assertCors(un.headers);
    }
    const crossUser = await json(await entry(post("intake", { message: "x", user_id: "u2" })));
    assert.equal(crossUser.status, 403);
    assert.equal(crossUser.body.error.code, "FORBIDDEN_CASE_ACCESS");
    const crossCase = await json(await entry(post("strategy", { case: { summary: "x" }, case_id: "case-owned-by-u2" })));
    assert.equal(crossCase.status, 403);
    const ownCase = await json(await entry(post("strategy", { case: { summary: "x" }, case_id: "case-owned-by-u2" }, { auth: "Bearer user2" })));
    assert.equal(ownCase.status, 200);

    const legacy = await entry(new Request("https://edge.local/functions/v1/legal-research", { method: "POST", headers: { origin: GH }, body: JSON.stringify({ query: "民法第184條", kind: "law" }) }));
    assert.equal(legacy.status, 200);
    assert.equal(legacyCalls, 1);
    assert.equal((await legacy.json()).source, "v29");
    assertCors(legacy.headers);

    for (const route of ["statutes", "judgments", "research"]) {
      const res = await json(await entry(post(route, { query: "民法第184條" }, { auth: null })));
      assert.equal(res.status, 503, route);
      assert.equal(res.body.error.code, "SCHEMA_NOT_READY");
      assert.equal(res.body.error_code, "SCHEMA_NOT_READY");
      assert.equal(res.body.zero_db_mode, true);
      assert.equal(res.body.execution_status, "STRUCTURAL_OFFLINE");
      assertCors(res.headers);
    }
    const unknown = await json(await entry(post("no-such-route", {})));
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error.code, "INVALID_ROUTE");
  });
  assert.equal(n, 0);
});

test("[wave21] dbStore 回報 SCHEMA_NOT_READY 時自動退回零資料庫模式；dbStore 就緒時資料查詢路由委派", async () => {
  const { n } = await blocked(async () => {
    const notReady = createLegalResearchEdgeEntry({ resolveUser, dbStore: { isReady: async () => false }, zeroDbMode: false });
    const a = await json(await notReady(post("intake", { message: "押金未退" })));
    assert.equal(a.status, 200);
    assert.equal(a.body.zero_db_mode, true);
    const ready = createLegalResearchEdgeEntry({ resolveUser, zeroDbMode: false, dbStore: { isReady: async () => true, query: async ({ route }) => ({ status: 200, data: { route, items: [] } }) } });
    const b = await json(await ready(post("statutes", { query: "民法第184條" })));
    assert.equal(b.status, 200);
    assert.equal(b.body.zero_db_mode, false);
    assert.equal(b.body.data.route, "statutes");
  });
  assert.equal(n, 0);
});

test("[wave21] case.summary 與 case.case_summary 皆可用於 strategy／opponent-analysis／documents，且 case_summary 優先", async () => {
  const { n } = await blocked(async () => {
    const entry = createLegalResearchEdgeEntry({ resolveUser });
    for (const route of ["strategy", "opponent-analysis", "documents"]) {
      for (const c of [{ summary: "租約到期，押金未退" }, { case_summary: "租約到期，押金未退" }, { case_summary: "", summary: "租約到期，押金未退" }]) {
        const res = await json(await entry(post(route, { case: { ...c, requested_document_type: "民事起訴狀" } })));
        assert.equal(res.status, 200, route + " " + JSON.stringify(c) + " " + JSON.stringify(res.body.error));
      }
    }
    assert.equal(buildCaseFromBody("strategy", { case: { summary: "前端摘要" } }).case_summary, "前端摘要");
    assert.equal(buildCaseFromBody("strategy", { case: { case_summary: "正式摘要", summary: "前端摘要" } }).case_summary, "正式摘要");
    assert.equal(buildCaseFromBody("strategy", { case: { case_summary: "正式摘要" } }).case_summary, "正式摘要");

    const handler = createEdgeFunctionReasoningHandler({});
    const viaBridge = await handler({ route: "documents", user: { id: "u1" }, body: { route: "documents", case: { summary: "押金未退" } } });
    assert.equal(viaBridge.status, 200);
  });
  assert.equal(n, 0);
});

test("[wave21] 選擇性免費層：預設不呼叫；Groq／Gemini 成功 → REQUIRES_REVIEW；429／上游錯誤 → 200 規則降級", async () => {
  const { n } = await blocked(async () => {
    const off = groqOk();
    const e0 = createLegalResearchEdgeEntry({ env: { GROQ_API_KEY: SECRETS.GROQ_API_KEY }, fetchImpl: off, resolveUser });
    const r0 = await json(await e0(post("strategy", { case: { summary: "押金未退" } })));
    assert.equal(r0.status, 200);
    assert.equal(off.calls.length, 0);
    assert.equal(r0.body.free_tier, undefined);
    assert.equal(r0.body.execution_status, "STRUCTURAL_OFFLINE");

    for (const [env, mk, provider] of [[{ GROQ_API_KEY: SECRETS.GROQ_API_KEY }, groqOk, "groq_free"], [{ GEMINI_API_KEY: SECRETS.GEMINI_API_KEY }, geminiOk, "gemini_free"]]) {
      const f = mk();
      const e = createLegalResearchEdgeEntry({ env, fetchImpl: f, allowExternalCall: true, resolveUser });
      const r = await json(await e(post("strategy", { case: { summary: "押金未退" } })));
      assert.equal(r.status, 200);
      assert.equal(f.calls.length, 1);
      assert.equal(r.body.execution_status, "REQUIRES_REVIEW");
      assert.equal(r.body.verification_status, "REQUIRES REVIEW");
      assert.equal(r.body.free_tier.provider, provider);
      assert.ok(r.body.free_tier.model_output);
      assert.ok(r.body.data && r.body.data.engine_results);
      assert.equal(r.body.requires_human_review, true);
      assertNoSecrets(r.body);
      assert.ok(!String(f.calls[0].url).includes(SECRETS.GEMINI_API_KEY));
    }

    const q = status429();
    const e429 = createLegalResearchEdgeEntry({ env: { GROQ_API_KEY: SECRETS.GROQ_API_KEY }, fetchImpl: q, enableFreeTierModel: true, resolveUser });
    const r429 = await json(await e429(post("documents", { case: { summary: "押金未退" } })));
    assert.equal(r429.status, 200);
    assert.equal(q.calls.length, 1);
    assert.equal(r429.body.execution_status, "MODEL_UNAVAILABLE");
    assert.equal(r429.body.fallback_execution_status, "RULE_ONLY");
    assert.equal(r429.body.error_code, "FREE_QUOTA_EXHAUSTED");
    assert.equal(r429.body.ok, true);
    assert.ok(r429.body.data && r429.body.data.document);
    assertNoSecrets(r429.body);

    const up = mockFetch(async () => { throw new Error("timeout"); });
    const eUp = createLegalResearchEdgeEntry({ env: { GROQ_API_KEY: SECRETS.GROQ_API_KEY }, fetchImpl: up, allowExternalCall: true, resolveUser });
    const rUp = await json(await eUp(post("intake", { message: "押金未退" })));
    assert.equal(rUp.status, 200);
    assert.equal(rUp.body.execution_status, "MODEL_UNAVAILABLE");
    assert.equal(rUp.body.fallback_execution_status, "RULE_ONLY");
    assert.equal(rUp.body.error_code, "FREE_PROVIDER_REQUEST_FAILED");
    assert.ok(rUp.body.data);

    const bad = mockFetch(async () => ({ status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "{bad" } }] }) }));
    const eBad = createLegalResearchEdgeEntry({ env: { GROQ_API_KEY: SECRETS.GROQ_API_KEY }, fetchImpl: bad, allowExternalCall: true, resolveUser });
    const rBad = await json(await eBad(post("intake", { message: "押金未退" })));
    assert.equal(rBad.status, 200);
    assert.equal(rBad.body.execution_status, "REQUIRES_REVIEW");
    assert.equal(rBad.body.fallback_execution_status, "RULE_ONLY");
    assert.equal(rBad.body.free_tier.ai_reasoning_performed, false);
  });
  assert.equal(n, 0);
});

test("[wave21] 只有付費／特權金鑰時：0 次呼叫、IGNORED_PAID_KEY_NEVER_CALLED、維持離線規則結果、不洩漏金鑰", async () => {
  const { n } = await blocked(async () => {
    const f = groqOk();
    const e = createLegalResearchEdgeEntry({ env: PAID_ONLY, fetchImpl: f, allowExternalCall: true, resolveUser });
    const r = await json(await e(post("strategy", { case: { summary: "押金未退" } })));
    assert.equal(r.status, 200);
    assert.equal(f.calls.length, 0);
    assert.ok(["STRUCTURAL_OFFLINE", "RULE_ONLY"].includes(r.body.execution_status));
    assert.equal(r.body.free_tier.skip_reason, "NO_FREE_TIER_KEY");
    assert.equal(r.body.free_tier.external_calls, 0);
    const ignored = r.body.free_tier.production_config.ignored_paid_keys;
    assert.equal(ignored.length, 6);
    for (const k of ignored) { assert.equal(k.status, "IGNORED_PAID_KEY_NEVER_CALLED"); assert.equal(k.external_calls_allowed, false); }
    assert.equal(r.body.paid_fallback_allowed, false);
    assert.equal(r.body.zero_cost_enforced, true);
    assertNoSecrets(r.body);
    const cfg = inspectReasoningProductionConfig(PAID_ONLY);
    assert.equal(cfg.startup_mode, "STRUCTURAL_OFFLINE");

    const h = createEdgeFunctionReasoningHandler({ options: { allowExternalCall: true, env: PAID_ONLY, fetchImpl: f } });
    const hb = await h({ route: "intake", user: { id: "u1" }, body: { message: "押金未退" } });
    assert.equal(hb.status, 200);
    assert.equal(f.calls.length, 0);
    assert.equal(hb.free_tier.external_calls, 0);
    assertNoSecrets(hb);
  });
  assert.equal(n, 0);
});

test("[wave21] 靜態法規快照：提供時附 SHA-256 核驗摘要", async () => {
  const { n } = await blocked(async () => {
    const entry = createLegalResearchEdgeEntry({ resolveUser, verifiedFeeSnapshot: { statutes: [] }, verifiedPeriodSnapshot: null });
    const r = await json(await entry(post("intake", { message: "押金未退" })));
    assert.equal(r.status, 200);
    assert.ok(r.body.statute_snapshot_verification);
    assert.equal(r.body.statute_snapshot_verification.fee_statutes.provided, true);
  });
  assert.equal(n, 0);
});
