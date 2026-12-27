// line-webhook-relay + 電話秘書語音中繼：全部離線，使用注入的 mock。
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";

const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

import { handleLineWebhookRelayRequest, computeLineSignature } from "../../../supabase/functions/line-webhook-relay/handler.mjs";
import { classifyLineTextIntent, buildLineReplyMessage, BUILTIN_FALLBACK_REPLY_TEXT } from "../../../supabase/functions/line-webhook-relay/reply-engine.mjs";
import {
  handleVoiceWsRequest,
  createVoiceRateLimiter,
  isAllowedVoiceOrigin,
  MAX_CALL_DURATION_MS,
  buildVoiceSetupMessage,
} from "../../../supabase/functions/line-webhook-relay/voice-ws-handler.mjs";
import { DEFAULT_BASE1_RELAY_ENDPOINT } from "../cloud-intake-client.mjs";
import { createGmailSmtpSender, runDarkstarIntakeMailer } from "../runner/darkstar-intake-mailer.mjs";
import {
  DEFAULT_VOICE_RELAY_WS_URL,
  createVoiceRelayAdapter,
  connectVoiceRelayTier,
  resolveVoiceRelayUrl,
} from "../voice-call-adapter.mjs";

const BASE = "https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/line-webhook-relay";
const SECRET = "test-line-secret";

function memoryInbox() {
  const rows = [];
  const consumed = [];
  return {
    rows,
    consumed,
    async insertInboxEvent(row) {
      rows.push(row);
      return { ok: true, id: rows.length };
    },
    async markConsumed(id) {
      consumed.push(id);
      return { ok: true };
    },
    async pullUnconsumed() {
      return { ok: true, rows: rows.map((r, i) => ({ id: i + 1, ...r })) };
    },
  };
}

async function signedRequest(body, secret = SECRET, path = "") {
  const sig = await computeLineSignature(secret, body);
  return new Request(BASE + path, { method: "POST", headers: { "x-line-signature": sig, "content-type": "application/json" }, body });
}

function lineFetch(calls, gemini) {
  return async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("generativelanguage")) return gemini ? gemini() : new Response("{}", { status: 500 });
    if (String(url).includes("api.line.me")) return new Response("{}", { status: 200 });
    return new Response("{}", { status: 404 });
  };
}

test("webhook: valid signature stores line_inbox and replies via free Reply API", async () => {
  const inbox = memoryInbox();
  const calls = [];
  const body = JSON.stringify({ events: [{ type: "message", replyToken: "rt1", message: { type: "text", text: "你好" }, source: { userId: "U123" } }] });
  const res = await handleLineWebhookRelayRequest(await signedRequest(body), { LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_ACCESS_TOKEN: "tok" }, { lineInboxRepo: inbox, fetchImpl: lineFetch(calls) });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "{}");
  assert.equal(inbox.rows.length, 1);
  assert.equal(inbox.rows[0].raw_body, body);
  const reply = calls.find((c) => c.url.includes("api.line.me/v2/bot/message/reply"));
  assert.ok(reply, "reply API called");
  assert.deepEqual(inbox.consumed, [1]);
});

test("webhook: bad or missing signature and missing secret return 401, oversized body 413, GET 404", async () => {
  const inbox = memoryInbox();
  const body = JSON.stringify({ events: [] });
  let res = await handleLineWebhookRelayRequest(await signedRequest(body, "wrong"), { LINE_CHANNEL_SECRET: SECRET }, { lineInboxRepo: inbox });
  assert.equal(res.status, 401);
  res = await handleLineWebhookRelayRequest(new Request(BASE, { method: "POST", body }), { LINE_CHANNEL_SECRET: SECRET }, { lineInboxRepo: inbox });
  assert.equal(res.status, 401);
  res = await handleLineWebhookRelayRequest(await signedRequest(body), {}, { lineInboxRepo: inbox });
  assert.equal(res.status, 401);
  res = await handleLineWebhookRelayRequest(await signedRequest("x".repeat(70000)), { LINE_CHANNEL_SECRET: SECRET }, { lineInboxRepo: inbox });
  assert.equal(res.status, 413);
  res = await handleLineWebhookRelayRequest(new Request(BASE, { method: "GET" }), { LINE_CHANNEL_SECRET: SECRET }, { lineInboxRepo: inbox });
  assert.equal(res.status, 404);
  assert.equal(inbox.rows.length, 0);
});

