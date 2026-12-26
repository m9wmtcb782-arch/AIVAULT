import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as backend from "../../../supabase/functions/darkstar-phone-line-notify/handler.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const moduleDir = path.resolve(here, "..");
const repoRoot = path.resolve(moduleDir, "..", "..");
const backendDir = path.join(repoRoot, "supabase", "functions", "darkstar-phone-line-notify");

const ENV = {
  [["LINE_CHANNEL", "ACCESS_TOKEN"].join("_")]: "test-channel-access-token-value-123",
  [["LINE_CHANNEL", "SECRET"].join("_")]: "test-channel-secret-value-456",
  LINE_OWNER_USER_ID: "Uowner000000000000000000000000001",
  PHONE_SECRETARY_SHARED_SECRET: "shared-secret-for-tests",
};

function mockFetch(status = 200) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => ({}) };
  };
  fn.calls = calls;
  return fn;
}

function notifyRequest(body, headers = {}) {
  return new Request("https://example.test/functions/v1/darkstar-phone-line-notify", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const AUTH = { "X-Phone-Secretary-Secret": ENV.PHONE_SECRETARY_SHARED_SECRET };

test("constants and whitelist", () => {
  assert.equal(backend.PAID_FALLBACK, false);
  assert.equal(backend.DEFAULT_MONTHLY_FREE_CAP, 180);
  assert.equal(backend.MAX_TEXT_LENGTH, 1000);
  assert.equal(backend.LINE_PUSH_ENDPOINT, "https://api.line.me/v2/bot/message/push");
  assert.deepEqual([...backend.ALLOWED_PAYLOAD_FIELDS], [
    "callerName", "contactInfo", "taipeiTimestamp", "durationSeconds", "category", "categoryLabelZh",
    "needsImmediateCallback", "summary", "darkstarAssessment", "managementUrl", "isDemo", "testPush",
  ]);
});

test("payload whitelist stripping, length cap, secret rejection", () => {
  const r = backend.sanitizeNotifyPayload({
    callerName: "王小明",
    summary: "x".repeat(5000),
    category: "urgent",
    extraField: "drop me",
    to: "Usomeone",
  });
  assert.equal(r.ok, true);
  assert.ok(!("extraField" in r.payload));
  assert.ok(!("to" in r.payload));
  assert.deepEqual(r.strippedFields.sort(), ["extraField", "to"]);
  assert.equal(r.payload.summary.length, 1000);
  assert.equal(r.payload.category, "urgent");

  const fakeKey = ["AI", "za"].join("") + "SyA1234567890abcdefghijklmnop";
  const bad = backend.sanitizeNotifyPayload({ callerName: "洩漏 " + fakeKey, testPush: true });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "SECRET_REJECTED");
  const bearer = backend.sanitizeNotifyPayload({ summary: ["Bea", "rer"].join("") + " abcdefghijklmnop123" });
  assert.equal(bearer.code, "SECRET_REJECTED");
  const field = backend.sanitizeNotifyPayload({ password: "abc", testPush: true });
  assert.equal(field.code, "SECRET_REJECTED");
  assert.equal(backend.sanitizeNotifyPayload([1]).ok, false);
  const badUrl = backend.sanitizeNotifyPayload({ managementUrl: "javascript:alert(1)" });
  assert.equal(badUrl.payload.managementUrl, "");
});

test("secret in request is rejected end-to-end without calling LINE", async () => {
  const f = mockFetch();
  const fakeKey = ["gh", "p_"].join("") + "abcdefghijklmnopqrstuvwxyz1234";
  const res = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true, summary: fakeKey }, AUTH), ENV, { fetchImpl: f, counter: backend.createMemoryMonthlyCounter() });
  assert.equal(res.status, 400);
  const j = await res.json();
  assert.equal(j.code, "SECRET_REJECTED");
  assert.equal(j.paid_fallback, false);
  assert.equal(f.calls.length, 0);
});

