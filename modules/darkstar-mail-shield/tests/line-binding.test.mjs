import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as store from "../line-binding-store.mjs";
import * as backend from "../../../supabase/functions/darkstar-phone-line-notify/handler.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const moduleDir = path.resolve(here, "..");

const VALID_A = "U" + "a1b2c3d4e5f6".repeat(2) + "a1b2c3d4";
const VALID_B = "U" + "0123456789abcdef".repeat(2);
const TOKEN_KEY = ["LINE_CHANNEL", "ACCESS_TOKEN"].join("_");
const ENV = {
  [TOKEN_KEY]: "test-channel-access-token-value-123",
  [["LINE_CHANNEL", "SECRET"].join("_")]: "test-channel-secret-value-456",
  LINE_OWNER_USER_ID: "Uowner000000000000000000000000001",
  PHONE_SECRETARY_SHARED_SECRET: "shared-secret-for-tests",
};
const AUTH = { "X-Phone-Secretary-Secret": ENV.PHONE_SECRETARY_SHARED_SECRET };
const BASE = "https://example.test/functions/v1/darkstar-phone-line-notify";
const FAKE_GOOGLE = ["AI", "za"].join("") + "SyA1234567890abcdefghijklmnop";
const FAKE_SK = ["s", "k-"].join("") + "abcdefghijklmnop1234";

function mockFetch(status = 200) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => ({}) };
  };
  fn.calls = calls;
  return fn;
}