test("pull: x-relay-secret required; GET and POST both return unconsumed events", async () => {
  const inbox = memoryInbox();
  inbox.rows.push({ signature: "s", raw_body: "{}" });
  let res = await handleLineWebhookRelayRequest(new Request(BASE + "/pull"), { RELAY_POLL_SECRET: "poll" }, { lineInboxRepo: inbox });
  assert.equal(res.status, 401);
  res = await handleLineWebhookRelayRequest(new Request(BASE + "/pull", { headers: { "x-relay-secret": "bad" } }), { RELAY_POLL_SECRET: "poll" }, { lineInboxRepo: inbox });
  assert.equal(res.status, 401);
  res = await handleLineWebhookRelayRequest(new Request(BASE + "/pull", { headers: { "x-relay-secret": "poll" } }), { RELAY_POLL_SECRET: "poll" }, { lineInboxRepo: inbox });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.events.length, 1);
  res = await handleLineWebhookRelayRequest(new Request(BASE + "/pull", { method: "POST", headers: { "x-relay-secret": "poll" } }), { RELAY_POLL_SECRET: "poll" }, { lineInboxRepo: inbox });
  assert.equal(res.status, 200);
});

test("reply engine: intent classification and bind reply includes userId", async () => {
  assert.equal(classifyLineTextIntent("綁定"), "bind");
  assert.equal(classifyLineTextIntent("我的ID"), "bind");
  assert.equal(classifyLineTextIntent("暗星可以做什麼"), "capabilities");
  assert.equal(classifyLineTextIntent("今天天氣"), "general");
  const r = await buildLineReplyMessage({ text: "綁定", userId: "Uabc", env: {} });
  assert.equal(r.source, "builtin_bind");
  assert.ok(r.text.includes("Uabc"));
  assert.equal(r.paid_fallback, false);
});

test("reply engine: Gemini 429, error, and timeout fall back to built-in free reply", async () => {
  const env = { GEMINI_API_KEY_LINE: "k" };
  let r = await buildLineReplyMessage({ text: "你好", env, fetchImpl: async () => new Response("{}", { status: 429 }) });
  assert.equal(r.source, "builtin_fallback");
  assert.equal(r.fallbackReason, "QUOTA_EXHAUSTED");
  assert.equal(r.text, BUILTIN_FALLBACK_REPLY_TEXT);
  r = await buildLineReplyMessage({ text: "你好", env, fetchImpl: async () => { throw new Error("net"); } });
  assert.equal(r.source, "builtin_fallback");
  r = await buildLineReplyMessage({
    text: "你好",
    env,
    timeoutMs: 20,
    fetchImpl: (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))),
  });
  assert.equal(r.fallbackReason, "GEMINI_TIMEOUT");
  r = await buildLineReplyMessage({ text: "你好", env: {} });
  assert.equal(r.fallbackReason, "GEMINI_KEY_NOT_CONFIGURED");
  r = await buildLineReplyMessage({
    text: "你好",
    env,
    fetchImpl: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "您好，我是暗星。" }] } }] }), { status: 200 }),
  });
  assert.equal(r.source, "gemini_free");
  assert.equal(r.paid_fallback, false);
});

test("CORS: GitHub Pages and localhost allowed, others not echoed", async () => {
  let res = await handleLineWebhookRelayRequest(new Request(BASE + "/intake", { method: "OPTIONS", headers: { origin: "https://m9wmtcb782-arch.github.io" } }), {});
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://m9wmtcb782-arch.github.io");
  res = await handleLineWebhookRelayRequest(new Request(BASE + "/intake", { method: "OPTIONS", headers: { origin: "http://localhost:5173" } }), {});
  assert.equal(res.headers.get("access-control-allow-origin"), "http://localhost:5173");
  res = await handleLineWebhookRelayRequest(new Request(BASE + "/intake", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), {});
  assert.equal(res.headers.get("access-control-allow-origin"), null);
});

test("preset Base 1 endpoint constant and button exist", () => {
  assert.equal(DEFAULT_BASE1_RELAY_ENDPOINT, BASE);
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(html.includes("applyBase1RelayBtn"));
  assert.ok(html.includes("套用第一基地預設端點（line-webhook-relay）"));
});

// ---------- SMTP ----------
class FakeSocket extends EventEmitter {
  constructor(replies) {
    super();
    this.replies = replies;
    this.writes = [];
    this.readyState = "open";
    this.connecting = false;
  }
  write(s) {
    this.writes.push(String(s));
    const reply = this.replies.shift();
    if (reply) queueMicrotask(() => this.emit("data", Buffer.from(reply + "\r\n")));
  }
  end() {}
}

