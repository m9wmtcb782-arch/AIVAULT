/** AIVAULT AI Lawyer — Bot 04 Wave 9 unit tests (Stage 2 backend alignment). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as api from "../api/legal-api-client.js";
import * as F from "../contracts/wave4-contracts.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FE = join(HERE, "..");
const GH = "m9wmtcb782-arch.github.io";
const SUPA = "https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/legal-research";

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: (k) => (String(k).toLowerCase() === "content-type" ? "application/json" : null) },
    json: async () => body, text: async () => JSON.stringify(body),
  };
}
function recorder(status, body) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init, body: init && init.body ? JSON.parse(init.body) : null }); return jsonResponse(status, body); };
  return { calls, fetchImpl };
}

test("Wave 9 (a) case_summary: outgoing payloads carry case.case_summary alongside case.summary", async () => {
  const { calls, fetchImpl } = recorder(200, { ok: true, execution_status: "RULE_ONLY" });
  const c = api.createLegalApiClient({ fetchImpl });
  await c.call("strategy", { case: { summary: "積欠工資" }, options: { run_six_round_debate: true } }, { confidential: true });
  await c.documents({ case: { summary: "押金", requested_document_type: "起訴狀" } }, { confidential: true });
  await c.call("opponent-analysis", { case: { case_summary: "違約金" } }, { confidential: true });
  assert.equal(calls[0].body.case.case_summary, "積欠工資");
  assert.equal(calls[0].body.case.summary, "積欠工資");
  assert.equal(calls[0].body.route, "strategy");
  assert.equal(calls[1].body.case.case_summary, "押金");
  assert.equal(calls[1].body.case.summary, "押金");
  assert.equal(calls[1].body.case.requested_document_type, "起訴狀");
  assert.equal(calls[2].body.case.summary, "違約金");
  assert.equal(calls[2].body.case.case_summary, "違約金");
  // no case object -> untouched
  assert.deepEqual(api.alignCaseSummaryFields({ message: "x" }), { message: "x" });
  const both = { case: { summary: "a", case_summary: "b" } };
  assert.equal(api.alignCaseSummaryFields(both), both);
  // wave2 controller sends both fields explicitly
  const w2 = readFileSync(join(FE, "ui/wave2-controller.js"), "utf8");
  assert.equal((w2.match(/case_summary: s(ummary)?, summary: s|case_summary: \$\("ailCaseSummary"\)\.value\.trim\(\), summary: \$\("ailCaseSummary"\)\.value\.trim\(\)/g) || []).length, 2);
  assert.ok(!/case: \{ summary:/.test(w2));
});

test("Wave 9 (b) multiplexer endpoint resolution on *.github.io; default stays offline", () => {
  // default *.github.io without params => offline (Wave 8 unchanged)
  const def = F.resolvePreviewTransport("", GH);
  assert.equal(def.offline, true);
  const off = api.resolveMultiplexerEndpoint({ hostname: GH, transport: def.transport, offline: def.offline });
  assert.equal(off.multiplexerEndpoint, "/functions/v1/legal-research");
  assert.equal(off.source, "same_origin_default");
  // explicit ?transport=multiplexer on github.io => Supabase Edge Function
  const mx = F.resolvePreviewTransport("?transport=multiplexer", GH);
  assert.equal(mx.offline, false);
  assert.deepEqual(api.resolveMultiplexerEndpoint({ hostname: GH, transport: mx.transport, offline: mx.offline }),
    { multiplexerEndpoint: SUPA, baseUrl: "", source: "github_pages_explicit_multiplexer_supabase" });
  // ?mux= wins
  assert.equal(api.resolveMultiplexerEndpoint({ mux: "https://example.invalid/functions/v1/legal-research", hostname: GH, transport: "multiplexer" }).multiplexerEndpoint, "https://example.invalid/functions/v1/legal-research");
  assert.equal(api.resolveMultiplexerEndpoint({ mux: "/custom/mux", hostname: GH, transport: "multiplexer" }).multiplexerEndpoint, "/custom/mux");
  assert.equal(api.resolveMultiplexerEndpoint({ mux: "javascript:alert(1)", hostname: GH, transport: "multiplexer" }).multiplexerEndpoint, SUPA);
  // explicit baseUrl
  assert.deepEqual(api.resolveMultiplexerEndpoint({ baseUrl: "https://example.invalid", hostname: GH, transport: "multiplexer" }),
    { multiplexerEndpoint: "/functions/v1/legal-research", baseUrl: "https://example.invalid", source: "explicit_base_url" });
  assert.equal(api.resolveMultiplexerEndpoint({ baseUrl: SUPA, hostname: "localhost", transport: "multiplexer" }).multiplexerEndpoint, SUPA);
  // localhost explicit multiplexer unchanged (same-origin)
  assert.equal(api.resolveMultiplexerEndpoint({ hostname: "127.0.0.1", transport: "multiplexer" }).multiplexerEndpoint, "/functions/v1/legal-research");
  // explicit direct on github.io is not multiplexer
  assert.equal(api.resolveMultiplexerEndpoint({ hostname: GH, transport: "direct" }).multiplexerEndpoint, "/functions/v1/legal-research");
  const app = readFileSync(join(FE, "app.js"), "utf8");
  assert.match(app, /resolveMultiplexerEndpoint\(/);
  assert.match(app, /offline: previewTransport\.offline/);
});

test("Wave 9 (c) getAuthHeaders passthrough from runtime-injected host session; nothing hardcoded", async () => {
  const { calls, fetchImpl } = recorder(200, { ok: true });
  const host = { __AIVAULT_AI_LAWYER_AUTH__: { access_token: "runtime-session-jwt", anonKey: "anon-x" } };
  const c = api.createLegalApiClient({ fetchImpl, getAuthHeaders: api.createHostAuthHeadersProvider(host) });
  await c.call("strategy", { case: { summary: "x" } }, { confidential: true });
  assert.equal(calls[0].init.headers.Authorization, "Bearer runtime-session-jwt");
  assert.equal(calls[0].init.headers.apikey, "anon-x");

  const r2 = recorder(200, { ok: true });
  const sbHost = { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "sb-session" } } }) } } };
  await api.createLegalApiClient({ fetchImpl: r2.fetchImpl, getAuthHeaders: api.createHostAuthHeadersProvider(sbHost) }).health();
  assert.equal(r2.calls[0].init.headers.Authorization, "Bearer sb-session");

  const r3 = recorder(200, { ok: true });
  await api.createLegalApiClient({ fetchImpl: r3.fetchImpl, getAuthHeaders: api.createHostAuthHeadersProvider({}) }).call("intake", { message: "x" }, { confidential: true });
  assert.ok(!("Authorization" in r3.calls[0].init.headers) && !("apikey" in r3.calls[0].init.headers));

  const fnHost = { __AIVAULT_AI_LAWYER_GET_AUTH_HEADERS__: async () => ({ Authorization: "Bearer fn" }) };
  assert.deepEqual(await api.createHostAuthHeadersProvider(fnHost)(), { Authorization: "Bearer fn" });

  for (const f of ["api/legal-api-client.js", "app.js", "ui/wave2-controller.js"]) {
    const s = readFileSync(join(FE, f), "utf8");
    assert.ok(!/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(s), f + " JWT-like literal");
    assert.ok(!/(apikey|anon[_-]?key|service[_-]?role)\s*[:=]\s*["'][A-Za-z0-9._-]{20,}["']/i.test(s), f + " key literal");
  }
});

async function failure(status, body) {
  const { fetchImpl } = recorder(status, body);
  const c = api.createLegalApiClient({ fetchImpl });
  try { await c.call("strategy", { case: { summary: "x" } }, { confidential: true }); }
  catch (e) { return e; }
  throw new Error("expected rejection");
}

test("Wave 9 (d) non-2xx JSON parsed: 429 FREE_QUOTA_EXHAUSTED / MODEL_UNAVAILABLE / RULE_ONLY, 401, 503", async () => {
  const q = await failure(429, { ok: false, error: { code: "FREE_QUOTA_EXHAUSTED", message: "免費額度已用完" }, execution_status: "MODEL_UNAVAILABLE", fallback_execution_status: "RULE_ONLY" });
  assert.ok(q instanceof api.LegalApiError);
  assert.equal(q.status, 429);
  assert.equal(q.code, "RATE_LIMITED");
  assert.equal(q.error_code, "FREE_QUOTA_EXHAUSTED");
  assert.equal(q.execution_status, "MODEL_UNAVAILABLE");
  assert.equal(q.fallback_execution_status, "RULE_ONLY");
  assert.equal(q.message, "免費額度已用完");
  assert.equal(q.body.error.code, "FREE_QUOTA_EXHAUSTED");
  const qn = api.describeLegalApiFailure(q.toJSON(), { endpointLabel: "/api/legal/strategy" });
  assert.match(qn.notice, /免費 AI 額度已用完/);
  assert.match(qn.notice, /RULE_ONLY/);
  assert.match(qn.notice, /非持牌律師聲明/);
  assert.equal(qn.fallback_to_rules, true);
  // top-level error_code without fallback field -> inferred RULE_ONLY for quota exhaustion
  const q2 = await failure(429, { ok: false, error_code: "FREE_QUOTA_EXHAUSTED", execution_status: "MODEL_UNAVAILABLE" });
  assert.equal(q2.error_code, "FREE_QUOTA_EXHAUSTED");
  assert.equal(q2.fallback_execution_status, "RULE_ONLY");

  const u = await failure(401, { ok: false, error: "UNAUTHORIZED", execution_status: "STRUCTURAL_OFFLINE" });
  assert.equal(u.status, 401);
  assert.equal(u.error_code, "UNAUTHORIZED");
  assert.equal(u.execution_status, "STRUCTURAL_OFFLINE");
  assert.match(api.describeLegalApiFailure(u.toJSON()).notice, /需要登入/);

  const s = await failure(503, { ok: false, error: "SCHEMA_NOT_READY" });
  assert.equal(s.status, 503);
  assert.equal(s.error_code, "SCHEMA_NOT_READY");
  assert.match(api.describeLegalApiFailure(s.toJSON()).notice, /尚未就緒/);

  const n = await failure(501, { ok: false, error: { code: "ROUTE_NOT_IMPLEMENTED" } });
  assert.equal(n.error_code, "ROUTE_NOT_IMPLEMENTED");
  assert.match(api.describeLegalApiFailure(n.toJSON()).notice, /尚未接通/);

  // non-JSON error body still yields a structured error without throwing
  const c = api.createLegalApiClient({ fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => "text/html" }, text: async () => "<html>404</html>" }) });
  await assert.rejects(() => c.health(), (e) => e.code === "NOT_FOUND" && e.error_code === null);
});