test("shared secret auth: 401 missing/wrong, passes when valid", async () => {
  const counter = backend.createMemoryMonthlyCounter();
  const f = mockFetch();
  const missing = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }), ENV, { fetchImpl: f, counter });
  assert.equal(missing.status, 401);
  const wrong = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, { "X-Phone-Secretary-Secret": "nope" }), ENV, { fetchImpl: f, counter });
  assert.equal(wrong.status, 401);
  assert.equal((await wrong.json()).code, "UNAUTHORIZED");
  assert.equal(f.calls.length, 0);
  const ok = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, AUTH), ENV, { fetchImpl: f, counter });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).pushed, true);
  assert.equal(f.calls.length, 1);
  // CORS preflight
  const pre = await backend.handleLineNotifyRequest(new Request("https://example.test/x", { method: "OPTIONS", headers: { origin: "https://m9wmtcb782-arch.github.io" } }), ENV, {});
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), "https://m9wmtcb782-arch.github.io");
  assert.match(pre.headers.get("Access-Control-Allow-Headers"), /x-phone-secretary-secret/);
});

test("webhook verifies X-Line-Signature and returns masked owner id without leaking secrets", async () => {
  const body = JSON.stringify({ destination: "Dxxx", events: [{ type: "message", source: { type: "user", userId: "Uabcdef1234567890abcdef1234567890" }, message: { type: "text", text: "hi" } }] });
  const sig = await backend.computeLineSignature(ENV.LINE_CHANNEL_SECRET, body);
  const mk = (signature) => new Request("https://example.test/functions/v1/darkstar-phone-line-notify/webhook", {
    method: "POST",
    headers: signature ? { "X-Line-Signature": signature } : {},
    body,
  });
  const ok = await backend.handleLineNotifyRequest(mk(sig), ENV, {});
  assert.equal(ok.status, 200);
  const j = await ok.json();
  assert.equal(j.ok, true);
  assert.equal(j.eventCount, 1);
  assert.equal(j.ownerUserIdMasked, backend.maskUserId("Uabcdef1234567890abcdef1234567890"));
  const text = JSON.stringify(j);
  assert.ok(!text.includes("Uabcdef1234567890abcdef1234567890"), "full userId must not be returned");
  assert.ok(!text.includes(ENV.LINE_CHANNEL_SECRET));
  assert.ok(!text.includes(ENV.LINE_CHANNEL_ACCESS_TOKEN));
  assert.ok(j.bindingHint);

  const tampered = await backend.handleLineNotifyRequest(mk(sig.slice(0, -2) + "AA"), ENV, {});
  assert.equal(tampered.status, 401);
  const missing = await backend.handleLineNotifyRequest(mk(""), ENV, {});
  assert.equal(missing.status, 401);
  const wrongSecretSig = await backend.computeLineSignature("another-secret", body);
  const wrong = await backend.handleLineNotifyRequest(mk(wrongSecretSig), ENV, {});
  assert.equal(wrong.status, 401);
});

test("monthly free quota guard allows 180 and blocks #181; non-urgent skipped without quota", async () => {
  const counter = backend.createMemoryMonthlyCounter();
  const f = mockFetch();
  const now = () => new Date("2026-12-27T02:00:00Z");
  for (let i = 1; i <= 180; i++) {
    const res = await backend.handleLineNotifyRequest(notifyRequest({ category: "urgent", callerName: "急件" }, AUTH), ENV, { fetchImpl: f, counter, now });
    assert.equal(res.status, 200, "push #" + i);
  }
  assert.equal(f.calls.length, 180);
  const blocked = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, AUTH), ENV, { fetchImpl: f, counter, now });
  assert.equal(blocked.status, 429);
  const bj = await blocked.json();
  assert.equal(bj.blocked, true);
  assert.equal(bj.code, "FREE_QUOTA_GUARD_TRIGGERED");
  assert.equal(bj.message, "免費推播額度保護已觸發");
  assert.equal(bj.paid_fallback, false);
  assert.equal(bj.count, 180);
  assert.equal(bj.cap, 180);
  assert.equal(f.calls.length, 180, "blocked request must not call LINE");

  const counter2 = backend.createMemoryMonthlyCounter();
  const f2 = mockFetch();
  for (const body of [{ category: "work" }, { category: "personal" }, { category: "spam_sales" }, { category: "cooperation", needsImmediateCallback: false }]) {
    const res = await backend.handleLineNotifyRequest(notifyRequest(body, AUTH), ENV, { fetchImpl: f2, counter: counter2, now });
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.skipped, true);
    assert.equal(j.reason, "NON_URGENT_QUOTA_SAVED");
  }
  assert.equal(f2.calls.length, 0);
  assert.equal(await counter2.getMonthlyCount(backend.taipeiMonthKey(now())), 0);
  const coop = await backend.handleLineNotifyRequest(notifyRequest({ category: "cooperation", needsImmediateCallback: true }, AUTH), ENV, { fetchImpl: f2, counter: counter2, now });
  assert.equal((await coop.json()).pushed, true);
  assert.equal(await counter2.getMonthlyCount(backend.taipeiMonthKey(now())), 1);
  // next Taipei month resets
  const nextMonth = () => new Date("2027-01-01T02:00:00Z");
  const nm = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, AUTH), ENV, { fetchImpl: f, counter, now: nextMonth });
  assert.equal(nm.status, 200);
});

