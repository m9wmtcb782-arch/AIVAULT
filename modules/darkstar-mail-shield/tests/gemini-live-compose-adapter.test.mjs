import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  buildGeminiLiveComposeSetup,
  createGeminiLiveComposeAdapter,
  GEMINI_LIVE_MODEL,
} from "../gemini-live-compose-adapter.mjs";

const contacts = [
  { id: "1", name: "王小明", role_company: "台積電 工程師", email: "ming@example.com", password: "should-not-be-injected" },
  { id: "2", name: "王小華", role_company: "台積電 經理", email: "hua@example.com" },
];

function harness(extra = {}) {
  const sockets = [];
  const audio = {
    started: 0, stopped: 0, played: [],
    start(callback) { this.started += 1; this.callback = callback; },
    stop() { this.stopped += 1; },
    play(data) { this.played.push(data); },
    stopPlayback() {},
    close() {},
  };
  const adapter = createGeminiLiveComposeAdapter({
    userId: "alice",
    contacts,
    ephemeralToken: "test-ephemeral-placeholder",
    userSettings: { allow_compose_send: true, paid_fallback: false },
    audioBridge: audio,
    webSocketFactory: (url) => {
      const ws = {
        url, sent: [], closed: false,
        send(data) { this.sent.push(JSON.parse(data)); },
        close() { this.closed = true; },
      };
      sockets.push(ws);
      return ws;
    },
    ...extra,
  });
  async function open() {
    const promise = adapter.connect();
    const ws = sockets[sockets.length - 1];
    ws.onopen();
    ws.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
    const result = await promise;
    return { ws, result };
  }
  async function receive(ws, message) {
    ws.onmessage({ data: JSON.stringify(message) });
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { adapter, sockets, audio, open, receive };
}

test("Gemini Live setup injects contacts and Traditional Chinese compose rules", () => {
  const { setup } = buildGeminiLiveComposeSetup({ contacts });
  assert.equal(setup.model, GEMINI_LIVE_MODEL);
  assert.equal(setup.model, "models/gemini-3.1-flash-live-preview");
  assert.deepEqual(setup.generationConfig.responseModalities, ["AUDIO"]);
  assert.deepEqual(setup.inputAudioTranscription, {});
  assert.deepEqual(setup.outputAudioTranscription, {});
  const instruction = setup.systemInstruction.parts[0].text;
  for (const value of ["📇 通訊錄", "王小明", "台積電 工程師", "ming@example.com", "王小華", "繁體中文", "好，就這樣寫", "拍板定案", "已定案待真實寄信通道送出"]) {
    assert.equal(instruction.includes(value), true, value);
  }
  assert.equal(instruction.includes("should-not-be-injected"), false);
  const other = buildGeminiLiveComposeSetup({ contacts: [] }).setup.systemInstruction.parts[0].text;
  assert.equal(other.includes("ming@example.com"), false);
});

test("connects with runtime credentials and streams audio", async () => {
  const h = harness();
  const { ws, result } = await h.open();
  assert.equal(result.ok, true);
  assert.equal(result.paid_fallback, false);
  assert.equal(ws.url.includes("BidiGenerateContentConstrained?access_token="), true);
  assert.equal(ws.sent[0].setup.model, GEMINI_LIVE_MODEL);
  assert.equal((await h.adapter.startAudio()).ok, true);
  h.audio.callback("AAAA");
  assert.deepEqual(ws.sent[1], { realtimeInput: { audio: { data: "AAAA", mimeType: "audio/pcm;rate=16000" } } });
  await h.receive(ws, { serverContent: { modelTurn: { parts: [{ inlineData: { data: "BBBB" } }] } } });
  assert.deepEqual(h.audio.played, ["BBBB"]);
  h.adapter.setMuted(true);
  await h.receive(ws, { serverContent: { modelTurn: { parts: [{ inlineData: { data: "CCCC" } }] } } });
  assert.deepEqual(h.audio.played, ["BBBB"]);
  h.adapter.close();
  assert.equal(ws.closed, true);

  const direct = harness({ ephemeralToken: "", apiKey: "test-runtime-placeholder" });
  const opened = await direct.open();
  assert.equal(opened.ws.url.includes("BidiGenerateContent?key="), true);
  direct.adapter.close();
});

test("spoken turns create and revise drafts and only explicit confirmation locks", async () => {
  const h = harness();
  const { ws } = await h.open();
  await h.receive(ws, { serverContent: { inputTranscription: { text: "寫信給王小明討論下週合作提案" } } });
  await h.receive(ws, { serverContent: { outputTranscription: { text: "草稿已擬好。" }, turnComplete: true } });
  assert.equal(h.adapter.getSession().state, "drafting");
  assert.equal(h.adapter.getSession().draft.recipient.email, "ming@example.com");

  await h.receive(ws, { serverContent: { inputTranscription: { text: "加上下週三下午兩點" } } });
  await h.receive(ws, { toolCall: { functionCalls: [{ id: "t1", name: "apply_email_discussion", args: { instruction: "加上下週三下午兩點" } }] } });
  await h.receive(ws, { serverContent: { turnComplete: true } });
  let s = h.adapter.getSession();
  assert.equal(s.draft.points.filter((p) => p.includes("下週三下午兩點")).length, 1);
  assert.equal(ws.sent.some((m) => m.toolResponse?.functionResponses?.[0]?.id === "t1"), true);

  await h.receive(ws, { serverContent: { inputTranscription: { text: "好" } } });
  await h.receive(ws, { toolCall: { functionCalls: [{ id: "t2", name: "apply_email_discussion", args: { instruction: "拍板定案" } }] } });
  await h.receive(ws, { serverContent: { outputTranscription: { text: "拍板定案" }, turnComplete: true } });
  s = h.adapter.getSession();
  assert.equal(s.locked, false);
  assert.equal(s.confirmation_token, null);

  await h.receive(ws, { serverContent: { inputTranscription: { text: "好，就這樣寫" }, turnComplete: true } });
  s = h.adapter.getSession();
  assert.equal(s.state, "confirmed_ready_to_send");
  assert.equal(s.locked, true);
  assert.match(s.confirmation_token, /^confirm_/);
  assert.equal(s.sent, false);
  assert.equal(s.paid_fallback, false);

  await h.receive(ws, { serverContent: { inputTranscription: { text: "主旨改成其他內容" }, turnComplete: true } });
  assert.deepEqual(h.adapter.getSession().draft, s.draft);
  h.adapter.close();
});

test("typed discussion and button finalization use the same local safety gate", async () => {
  const h = harness();
  const { ws } = await h.open();
  assert.equal(h.adapter.sendText("寫信給台積電討論合作").ok, true);
  assert.equal(h.adapter.getSession().state, "awaiting_contact_choice");
  await h.receive(ws, { serverContent: { turnComplete: true } });
  h.adapter.selectContact("2");
  await h.receive(ws, { serverContent: { turnComplete: true } });
  assert.equal(h.adapter.getSession().draft.recipient.name, "王小華");
  const s = h.adapter.finalize();
  assert.equal(s.locked, true);
  assert.equal(s.status_label, "已定案待真實寄信通道送出");
  h.adapter.close();

  const disabled = harness({ userSettings: { allow_compose_send: false } });
  await disabled.open();
  disabled.adapter.sendText("寫信給王小明討論合作");
  assert.equal(disabled.adapter.finalize().locked, false);
  disabled.adapter.close();
});

test("missing credentials do not open a connection", async () => {
  const h = harness({ ephemeralToken: "", apiKey: "" });
  const result = await h.adapter.connect();
  assert.equal(result.ok, false);
  assert.equal(result.code, "GEMINI_LIVE_NOT_CONFIGURED");
  assert.equal(result.paid_fallback, false);
  assert.equal(h.sockets.length, 0);
  h.adapter.close();

  const paid = harness({ paid_fallback: true });
  const rejected = await paid.adapter.connect();
  assert.equal(rejected.ok, false);
  assert.equal(rejected.paid_fallback, false);
  assert.equal(paid.sockets.length, 0);
});

test("quota errors close the session without switching providers", async () => {
  const before = harness();
  const promise = before.adapter.connect();
  before.sockets[0].onclose({ code: 1008, reason: "429 RESOURCE_EXHAUSTED" });
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.code, "QUOTA_EXHAUSTED");
  assert.equal(result.paid_fallback, false);
  assert.equal(before.sockets.length, 1);

  const during = harness();
  const { ws } = await during.open();
  const statuses = [];
  await during.receive(ws, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "quota exceeded" } });
  statuses.push(during.adapter.getStatus());
  assert.deepEqual(statuses, ["error"]);
  assert.equal(ws.closed, true);
  assert.equal(during.sockets.length, 1);
  assert.equal(during.adapter.paid_fallback, false);

  const closed = harness();
  let status;
  const observed = harness({ onStatus: (event) => { status = event; } });
  const o = await observed.open();
  o.ws.onclose({ code: 1011, reason: "Quota exceeded" });
  assert.equal(status.code, "QUOTA_EXHAUSTED");
  assert.equal(status.paid_fallback, false);
  closed.adapter.close();
});

test("Gemini adapter contains no hardcoded credentials", () => {
  const source = fs.readFileSync(new URL("../gemini-live-compose-adapter.mjs", import.meta.url), "utf8");
  assert.equal(/AIza[0-9A-Za-z_-]{20,}|gsk_[0-9A-Za-z]{10,}|sk-[0-9A-Za-z]{10,}|ghp_[0-9A-Za-z]{10,}/.test(source), false);
  assert.equal(/auth_tokens\/[A-Za-z0-9_-]{8,}/.test(source), false);
  assert.equal(/localStorage|sessionStorage/.test(source), false);
});