test("SMTP adapter: AUTH LOGIN flow with injected socket, password never in errors", async () => {
  const sock = new FakeSocket(["250 ok", "334 user", "334 pass", "235 ok", "250 ok", "250 ok", "354 go", "250 queued"]);
  const sender = createGmailSmtpSender({ pass: "app-pass-secret", timeoutMs: 2000, socketFactory: async () => { setTimeout(() => sock.emit("data", Buffer.from("220 smtp\r\n")), 5); return sock; } });
  const r = await sender({ to: "caller@example.com", subject: "回覆", body: "您好" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(sock.writes.some((w) => w.startsWith("AUTH LOGIN")));
  assert.ok(!JSON.stringify(r).includes("app-pass-secret"));
  const noPass = createGmailSmtpSender({ pass: "", socketFactory: async () => sock });
  assert.equal((await noPass({ to: "caller@example.com" })).code, "SMTP_PASS_NOT_CONFIGURED");
});

test("mailer: live send stays fail-closed without authorization or SMTP password", async () => {
  let r = await runDarkstarIntakeMailer({ dryRun: false, env: { ALLOW_LIVE_SEND: "true" }, explicitFounderAuthorized: true, endpoint: "https://example.invalid", runnerToken: "t" });
  assert.equal(r.code, "LIVE_SEND_BLOCKED_FAIL_CLOSED");
  assert.equal(r.reason, "SMTP_PASS_NOT_CONFIGURED");
  r = await runDarkstarIntakeMailer({ dryRun: false, env: { DARKSTAR_SMTP_PASS: "x" }, endpoint: "https://example.invalid", runnerToken: "t" });
  assert.equal(r.code, "LIVE_SEND_BLOCKED_FAIL_CLOSED");
});

// ---------- voice-ws ----------
class FakeWs {
  constructor() {
    this.sent = [];
    this.closed = null;
    this.readyState = 1;
  }
  send(s) {
    this.sent.push(JSON.parse(s));
  }
  close(code, reason) {
    this.closed = { code, reason };
    if (this.onclose && !this._closing) {
      this._closing = true;
    }
  }
  messages() {
    return this.sent;
  }
}

function voiceReq(origin, extra = {}) {
  const headers = { upgrade: "websocket", ...extra };
  if (origin !== undefined) headers.origin = origin;
  return new Request(BASE + "/voice-ws", { headers });
}

function upgradeDeps(extra = {}) {
  const client = new FakeWs();
  const upstream = new FakeWs();
  const urls = [];
  return {
    client,
    upstream,
    urls,
    deps: {
      upgradeWebSocket: () => ({ socket: client, response: new Response(null, { status: 200 }) }),
      upstreamWsFactory: (url) => {
        urls.push(url);
        return upstream;
      },
      rateLimiter: createVoiceRateLimiter(),
      ...extra,
    },
  };
}

test("voice-ws origin: disallowed or missing origin gets 403; GitHub Pages and localhost allowed", async () => {
  assert.equal(isAllowedVoiceOrigin("https://m9wmtcb782-arch.github.io"), true);
  assert.equal(isAllowedVoiceOrigin("http://localhost:8080"), true);
  assert.equal(isAllowedVoiceOrigin("http://127.0.0.1"), true);
  for (const origin of ["https://evil.example", undefined, "https://m9wmtcb782-arch.github.io.evil.example"]) {
    const res = await handleVoiceWsRequest(voiceReq(origin), { GEMINI_API_KEY: "k" }, upgradeDeps().deps);
    assert.equal(res.status, 403, String(origin));
  }
  for (const origin of ["https://m9wmtcb782-arch.github.io", "http://localhost:3000", "http://127.0.0.1:5173"]) {
    const res = await handleVoiceWsRequest(voiceReq(origin), { GEMINI_API_KEY: "k" }, upgradeDeps().deps);
    assert.equal(res.status, 200, origin);
  }
  const res = await handleVoiceWsRequest(new Request(BASE + "/voice-ws", { headers: { origin: "https://m9wmtcb782-arch.github.io" } }), {}, upgradeDeps().deps);
  assert.equal(res.status, 426);
});

test("voice-ws: per-IP rate limit returns 429 after limit", async () => {
  const limiter = createVoiceRateLimiter({ maxRequests: 2, windowMs: 60000 });
  const statuses = [];
  for (let i = 0; i < 3; i++) {
    const h = upgradeDeps({ rateLimiter: limiter, nowMs: () => 1000 });
    const res = await handleVoiceWsRequest(voiceReq("https://m9wmtcb782-arch.github.io", { "x-forwarded-for": "203.0.113.5" }), { GEMINI_API_KEY: "k" }, h.deps);
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, [200, 200, 429]);
  const other = upgradeDeps({ rateLimiter: limiter, nowMs: () => 1000 });
  const res = await handleVoiceWsRequest(voiceReq("https://m9wmtcb782-arch.github.io", { "x-forwarded-for": "203.0.113.9" }), { GEMINI_API_KEY: "k" }, other.deps);
  assert.equal(res.status, 200);
});

test("voice-ws: setup uses Live model, Kore, audio and transcriptions; key only in upstream URL", async () => {
  const setup = buildVoiceSetupMessage().setup;
  assert.equal(setup.model, "models/gemini-3.1-flash-live-preview");
  assert.equal(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Kore");
  assert.deepEqual(setup.generationConfig.responseModalities, ["AUDIO"]);
  assert.deepEqual(setup.inputAudioTranscription, {});
  assert.deepEqual(setup.outputAudioTranscription, {});
  const text = setup.systemInstruction.parts[0].text;
  for (const w of ["個人資料保護法", "姓名", "聯絡電話", "聯絡信箱", "留言", "需求", "需要解決的事情"]) assert.ok(text.includes(w), w);

  const h = upgradeDeps();
  await handleVoiceWsRequest(voiceReq("https://m9wmtcb782-arch.github.io"), { GEMINI_API_KEY_LINE: "server-key" }, h.deps);
  h.upstream.onopen();
  assert.ok(h.urls[0].startsWith("wss://generativelanguage.googleapis.com/ws/"));
  assert.ok(h.urls[0].includes("key=server-key"));
  assert.equal(h.upstream.sent[0].setup.model, "models/gemini-3.1-flash-live-preview");
  await h.upstream.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
  assert.ok(h.client.sent.some((m) => m.type === "live_open"));
  assert.ok(!JSON.stringify(h.client.sent).includes("server-key"));

  h.client.onmessage({ data: JSON.stringify({ type: "audio", data: "AAAA", mimeType: "audio/pcm;rate=16000" }) });
  assert.deepEqual(h.upstream.sent.at(-1), { realtimeInput: { audio: { data: "AAAA", mimeType: "audio/pcm;rate=16000" } } });
  h.client.onmessage({ data: JSON.stringify({ type: "text", text: "我叫王小明" }) });
  assert.equal(h.upstream.sent.at(-1).clientContent.turns[0].parts[0].text, "我叫王小明");
  await h.upstream.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: "電話 0912345678" }, outputTranscription: { text: "好的" }, modelTurn: { parts: [{ inlineData: { data: "BBBB", mimeType: "audio/pcm;rate=24000" } }] } } }) });
  assert.ok(h.client.sent.some((m) => m.serverContent && m.serverContent.inputTranscription));
  assert.ok(h.client.sent.some((m) => m.serverContent && m.serverContent.modelTurn));
});