test("LINE push assembly uses env-only bearer token and never leaks it", async () => {
  const f = mockFetch();
  const res = await backend.handleLineNotifyRequest(
    notifyRequest({ testPush: true, callerName: "測試", category: "work", taipeiTimestamp: "2026/12/27 07:00", durationSeconds: 65, summary: "測試摘要", managementUrl: "https://example.com/index.html", isDemo: true }, AUTH),
    ENV,
    { fetchImpl: f, counter: backend.createMemoryMonthlyCounter() },
  );
  assert.equal(res.status, 200);
  assert.equal(f.calls.length, 1);
  const call = f.calls[0];
  assert.equal(call.url, "https://api.line.me/v2/bot/message/push");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.Authorization, "Bearer " + ENV.LINE_CHANNEL_ACCESS_TOKEN);
  const sent = JSON.parse(call.init.body);
  assert.equal(sent.to, ENV.LINE_OWNER_USER_ID);
  assert.equal(sent.messages.length, 2);
  assert.equal(sent.messages[0].type, "flex");
  assert.equal(sent.messages[0].contents.type, "bubble");
  assert.equal(sent.messages[1].type, "text");
  assert.ok(sent.messages[1].text.length <= 1000);
  assert.ok(sent.messages[1].text.includes("【測試推播】"));
  const responseText = await res.text();
  assert.ok(!responseText.includes(ENV.LINE_CHANNEL_ACCESS_TOKEN));
  assert.ok(!responseText.includes(ENV.LINE_CHANNEL_SECRET));

  // LINE failure does not leak token and does not consume quota
  const counter = backend.createMemoryMonthlyCounter();
  const fail = mockFetch(401);
  const bad = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, AUTH), ENV, { fetchImpl: fail, counter });
  assert.equal(bad.status, 502);
  assert.ok(!(await bad.text()).includes(ENV.LINE_CHANNEL_ACCESS_TOKEN));
  assert.equal(await counter.getMonthlyCount(backend.taipeiMonthKey()), 0);

  // missing LINE config -> honest 503
  const noLine = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, AUTH), { PHONE_SECRETARY_SHARED_SECRET: ENV.PHONE_SECRETARY_SHARED_SECRET }, { fetchImpl: f });
  assert.equal(noLine.status, 503);
  assert.equal((await noLine.json()).code, "LINE_NOT_CONFIGURED");
});

// ---------- static audit ----------
function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

