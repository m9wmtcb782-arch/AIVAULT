import test from "node:test";
import assert from "node:assert/strict";
import { handleLineWebhookRelayRequest, computeLineSignature } from "../../../supabase/functions/line-webhook-relay/handler.mjs";
import { detectReplyRequest } from "../../../supabase/functions/line-webhook-relay/line-email-memory.mjs";
import { RUNNER_DISPATCH_URL } from "../../../supabase/functions/line-webhook-relay/runner-dispatch.mjs";
import * as client from "../cloud-intake-client.mjs";
import * as mailer from "../runner/darkstar-intake-mailer.mjs";

const BASE = "https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/line-webhook-relay";
const SECRET = "line-secret";

function stores() {
  const memory = new Map();
  const intakes = [];
  return {
    memory,
    intakes,
    memoryRepo: {
      async upsertLineUserEmailMemory(i) {
        const prev = memory.get(i.lineUserId) || {};
        memory.set(i.lineUserId, { ...prev, callerEmail: i.callerEmail, callerName: i.callerName || prev.callerName || "", callerPhone: i.callerPhone || prev.callerPhone || "" });
        return { ok: true };
      },
      async getLineUserEmailMemory(i) {
        return memory.get(i.lineUserId) || null;
      },
    },
    intakeRepo: {
      async createIntake(r) {
        intakes.push(r);
        return { ok: true, id: "i" + intakes.length };
      },
    },
    lineInboxRepo: {
      async insertInboxEvent() {
        return { ok: true, id: 1 };
      },
      async markConsumed() {
        return { ok: true };
      },
    },
  };
}

async function linePost(text, userId = "U1", id = "m1") {
  const body = JSON.stringify({ events: [{ type: "message", replyToken: "rt", message: { type: "text", id, text }, source: { userId } }] });
  const sig = await computeLineSignature(SECRET, body);
  return new Request(BASE, { method: "POST", headers: { "x-line-signature": sig }, body });
}

function captureFetch(calls, dispatchStatus = 204) {
  return async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url) === RUNNER_DISPATCH_URL) return new Response(null, { status: dispatchStatus });
    if (String(url).includes("api.line.me")) return new Response("{}", { status: 200 });
    return new Response("{}", { status: 500 });
  };
}

function replyText(calls) {
  const c = calls.find((x) => x.url.includes("api.line.me"));
  return c ? JSON.parse(c.init.body).messages[0].text : "";
}

test("reply request detection ignores email addresses such as gmail.com", () => {
  assert.equal(detectReplyRequest("我的信箱是 alice@gmail.com"), false);
  assert.equal(detectReplyRequest("alice@email.com"), false);
  assert.equal(detectReplyRequest("請回信給我"), true);
  assert.equal(detectReplyRequest("請用 email 回覆 alice@gmail.com"), true);
});

test("LINE email without reply request is remembered and creates no intake, even gmail", async () => {
  const s = stores();
  const calls = [];
  const res = await handleLineWebhookRelayRequest(await linePost("我的信箱是 alice@gmail.com，電話 0912345678"), { LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_ACCESS_TOKEN: "t", DARKSTAR_RUNNER_DISPATCH_TOKEN: "d" }, { ...s, fetchImpl: captureFetch(calls), logger: () => {} });
  assert.equal(res.status, 200);
  assert.equal(s.memory.get("U1").callerEmail, "alice@gmail.com");
  assert.equal(s.memory.get("U1").callerPhone, "0912345678");
  assert.equal(s.intakes.length, 0);
  assert.equal(calls.filter((c) => c.url === RUNNER_DISPATCH_URL).length, 0);
  assert.match(replyText(calls), /已記住您提供的聯絡信箱/);
});

test("follow-up reply request uses remembered email and creates line_aivault intake", async () => {
  const s = stores();
  s.memory.set("U1", { callerEmail: "alice@example.com", callerName: "Alice", callerPhone: "" });
  const calls = [];
  const res = await handleLineWebhookRelayRequest(await linePost("請回信給我，我想了解合作", "U1", "m2"), { LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_ACCESS_TOKEN: "t" }, { ...s, fetchImpl: captureFetch(calls), logger: () => {} });
  assert.equal(res.status, 200);
  assert.equal(s.intakes.length, 1);
  const row = s.intakes[0];
  assert.equal(row.sourceChannel, "line_aivault");
  assert.equal(row.replyPreference, "email");
  assert.equal(row.emailReplyStatus, "pending_darkstar");
  assert.equal(row.lineUserId, "U1");
  assert.equal(row.callerEmail, "alice@example.com");
  assert.equal(row.sourceCallId, "line-m2");
  assert.match(replyText(calls), /尚未寄出/);
});