test("voice-ws: 300s max call duration auto-closes cleanly", async () => {
  assert.equal(MAX_CALL_DURATION_MS, 300000);
  let scheduled = null;
  const h = upgradeDeps({
    setTimeoutImpl: (fn, ms) => {
      scheduled = { fn, ms };
      return 1;
    },
    clearTimeoutImpl: () => {},
  });
  await handleVoiceWsRequest(voiceReq("https://m9wmtcb782-arch.github.io"), { GEMINI_API_KEY: "k" }, h.deps);
  assert.equal(scheduled.ms, 300000);
  scheduled.fn();
  assert.ok(h.client.sent.some((m) => m.type === "call_time_limit" && m.maxSeconds === 300));
  assert.equal(h.client.closed.code, 1000);
  assert.ok(h.upstream.closed);
});

test("voice-ws: Gemini quota error sends quota_exceeded paid_fallback false then closes", async () => {
  const h = upgradeDeps();
  await handleVoiceWsRequest(voiceReq("https://m9wmtcb782-arch.github.io"), { GEMINI_API_KEY: "k" }, h.deps);
  h.upstream.onopen();
  await h.upstream.onmessage({ data: JSON.stringify({ error: { code: 429, message: "Resource has been exhausted (quota)" } }) });
  const q = h.client.sent.find((m) => m.type === "quota_exceeded");
  assert.ok(q);
  assert.equal(q.paid_fallback, false);
  assert.ok(h.client.closed);
  assert.equal(h.urls.length, 1, "no retry on another API");

  const h2 = upgradeDeps();
  await handleVoiceWsRequest(voiceReq("https://m9wmtcb782-arch.github.io"), { GEMINI_API_KEY: "k" }, h2.deps);
  h2.upstream.onclose({ code: 1008, reason: "quota" });
  assert.ok(h2.client.sent.some((m) => m.type === "quota_exceeded" && m.paid_fallback === false));

  const h3 = upgradeDeps();
  await handleVoiceWsRequest(voiceReq("https://m9wmtcb782-arch.github.io"), {}, h3.deps);
  assert.ok(h3.client.sent.some((m) => m.type === "relay_unavailable" && m.paid_fallback === false));
  assert.equal(h3.urls.length, 0);
});