test("static security audit across backend and phone secretary module", () => {
  const files = [...walk(backendDir), ...walk(moduleDir)];
  const unsafe = [
    new RegExp("\\b" + ["inner", "HTML"].join("") + "\\b"),
    new RegExp("\\b" + ["outer", "HTML"].join("") + "\\b"),
    new RegExp(["insert", "Adjacent", "HTML"].join("")),
    new RegExp("\\b" + ["ev", "al"].join("") + "\\s*\\("),
    new RegExp(["new", "\\s+", "Func", "tion"].join("") + "\\s*\\("),
    new RegExp(["document", "\\.", "wri", "te"].join("")),
  ];
  const cdn = [/https?:\/\/cdn\./i, /unpkg\.com/i, /jsdelivr\.net/i, /fonts\.googleapis\.com/i, /cdnjs\.cloudflare\.com/i];
  const secrets = [
    new RegExp(["AI", "za"].join("") + "[0-9A-Za-z_-]{20,}"),
    new RegExp(["gs", "k_"].join("") + "[0-9A-Za-z]{20,}"),
    new RegExp("\\b" + ["s", "k-"].join("") + "[0-9A-Za-z_-]{20,}"),
    new RegExp(["gh", "p_"].join("") + "[0-9A-Za-z]{20,}"),
    new RegExp(["xo", "x"].join("") + "[abp]-[0-9A-Za-z-]{10,}"),
    new RegExp(["sb", "_secret_"].join("") + "[0-9A-Za-z]{10,}"),
    new RegExp("\\b" + ["ey", "J"].join("") + "[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"),
    new RegExp(["-----", "BEGIN"].join("") + "[A-Z ]*PRIVATE KEY"),
    /LINE_CHANNEL_ACCESS_TOKEN\s*[:=]\s*["'][^"']{8,}["']/,
    /LINE_CHANNEL_SECRET\s*[:=]\s*["'][^"']{8,}["']/,
  ];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    const name = path.relative(repoRoot, f);
    if (/\.(mjs|js|ts|html|css)$/.test(f)) {
      for (const re of unsafe) assert.ok(!re.test(src), name + " contains unsafe sink");
      for (const re of cdn) assert.ok(!re.test(src), name + " contains CDN");
    }
    for (const re of secrets) assert.ok(!re.test(src), name + " contains hardcoded secret");
    assert.ok(!/paid_fallback\s*[:=]\s*true/.test(src), name + " sets paid_fallback true");
  }
  for (const req of ["handler.mjs", "index.ts", "README.md"]) assert.ok(fs.existsSync(path.join(backendDir, req)), "missing backend " + req);

  // Gemini Live test key: sessionStorage only
  const callerUi = fs.readFileSync(path.join(moduleDir, "caller-ui.js"), "utf8");
  assert.ok(callerUi.includes("sessionStorage.setItem(GEMINI_SESSION_KEY"));
  assert.ok(!/localStorage[^\n]*GEMINI/i.test(callerUi));
  assert.ok(!/localStorage\.setItem/.test(callerUi), "caller-ui.js must not write localStorage directly");
  const callerHtml = fs.readFileSync(path.join(moduleDir, "caller.html"), "utf8");
  for (const s of ["sessionStorage", "清除本次金鑰", 'type="password"', "文字測試模式"]) assert.ok(callerHtml.includes(s), "caller.html missing " + s);

  // Frontend never stores LINE token/secret
  const indexUi = fs.readFileSync(path.join(moduleDir, "index-ui.js"), "utf8");
  assert.ok(!/LINE_CHANNEL_ACCESS_TOKEN|LINE_CHANNEL_SECRET/.test(indexUi));
  assert.ok(indexUi.includes("sessionStorage"));
  const indexHtml = fs.readFileSync(path.join(moduleDir, "index.html"), "utf8");
  for (const s of ["@799exfwh", "尚未部署後端（NOT VERIFIED）", "180 則/月", "測試推播", "絕不在此輸入 LINE Token / Secret", "https://line.me/R/ti/p/@799exfwh", "Rich Menu"]) {
    assert.ok(indexHtml.includes(s), "index.html missing " + s);
  }
  assert.match(indexHtml, /id="lineOaLink"[^>]*rel="noopener noreferrer"/);

  const readme = fs.readFileSync(path.join(backendDir, "README.md"), "utf8");
  for (const s of ["100", "NOT VERIFIED", "handleLineNotifyRequest", "180", "PHONE_SECRETARY_SHARED_SECRET", "LINE_OWNER_USER_ID"]) assert.ok(readme.includes(s), "README missing " + s);
  const indexTs = fs.readFileSync(path.join(backendDir, "index.ts"), "utf8");
  assert.ok(indexTs.includes("Deno.serve"));
  assert.ok(indexTs.includes("Deno.env.toObject()"));
});

test("fail-closed: missing PHONE_SECRETARY_SHARED_SECRET returns 503 AUTH_NOT_CONFIGURED", async () => {
  const f = mockFetch();
  const envNoSecret = { ...ENV };
  delete envNoSecret.PHONE_SECRETARY_SHARED_SECRET;
  for (const env of [envNoSecret, { ...ENV, PHONE_SECRETARY_SHARED_SECRET: "" }, { ...ENV, PHONE_SECRETARY_SHARED_SECRET: "   " }]) {
    const res = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, AUTH), env, { fetchImpl: f, counter: backend.createMemoryMonthlyCounter() });
    assert.equal(res.status, 503);
    const j = await res.json();
    assert.equal(j.ok, false);
    assert.equal(j.code, "AUTH_NOT_CONFIGURED");
    assert.equal(j.message, "未設定 PHONE_SECRETARY_SHARED_SECRET，已拒絕推播以保護免費額度");
    assert.equal(j.paid_fallback, false);
  }
  const status = await backend.handleLineNotifyRequest(new Request("https://example.test/x/status"), envNoSecret, {});
  assert.equal(status.status, 503);
  assert.equal(f.calls.length, 0, "must not call LINE");
  // injected verifier can authorize when no shared secret is configured
  const ok = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, { Authorization: "Bearer verified-token" }), envNoSecret, {
    fetchImpl: f,
    counter: backend.createMemoryMonthlyCounter(),
    verifyJwt: async (t) => t === "verified-token",
  });
  assert.equal(ok.status, 200);
});