function sendReq(body, headers = AUTH) {
  return new Request(BASE + "/send-line-user", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function notifyReq(body) {
  return new Request(BASE, { method: "POST", headers: { "Content-Type": "application/json", ...AUTH }, body: JSON.stringify(body) });
}

async function webhookReq(events, { valid = true } = {}) {
  const body = JSON.stringify({ destination: "Dxxx", events });
  const sig = valid ? await backend.computeLineSignature(ENV[["LINE_CHANNEL", "SECRET"].join("_")], body) : "invalid-signature";
  return new Request(BASE + "/webhook", { method: "POST", headers: { "X-Line-Signature": sig }, body });
}

function textEvent(text, userId = VALID_A, replyToken = "reply-token-1") {
  return { type: "message", replyToken, source: { type: "user", userId }, message: { type: "text", text } };
}

test("constants: @799exfwh and paid_fallback false", () => {
  assert.equal(store.PAID_FALLBACK, false);
  assert.equal(store.LINE_OFFICIAL_ACCOUNT_ID, "@799exfwh");
  assert.equal(store.LINE_ADD_FRIEND_URL, "https://line.me/R/ti/p/@799exfwh");
  assert.equal(backend.LINE_REPLY_ENDPOINT, "https://api.line.me/v2/bot/message/reply");
  assert.equal(String(backend.LINE_USER_ID_REGEX), String(store.LINE_USER_ID_REGEX));
});

test("isValidLineUserId accepts U + 32 hex and rejects bad values", () => {
  assert.equal(store.isValidLineUserId(VALID_A), true);
  assert.equal(store.isValidLineUserId("  " + VALID_B + " "), true);
  assert.equal(store.isValidLineUserId("U" + "a".repeat(31)), false);
  assert.equal(store.isValidLineUserId("X" + "a".repeat(32)), false);
  assert.equal(store.isValidLineUserId("U" + "g".repeat(32)), false);
  assert.equal(store.isValidLineUserId(""), false);
  assert.equal(store.isValidLineUserId(null), false);
});

test("binding store CRUD, isolation, export/import and secret rejection", () => {
  const storage = store.createMemoryStorage();
  const a = store.createLineBindingStore("user-a", storage);
  const b = store.createLineBindingStore("user-b", storage);
  assert.notEqual(a.storageKey, b.storageKey);
  assert.ok(a.storageKey.startsWith("darkstar_mail_shield_line_bindings_v1:"));

  const added = a.addBinding({ displayName: "王小明", email: "wang@example.com", lineUserId: VALID_A, note: "家人" });
  assert.equal(added.ok, true);
  assert.match(added.binding.boundAtTaipei, /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
  assert.equal(a.addBinding({ displayName: "重複", lineUserId: VALID_A }).code, "DUPLICATE_LINE_USER_ID");
  assert.equal(a.addBinding({ displayName: "壞", lineUserId: "U123" }).code, "INVALID_LINE_USER_ID");
  assert.equal(a.addBinding({ displayName: "密", lineUserId: VALID_B, note: FAKE_GOOGLE }).code, "SECRET_REJECTED");
  assert.equal(a.listBindings().length, 1);
  assert.equal(b.listBindings().length, 0, "per-user isolation");

  const id = added.binding.id;
  assert.equal(a.getBinding(id).displayName, "王小明");
  assert.equal(a.updateBinding(id, { displayName: "王小明（更新）" }).binding.displayName, "王小明（更新）");
  assert.equal(a.updateBinding(id, { lineUserId: "bad" }).ok, false);
  assert.equal(a.listBindings("更新").length, 1);
  assert.equal(a.listBindings("不存在").length, 0);

  const json = a.exportBindingsJson();
  assert.equal(JSON.parse(json).bindings.length, 1);
  const imp = b.importBindingsJson(json, { merge: true });
  assert.equal(imp.ok, true);
  assert.equal(b.listBindings().length, 1);
  assert.equal(b.importBindingsJson("{not json").code, "INVALID_JSON");
  assert.equal(b.importBindingsJson(JSON.stringify([{ displayName: "x", lineUserId: "Uzz" }])).code, "INVALID_LINE_USER_ID");
  for (const secret of [FAKE_GOOGLE, FAKE_SK, ["gh", "p_"].join("") + "abcdefghijklmnop", ["xo", "xb-"].join("") + "12345678-abc", ["Bea", "rer "].join("") + "abc.def", ["-----", "BEGIN"].join("") + " RSA PRIVATE KEY-----", "password: hunter2secret"]) {
    const payload = JSON.stringify([{ displayName: "x", lineUserId: VALID_B, note: secret }]);
    assert.equal(b.importBindingsJson(payload).code, "SECRET_REJECTED", "reject " + secret.slice(0, 4));
  }
  assert.equal(b.importBindingsJson(JSON.stringify([{ displayName: "x", lineUserId: VALID_B, token: "abc" }])).code, "SECRET_REJECTED");
  assert.equal(b.listBindings().length, 1, "rejected imports leave data unchanged");

  assert.equal(a.deleteBinding(id).ok, true);
  assert.equal(a.listBindings().length, 0);
  assert.equal(a.deleteBinding(id).ok, false);
});

test("buildLineSendPreview builds preview only, scrubs secrets and caps length", () => {
  const binding = { id: "1", displayName: "王小明", lineUserId: VALID_A };
  const p = store.buildLineSendPreview({ binding, sourceType: "custom", customText: "您好 " + FAKE_SK });
  assert.equal(p.ok, true);
  assert.equal(p.autoSend, false);
  assert.equal(p.requiresManualConfirmation, true);
  assert.equal(p.paid_fallback, false);
  assert.ok(!p.text.includes(FAKE_SK));
  assert.ok(!p.recipientLineUserIdMasked.includes(VALID_A));
  const e = store.buildLineSendPreview({ binding, sourceType: "email_summary", emailSummary: { subject: "會議", from: "a@example.com", summary: "明天下午三點" } });
  assert.match(e.text, /會議/);
  const none = store.buildLineSendPreview({ binding, sourceType: "email_summary", emailSummary: null });
  assert.equal(none.ok, false);
  const long = store.buildLineSendPreview({ binding, sourceType: "custom", customText: "字".repeat(3000) });
  assert.ok(long.length <= store.LINE_MESSAGE_MAX_LENGTH);
  assert.equal(long.truncated, true);
  assert.equal(store.buildLineSendPreview({ binding: null, sourceType: "custom", customText: "hi" }).ok, false);
});

test("POST /send-line-user auth is fail-closed", async () => {
  const f = mockFetch();
  const body = { lineUserId: VALID_A, message: "hi", manualConfirmed: true };
  const noSecret = await backend.handleLineNotifyRequest(sendReq(body), { ...ENV, PHONE_SECRETARY_SHARED_SECRET: "" }, { fetchImpl: f, counter: backend.createMemoryMonthlyCounter() });
  assert.equal(noSecret.status, 503);
  assert.equal((await noSecret.json()).code, "AUTH_NOT_CONFIGURED");
  const missing = await backend.handleLineNotifyRequest(sendReq(body, {}), ENV, { fetchImpl: f, counter: backend.createMemoryMonthlyCounter() });
  assert.equal(missing.status, 401);
  const wrong = await backend.handleLineNotifyRequest(sendReq(body, { "X-Phone-Secretary-Secret": "nope" }), ENV, { fetchImpl: f, counter: backend.createMemoryMonthlyCounter() });
  assert.equal(wrong.status, 401);
  const fakeJwt = await backend.handleLineNotifyRequest(sendReq(body, { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig" }), ENV, { fetchImpl: f, counter: backend.createMemoryMonthlyCounter() });
  assert.equal(fakeJwt.status, 401);
  assert.equal(f.calls.length, 0);
});

test("POST /send-line-user validates manual confirmation, lineUserId, message and secrets", async () => {
  const f = mockFetch();
  const deps = () => ({ fetchImpl: f, counter: backend.createMemoryMonthlyCounter() });
  const cases = [
    [{ lineUserId: VALID_A, message: "hi" }, "MANUAL_CONFIRMATION_REQUIRED"],
    [{ lineUserId: VALID_A, message: "hi", manualConfirmed: "true" }, "MANUAL_CONFIRMATION_REQUIRED"],
    [{ lineUserId: "U123", message: "hi", manualConfirmed: true }, "INVALID_LINE_USER_ID"],
    [{ lineUserId: VALID_A, message: "   ", manualConfirmed: true }, "EMPTY_MESSAGE"],
    [{ lineUserId: VALID_A, message: "字".repeat(1001), manualConfirmed: true }, "MESSAGE_TOO_LONG"],
    [{ lineUserId: VALID_A, message: "key " + FAKE_GOOGLE, manualConfirmed: true }, "SECRET_REJECTED"],
  ];
  for (const [body, code] of cases) {
    const res = await backend.handleLineNotifyRequest(sendReq(body), ENV, deps());
    assert.equal(res.status, 400, code);
    assert.equal((await res.json()).code, code);
  }
  const noToken = await backend.handleLineNotifyRequest(sendReq({ lineUserId: VALID_A, message: "hi", manualConfirmed: true }), { ...ENV, [TOKEN_KEY]: "" }, deps());
  assert.equal(noToken.status, 503);
  assert.equal(f.calls.length, 0);
});

test("POST /send-line-user pushes to the bound lineUserId without leaking token", async () => {
  const f = mockFetch();
  const counter = backend.createMemoryMonthlyCounter();
  const res = await backend.handleLineNotifyRequest(sendReq({ lineUserId: VALID_A, text: "信件摘要：會議改期", manualConfirmed: true }), ENV, { fetchImpl: f, counter });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.sent, true);
  assert.equal(j.paid_fallback, false);
  assert.equal(j.count, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, backend.LINE_PUSH_ENDPOINT);
  const sent = JSON.parse(f.calls[0].init.body);
  assert.equal(sent.to, VALID_A);
  assert.equal(sent.messages[0].text, "信件摘要：會議改期");
  assert.equal(f.calls[0].init.headers.Authorization, "Bearer " + ENV[TOKEN_KEY]);
  assert.ok(!JSON.stringify(j).includes(ENV[TOKEN_KEY]));
  assert.ok(!JSON.stringify(j).includes(VALID_A));
});

test("shared 180/month quota across Phone Secretary push and Mail Shield send-line-user", async () => {
  const now = () => new Date("2026-12-27T02:00:00Z");
  const f = mockFetch();
  const counter = backend.createMemoryMonthlyCounter();
  for (let i = 0; i < 179; i++) {
    const r = await backend.handleLineNotifyRequest(notifyReq({ testPush: true }), ENV, { fetchImpl: f, counter, now });
    assert.equal(r.status, 200);
  }
  const r180 = await backend.handleLineNotifyRequest(sendReq({ lineUserId: VALID_A, message: "第 180 則", manualConfirmed: true }), ENV, { fetchImpl: f, counter, now });
  assert.equal(r180.status, 200);
  assert.equal((await r180.json()).count, 180);
  const callsBefore = f.calls.length;
  for (const req of [sendReq({ lineUserId: VALID_B, message: "第 181 則", manualConfirmed: true }), notifyReq({ testPush: true })]) {
    const blocked = await backend.handleLineNotifyRequest(req, ENV, { fetchImpl: f, counter, now });
    assert.equal(blocked.status, 429);
    const j = await blocked.json();
    assert.equal(j.code, "FREE_QUOTA_GUARD_TRIGGERED");
    assert.equal(j.paid_fallback, false);
    assert.equal(j.cap, 180);
  }
  assert.equal(f.calls.length, callsBefore);

  const counter2 = backend.createMemoryMonthlyCounter();
  for (let i = 0; i < 179; i++) {
    const r = await backend.handleLineNotifyRequest(sendReq({ lineUserId: VALID_A, message: "m" + i, manualConfirmed: true }), ENV, { fetchImpl: f, counter: counter2, now });
    assert.equal(r.status, 200);
  }
  assert.equal((await backend.handleLineNotifyRequest(notifyReq({ testPush: true }), ENV, { fetchImpl: f, counter: counter2, now })).status, 200);
  assert.equal((await backend.handleLineNotifyRequest(sendReq({ lineUserId: VALID_A, message: "over", manualConfirmed: true }), ENV, { fetchImpl: f, counter: counter2, now })).status, 429);
});

test("webhook 綁定 / 我的ID triggers free Reply API without counting push quota", async () => {
  const counter = backend.createMemoryMonthlyCounter();
  const monthKey = backend.taipeiMonthKey();
  for (const cmd of ["綁定", " 我的ID ", "我的id", "我的Id"]) {
    const f = mockFetch();
    const res = await backend.handleLineNotifyRequest(await webhookReq([textEvent(cmd)]), ENV, { fetchImpl: f, counter });
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.ok, true);
    assert.equal(j.eventCount, 1);
    assert.ok("ownerUserIdMasked" in j && "bindingHint" in j && "sourceUserIdsMasked" in j);
    assert.equal(j.replyActions.length, 1);
    assert.equal(j.replyActions[0].status, "replied");
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].url, "https://api.line.me/v2/bot/message/reply");
    const body = JSON.parse(f.calls[0].init.body);
    assert.equal(body.replyToken, "reply-token-1");
    assert.ok(body.messages[0].text.includes(VALID_A));
    assert.ok(body.messages[0].text.includes("信箱衛士"));
    assert.ok(!JSON.stringify(j).includes(ENV[TOKEN_KEY]));
  }
  assert.equal(await counter.getMonthlyCount(monthKey), 0);
});

test("webhook non-command messages do not trigger Reply API; invalid signature 401", async () => {
  const f = mockFetch();
  const res = await backend.handleLineNotifyRequest(await webhookReq([textEvent("你好"), textEvent("綁定一下")]), ENV, { fetchImpl: f });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).replyActions, []);
  assert.equal(f.calls.length, 0);
  const bad = await backend.handleLineNotifyRequest(await webhookReq([textEvent("綁定")], { valid: false }), ENV, { fetchImpl: f });
  assert.equal(bad.status, 401);
  assert.equal(f.calls.length, 0);
  const noToken = mockFetch();
  const r2 = await backend.handleLineNotifyRequest(await webhookReq([textEvent("綁定")]), { ...ENV, [TOKEN_KEY]: "" }, { fetchImpl: noToken });
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).replyActions[0].status, "LINE_CHANNEL_ACCESS_TOKEN_NOT_CONFIGURED");
  assert.equal(noToken.calls.length, 0);
});