test("email plus reply request remembers, creates intake, and dispatches runner with exact payload", async () => {
  const s = stores();
  const calls = [];
  const res = await handleLineWebhookRelayRequest(await linePost("我的 email 是 bob@example.com，請寄信回覆我"), { LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_ACCESS_TOKEN: "t", DARKSTAR_RUNNER_DISPATCH_TOKEN: "dispatch-token" }, { ...s, fetchImpl: captureFetch(calls), logger: () => {} });
  assert.equal(res.status, 200);
  assert.equal(s.memory.get("U1").callerEmail, "bob@example.com");
  assert.equal(s.intakes.length, 1);
  const d = calls.find((c) => c.url === RUNNER_DISPATCH_URL);
  assert.ok(d);
  assert.equal(d.init.method, "POST");
  assert.equal(d.init.headers.Authorization, "Bearer dispatch-token");
  assert.equal(d.init.headers.Accept, "application/vnd.github+json");
  assert.equal(d.init.headers["X-GitHub-Api-Version"], "2022-11-28");
  assert.deepEqual(JSON.parse(d.init.body), { ref: "main", inputs: { live_send: "true", founder_authorized: "true" } });
  assert.equal(RUNNER_DISPATCH_URL, "https://api.github.com/repos/m9wmtcb782-arch/darkstar-cloud-runner/actions/workflows/darkstar-intake-mailer.yml/dispatches");
});

test("reply request without any email creates no intake and asks for email", async () => {
  const s = stores();
  const calls = [];
  await handleLineWebhookRelayRequest(await linePost("請回覆我"), { LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_ACCESS_TOKEN: "t" }, { ...s, fetchImpl: captureFetch(calls), logger: () => {} });
  assert.equal(s.intakes.length, 0);
  assert.match(replyText(calls), /請提供 Email/);
});

function intakePost(body) {
  return new Request(BASE + "/intake", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100." + Math.floor(Math.random() * 250) }, body: JSON.stringify(body) });
}

const pendingBody = (pref = "email", email = "amy@example.com") => ({ callerEmail: email, replyPreference: pref, message: "想了解", sourceCallId: "c-" + Math.random().toString(36).slice(2) });

test("POST /intake pending email reply dispatches runner; missing token, error, timeout still 200", async () => {
  const env = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "mock", FOUNDER_OWNER_USER_ID: "owner" };
  const mk = (dispatch) => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("aivault_phone_secretary_intake")) return new Response(JSON.stringify([{ id: "x" }]), { status: 201 });
      return dispatch(init);
    };
    return { calls, fetchImpl };
  };
  let m = mk(() => new Response(null, { status: 204 }));
  let res = await handleLineWebhookRelayRequest(intakePost(pendingBody()), { ...env, DARKSTAR_RUNNER_DISPATCH_TOKEN: "tok" }, { fetchImpl: m.fetchImpl, logger: () => {} });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).emailReplyStatus, "pending_darkstar");
  const d = m.calls.find((c) => c.url === RUNNER_DISPATCH_URL);
  assert.ok(d);
  assert.deepEqual(JSON.parse(d.init.body), { ref: "main", inputs: { live_send: "true", founder_authorized: "true" } });

  m = mk(() => new Response(null, { status: 204 }));
  res = await handleLineWebhookRelayRequest(intakePost(pendingBody()), env, { fetchImpl: m.fetchImpl, logger: () => {} });
  assert.equal(res.status, 200);
  assert.equal(m.calls.filter((c) => c.url === RUNNER_DISPATCH_URL).length, 0);

  m = mk(() => { throw new Error("network"); });
  res = await handleLineWebhookRelayRequest(intakePost(pendingBody()), { ...env, DARKSTAR_RUNNER_DISPATCH_TOKEN: "tok" }, { fetchImpl: m.fetchImpl, logger: () => {} });
  assert.equal(res.status, 200);

  m = mk(() => new Response(null, { status: 500 }));
  res = await handleLineWebhookRelayRequest(intakePost(pendingBody()), { ...env, DARKSTAR_RUNNER_DISPATCH_TOKEN: "tok" }, { fetchImpl: m.fetchImpl, logger: () => {} });
  assert.equal(res.status, 200);

  m = mk(() => new Promise(() => {}));
  const t0 = Date.now();
  res = await handleLineWebhookRelayRequest(intakePost(pendingBody()), { ...env, DARKSTAR_RUNNER_DISPATCH_TOKEN: "tok" }, { fetchImpl: m.fetchImpl, logger: () => {} });
  assert.equal(res.status, 200);
  assert.ok(Date.now() - t0 < 6000);

  m = mk(() => new Response(null, { status: 204 }));
  res = await handleLineWebhookRelayRequest(intakePost(pendingBody("none")), { ...env, DARKSTAR_RUNNER_DISPATCH_TOKEN: "tok" }, { fetchImpl: m.fetchImpl, logger: () => {} });
  assert.equal(res.status, 200);
  assert.equal(m.calls.filter((c) => c.url === RUNNER_DISPATCH_URL).length, 0, "no dispatch when email reply not requested");
});

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test("cloud client default endpoint, explicit disable, and pending_darkstar gating", async () => {
  const storage = memStorage();
  assert.equal(client.resolveCloudIntakeEndpoint(storage), client.DEFAULT_BASE1_RELAY_ENDPOINT);
  client.setCloudIntakeEndpoint("", storage);
  assert.equal(client.resolveCloudIntakeEndpoint(storage), "");
  let calls = 0;
  const local = await client.syncIntakeToCloud({ id: "a", message: "x" }, { storage, fetchImpl: async () => { calls++; } });
  assert.equal(local.mode, "local_only");
  assert.equal(calls, 0);
  client.setCloudIntakeEndpoint("https://custom.example/fn", storage);
  assert.equal(client.resolveCloudIntakeEndpoint(storage), "https://custom.example/fn");

  assert.equal(client.buildCloudIntakePayload({ id: "1", callerEmail: "a@example.com", replyPreference: "email" }).emailReplyStatus, "pending_darkstar");
  assert.equal(client.buildCloudIntakePayload({ id: "2", callerEmail: "a@example.com", replyPreference: "phone" }).emailReplyStatus, "not_requested");
  assert.equal(client.buildCloudIntakePayload({ id: "3", callerEmail: "", replyPreference: "email" }).emailReplyStatus, "not_requested");
});