test("unverified 3-part Bearer JWT is rejected with 401", async () => {
  const f = mockFetch();
  const fakeJwt = [["ey", "J"].join("") + "hbGciOiJIUzI1NiJ9", ["ey", "J"].join("") + "zdWIiOiIxMjM0NTY3ODkwIn0", "c2lnbmF0dXJl"].join(".");
  const res = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, { Authorization: "Bearer " + fakeJwt }), ENV, { fetchImpl: f, counter: backend.createMemoryMonthlyCounter() });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, "UNAUTHORIZED");
  // verifier present but does not approve -> still 401
  const denied = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, { Authorization: "Bearer " + fakeJwt }), ENV, {
    fetchImpl: f,
    counter: backend.createMemoryMonthlyCounter(),
    verifyJwt: () => false,
  });
  assert.equal(denied.status, 401);
  const throws = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, { Authorization: "Bearer " + fakeJwt }), ENV, {
    fetchImpl: f,
    counter: backend.createMemoryMonthlyCounter(),
    verifyJwt: () => { throw new Error("bad"); },
  });
  assert.equal(throws.status, 401);
  // truthy but not strictly true -> rejected
  const truthy = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, { Authorization: "Bearer " + fakeJwt }), ENV, {
    fetchImpl: f,
    counter: backend.createMemoryMonthlyCounter(),
    verifyJwt: () => "yes",
  });
  assert.equal(truthy.status, 401);
  assert.equal(f.calls.length, 0);
  // verifier approves -> allowed
  const approved = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, { Authorization: "Bearer " + fakeJwt }), ENV, {
    fetchImpl: f,
    counter: backend.createMemoryMonthlyCounter(),
    verifyJwt: async (t) => t === fakeJwt,
  });
  assert.equal(approved.status, 200);
  // shared secret still works
  const shared = await backend.handleLineNotifyRequest(notifyRequest({ testPush: true }, AUTH), ENV, { fetchImpl: f, counter: backend.createMemoryMonthlyCounter() });
  assert.equal(shared.status, 200);
});

test("webhook fails closed when LINE_CHANNEL_SECRET is missing", async () => {
  const env = { ...ENV };
  delete env.LINE_CHANNEL_SECRET;
  const res = await backend.handleLineNotifyRequest(new Request("https://example.test/x/webhook", { method: "POST", headers: { "X-Line-Signature": "abc" }, body: "{}" }), env, {});
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "LINE_CHANNEL_SECRET_NOT_CONFIGURED");
});

test("product title is unified to AIVAULT 電話秘書 in LINE notifications and pages", async () => {
  const body = backend.buildLinePushBody("Uowner", backend.sanitizeNotifyPayload({ callerName: "王小明", testPush: true }).payload, {});
  const json = JSON.stringify(body);
  assert.ok(json.includes("AIVAULT 電話秘書：新留言"));
  assert.ok(body.messages[0].altText.includes("AIVAULT 電話秘書新留言"));
  assert.ok(!json.includes("暗星 AI 電話秘書") && !json.includes("暗星電話秘書"));
  const preview = await import("../line-notify-payload.mjs");
  const pj = JSON.stringify(preview.buildLineNotifyPayload({ callerName: "王小明" }, {}).payload);
  assert.ok(pj.includes("AIVAULT 電話秘書：新留言") && pj.includes("AIVAULT 電話秘書新留言"));
  assert.ok(!pj.includes("暗星 AI 電話秘書") && !pj.includes("暗星電話秘書"));
  const core = await import("../secretary-core.mjs");
  assert.ok(core.PDPA_RECORDING_DISCLOSURE_ZH.startsWith("您好，這裡是 AIVAULT 電話秘書。"));
  assert.match(core.PDPA_RECORDING_DISCLOSURE_ZH, /個人資料保護法/);
  for (const f of ["caller.html", "index.html"]) {
    assert.ok(!fs.readFileSync(path.join(moduleDir, f), "utf8").includes("暗星 AI 電話秘書"), f + " still has old product title");
  }
  assert.ok(fs.readFileSync(path.join(moduleDir, "index.html"), "utf8").includes("paid_fallback: false"), "management center keeps paid_fallback label");
});