test("static security audit for LINE binding files", () => {
  const files = ["line-binding-store.mjs", "line-binding-ui.js", "mail-shield-page.html"].map((n) => path.join(moduleDir, n));
  files.push(path.resolve(moduleDir, "..", "..", "supabase", "functions", "darkstar-phone-line-notify", "handler.mjs"));
  const sinks = ["inner" + "HTML", "outer" + "HTML", "insertAdjacent" + "HTML", "document." + "write", "ev" + "al(", "new " + "Function("];
  const cdns = ["https://" + "cdn.", "unpkg" + ".com", "jsdelivr" + ".net", "cdnjs" + ".cloudflare.com"];
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    for (const s of [...sinks, ...cdns]) assert.ok(!src.includes(s), path.basename(file) + " contains " + s);
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|sk-[0-9A-Za-z]{20,}/.test(src), path.basename(file) + " secret-like");
    assert.ok(!new RegExp("paid_fallback\\s*[:=]\\s*" + "true").test(src), path.basename(file) + " paid fallback");
  }
  const ui = fs.readFileSync(path.join(moduleDir, "line-binding-ui.js"), "utf8");
  assert.ok(!ui.includes(TOKEN_KEY));
  assert.ok(!ui.includes(["LINE_CHANNEL", "SECRET"].join("_")));
  const html = fs.readFileSync(path.join(moduleDir, "mail-shield-page.html"), "utf8");
  assert.ok(html.includes("💬 LINE 綁定與寄送"));
  assert.ok(html.includes('href="https://line.me/R/ti/p/@799exfwh" target="_blank" rel="noopener noreferrer"'));
  assert.ok(html.includes("NOT VERIFIED（本機模擬預覽模式）"));
  assert.ok(html.includes("安全上限 180 則/月"));
});