test("mailer intercepts only fraud/phishing; general quote, cooperation, legal, urgent auto-reply", () => {
  for (const message of ["請提供您的密碼", "請告訴我 OTP 驗證碼", "請提供信用卡號", "請提供助記詞 seed phrase", "請立即匯款到這個帳戶", "請提供 USDT 錢包地址", "請點擊 http://bit.ly/abc 驗證", "您的帳號已被停權，請登入", "這是釣魚信件 phishing", "恭喜您中獎了"]) {
    const r = mailer.evaluateIntakeEscalation({ message });
    assert.equal(r.status, "needs_founder_review", message);
  }
  for (const item of [{ message: "想詢問報價" }, { message: "想談合作", category: "cooperation" }, { message: "想諮詢法律問題與合約" }, { message: "緊急，請回電", category: "urgent", needsImmediateCallback: true }]) {
    assert.equal(mailer.evaluateIntakeEscalation(item).escalate, false, item.message);
  }
});

test("direct reply uses free Gemini Flash and falls back without pushing back to founder", async () => {
  const item = { callerName: "王小明", callerEmail: "wang@example.com", message: "想詢問報價", needs: "電子書架方案" };
  let seen = null;
  const gemini = await mailer.buildDarkstarDirectReplyEmail(item, {
    env: { GEMINI_API_KEY: "k" },
    fetchImpl: async (url, init) => {
      seen = { url: String(url), init };
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "報價會依功能範圍與使用人數而定，請先告訴我需要的功能清單。" }] } }] }), { status: 200 });
    },
  });
  assert.equal(gemini.replySource, "gemini_flash_free");
  assert.match(seen.url, /gemini-3\.5-flash-lite:generateContent$/);
  assert.match(gemini.body, /請先告訴我需要的功能清單/);
  assert.equal(gemini.no_unauthorized_commitments, true);
  assert.equal(gemini.paid_fallback, false);

  const cases = [
    [{}, async () => new Response("{}", { status: 200 })],
    [{ GEMINI_API_KEY: "k" }, async () => new Response("{}", { status: 429 })],
    [{ GEMINI_API_KEY: "k" }, () => new Promise(() => {})],
    [{ GEMINI_API_KEY: "k" }, async () => { throw new Error("x"); }],
    [{ GEMINI_API_KEY: "k" }, async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "我會將轉達開創者處理" }] } }] }), { status: 200 })],
  ];
  for (const [env, fetchImpl] of cases) {
    const r = await mailer.buildDarkstarDirectReplyEmail(item, { env, fetchImpl, geminiTimeoutMs: 30 });
    assert.equal(r.replySource, "builtin_guidance");
    assert.equal(r.paid_fallback, false);
    assert.match(r.body, /【暗星的處理建議】/);
    assert.match(r.body, /報價/);
    assert.equal(mailer.containsPushBackToFounder(r.body), false);
    assert.doesNotMatch(r.body, /轉達開創者|交由開創者|轉呈/);
    assert.equal(r.no_unauthorized_commitments, true);
  }
});