// ---------- caller relay client ----------
class FakeClientWs {
  constructor(url) {
    this.url = url;
    this.sent = [];
    FakeClientWs.last = this;
  }
  send(s) {
    this.sent.push(JSON.parse(s));
  }
  close() {
    this.closedByClient = true;
  }
  emit(obj) {
    this.onmessage({ data: JSON.stringify(obj) });
  }
}

test("caller relay: default URL and auto-connect without API key", async () => {
  assert.equal(DEFAULT_VOICE_RELAY_WS_URL, "wss://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/line-webhook-relay/voice-ws");
  assert.equal(resolveVoiceRelayUrl({}), DEFAULT_VOICE_RELAY_WS_URL);
  const urls = [];
  const p = connectVoiceRelayTier({ adapterOptions: { webSocketFactory: (u) => { urls.push(u); return new FakeClientWs(u); } } });
  await wait();
  FakeClientWs.last.emit({ type: "live_open" });
  await wait();
  const { result, adapter } = await p;
  assert.equal(urls[0], DEFAULT_VOICE_RELAY_WS_URL);
  assert.equal(result.ok, true);
  assert.equal(result.connected, true);
  assert.equal(result.paid_fallback, false);
  adapter.sendAudioChunk("QUJD");
  assert.deepEqual(FakeClientWs.last.sent.at(-1), { type: "audio", data: "QUJD", mimeType: "audio/pcm;rate=16000" });
  adapter.sendCallerText("你好");
  assert.deepEqual(FakeClientWs.last.sent.at(-1), { type: "text", text: "你好" });
  adapter.dispose();

  const ui = readFileSync(new URL("../caller-ui.js", import.meta.url), "utf8");
  assert.ok(ui.includes("connectVoiceRelayTier"));
  assert.ok(ui.includes('credentials.kind === "none"'));
});

test("caller relay: transcriptions and audio chunks are delivered for captions and intake", async () => {
  const transcripts = [];
  const audio = [];
  const adapter = createVoiceRelayAdapter({ webSocketFactory: (u) => new FakeClientWs(u), onTranscript: (e) => transcripts.push(e), onAudioChunk: (d) => audio.push(d) });
  const p = adapter.connect();
  await wait();
  FakeClientWs.last.emit({ setupComplete: {} });
  assert.equal((await p).connected, true);
  FakeClientWs.last.emit({ serverContent: { inputTranscription: { text: "我的信箱是 amy@example.com，電話 0912-345-678" } } });
  FakeClientWs.last.emit({ serverContent: { outputTranscription: { text: "收到，謝謝。" } } });
  FakeClientWs.last.emit({ serverContent: { modelTurn: { parts: [{ inlineData: { data: "UEVN", mimeType: "audio/pcm;rate=24000" } }] } } });
  await wait();
  assert.deepEqual(transcripts.map((t) => t.speaker), ["caller", "assistant"]);
  assert.ok(transcripts[0].text.includes("amy@example.com"));
  assert.deepEqual(audio, ["UEVN"]);
  adapter.dispose();
});

test("caller relay: quota_exceeded and connection failure fall back honestly", async () => {
  let adapter = createVoiceRelayAdapter({ webSocketFactory: (u) => new FakeClientWs(u) });
  let p = adapter.connect();
  await wait();
  FakeClientWs.last.emit({ type: "quota_exceeded", paid_fallback: false });
  await wait();
  let r = await p;
  assert.equal(r.ok, false);
  assert.equal(r.code, "QUOTA_EXHAUSTED");
  assert.equal(r.paid_fallback, false);

  adapter = createVoiceRelayAdapter({ webSocketFactory: (u) => new FakeClientWs(u) });
  p = adapter.connect();
  await wait();
  FakeClientWs.last.onerror();
  await wait();
  r = await p;
  assert.equal(r.code, "RELAY_CONNECTION_ERROR");

  adapter = createVoiceRelayAdapter({ webSocketFactory: () => { throw new Error("blocked"); } });
  r = await adapter.connect();
  assert.equal(r.ok, false);

  const fallbacks = [];
  adapter = createVoiceRelayAdapter({ webSocketFactory: (u) => new FakeClientWs(u), onRelayFallback: (f) => fallbacks.push(f) });
  p = adapter.connect();
  await wait();
  FakeClientWs.last.emit({ type: "live_open" });
  await p;
  FakeClientWs.last.emit({ type: "quota_exceeded", paid_fallback: false });
  await wait();
  assert.equal(fallbacks[0].code, "QUOTA_EXHAUSTED");
  assert.equal(adapter.isConnected(), false);

  const ui = readFileSync(new URL("../caller-ui.js", import.meta.url), "utf8");
  assert.ok(ui.includes("fallbackFromRelayMidCall"));
  assert.ok(ui.includes("browser_voice"));
});

// ---------- 回歸：/intake 經由 handleLineWebhookRelayRequest 的 json 回呼參數數量 ----------
const intakePayload = () => ({
  callerName: "王小明",
  callerPhone: "0912345678",
  callerEmail: "amy@example.com",
  message: "想詢問合作",
  sourceCallId: "call-regression-" + Math.random().toString(36).slice(2),
  replyPreference: "email",
});

function intakePost(body) {
  return new Request(BASE + "/intake", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://m9wmtcb782-arch.github.io", "x-forwarded-for": "198.51.100." + Math.floor(Math.random() * 200) },
    body: JSON.stringify(body),
  });
}

test("regression: POST /intake without FOUNDER_OWNER_USER_ID returns 503 STORAGE_NOT_CONFIGURED, not 500", async () => {
  const res = await handleLineWebhookRelayRequest(intakePost(intakePayload()), {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "mock-service-role",
  }, { fetchImpl: async () => { throw new Error("must not call storage"); } });
  assert.equal(res.status, 503);
  const data = await res.json();
  assert.equal(data.code, "STORAGE_NOT_CONFIGURED");
  assert.equal(data.paid_fallback, false);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://m9wmtcb782-arch.github.io");
});

test("regression: valid POST /intake with mocked Supabase returns 200 JSON without 500", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify([{ id: "intake-1" }]), { status: 201, headers: { "content-type": "application/json" } });
  };
  const res = await handleLineWebhookRelayRequest(intakePost(intakePayload()), {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "mock-service-role",
    FOUNDER_OWNER_USER_ID: "owner-1",
  }, { fetchImpl });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.stored, true);
  assert.equal(data.id, "intake-1");
  assert.equal(data.paid_fallback, false);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes("aivault_phone_secretary_intake"));
  assert.ok(JSON.parse(calls[0].init.body).owner_user_id === "owner-1");
});

test("regression: GET /intake/pending through relay returns JSON status, not 500", async () => {
  let res = await handleLineWebhookRelayRequest(new Request(BASE + "/intake/pending"), {}, {});
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "RUNNER_AUTH_NOT_CONFIGURED");

  res = await handleLineWebhookRelayRequest(
    new Request(BASE + "/intake/pending", { headers: { "x-darkstar-runner-token": "runner-mock" } }),
    { DARKSTAR_RUNNER_TOKEN: "runner-mock", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "mock-service-role" },
    {},
  );
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "STORAGE_NOT_CONFIGURED");

  res = await handleLineWebhookRelayRequest(
    new Request(BASE + "/intake/pending", { headers: { "x-darkstar-runner-token": "runner-mock" } }),
    { DARKSTAR_RUNNER_TOKEN: "runner-mock", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "mock-service-role", FOUNDER_OWNER_USER_ID: "owner-1" },
    { fetchImpl: async () => new Response(JSON.stringify([{ id: "intake-2", caller_email: "amy@example.com" }]), { status: 200 }) },
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.count, 1);
});
