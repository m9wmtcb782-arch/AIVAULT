import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as voice from "../voice-call-adapter.mjs";
import * as bv from "../browser-voice-fallback.mjs";
import { createSecretarySession } from "../secretary-core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const moduleDir = path.resolve(here, "..");

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.sent = [];
    FakeSocket.instances.push(this);
  }
  send(d) { this.sent.push(d); }
  close() { this.closed = true; }
  open() { this.onopen && this.onopen(); }
  message(obj) { this.onmessage && this.onmessage({ data: JSON.stringify(obj) }); }
  drop(code, reason = "") { this.onclose && this.onclose({ code, reason }); }
}
FakeSocket.instances = [];

// ---------- 1. tier order ----------
test("3-tier fallback order gemini_live -> browser_voice -> text_mode", () => {
  assert.deepEqual([...voice.VOICE_TIERS], ["gemini_live", "browser_voice", "text_mode"]);
  const live = voice.decideVoiceTier({ geminiResult: { ok: true, connected: true }, browserVoiceAvailable: true });
  assert.equal(live.tier, "gemini_live");
  const t2 = voice.decideVoiceTier({ geminiResult: { ok: false, code: "GEMINI_LIVE_NOT_CONFIGURED" }, browserVoiceAvailable: true });
  assert.equal(t2.tier, "browser_voice");
  const t3 = voice.decideVoiceTier({ geminiResult: { ok: false, code: "GEMINI_LIVE_NOT_CONFIGURED" }, browserVoiceAvailable: false });
  assert.equal(t3.tier, "text_mode");
  for (const d of [live, t2, t3]) assert.equal(d.paid_fallback, false);
  // browser support detection decides availability
  assert.equal(bv.detectBrowserVoiceSupport({}).available, false);
  function Utter() {}
  assert.equal(bv.detectBrowserVoiceSupport({ speechSynthesis: { speak() {} }, SpeechSynthesisUtterance: Utter }).available, true);
  assert.equal(bv.detectBrowserVoiceSupport({ speechSynthesis: { speak() {} }, SpeechSynthesisUtterance: Utter, webkitSpeechRecognition: function () {} }).recognitionKind, "webkitSpeechRecognition");
});

// ---------- 2. quota ----------
test("QUOTA_EXHAUSTED via close code 1008 and quota notice", async () => {
  FakeSocket.instances = [];
  const adapter = voice.createVoiceCallAdapter({ apiKey: "runtime-placeholder", webSocketFactory: (u) => new FakeSocket(u) });
  const pending = adapter.connect({ requireMic: false });
  await Promise.resolve();
  const ws = FakeSocket.instances[0];
  ws.open();
  ws.drop(1008, "policy violation");
  const result = await pending;
  assert.equal(result.code, "QUOTA_EXHAUSTED");
  assert.equal(result.connected, false);
  const d = voice.decideVoiceTier({ geminiResult: result, browserVoiceAvailable: true });
  assert.equal(d.tier, "browser_voice");
  assert.equal(d.notice, "暗星即時語音免費額度已達上限，已切換為手機內建免費語音（$0）");
  assert.equal(d.paid_fallback, false);
  assert.equal(FakeSocket.instances.length, 1, "no retry");
  const d3 = voice.decideVoiceTier({ geminiResult: result, browserVoiceAvailable: false });
  assert.equal(d3.tier, "text_mode");
  assert.match(d3.notice, /文字輸入模式/);
});

// ---------- 3. token endpoint ----------
test("read-only token endpoint failures are reported honestly and fall back to tier 2", async () => {
  const cred = voice.resolveGeminiLiveCredentials({ runtimeConfig: { geminiTokenEndpointUrl: "https://token.example.invalid/functions/v1/voice-session" } });
  assert.equal(cred.kind, "token_endpoint");
  let calls = 0;
  const mk = (status) => async () => { calls++; return { status, json: async () => ({}) }; };
  const r401 = await voice.connectGeminiLiveTier({ credentials: cred, fetchImpl: mk(401) });
  assert.equal(r401.result.code, "AUTH_REQUIRED");
  assert.equal(r401.adapter, null);
  const d401 = voice.decideVoiceTier({ geminiResult: r401.result, browserVoiceAvailable: true });
  assert.equal(d401.tier, "browser_voice");
  assert.match(d401.notice, /需要登入授權/);
  assert.match(d401.notice, /已切換為手機內建免費語音（\$0）/);
  const r429 = await voice.connectGeminiLiveTier({ credentials: cred, fetchImpl: mk(429) });
  assert.equal(r429.result.code, "QUOTA_EXHAUSTED");
  const rNet = await voice.connectGeminiLiveTier({ credentials: cred, fetchImpl: async () => { throw new TypeError("Failed to fetch"); } });
  assert.equal(rNet.result.code, "CORS_OR_NETWORK_ERROR");
  assert.equal(voice.decideVoiceTier({ geminiResult: rNet.result, browserVoiceAvailable: false }).tier, "text_mode");
  assert.equal(calls, 2);

  // success returns token and connects with constrained endpoint
  FakeSocket.instances = [];
  const okFetch = async (url, init) => {
    assert.equal(init.method, "POST");
    assert.equal(JSON.parse(init.body).action, "token");
    assert.equal(init.headers.Authorization, undefined);
    return { status: 200, json: async () => ({ token: "ephemeral-placeholder", model: "models/gemini-3.1-flash-live-preview" }) };
  };
  const pending = voice.connectGeminiLiveTier({
    credentials: cred,
    fetchImpl: okFetch,
    adapterOptions: { webSocketFactory: (u) => new FakeSocket(u) },
    connectOptions: { requireMic: false },
  });
  await new Promise((r) => setTimeout(r, 5));
  const ws = FakeSocket.instances[0];
  assert.ok(ws.url.includes("BidiGenerateContentConstrained?access_token="));
  ws.open();
  const setup = JSON.parse(ws.sent[0]);
  const core = await import("../secretary-core.mjs");
  assert.equal(setup.setup.systemInstruction.parts[0].text, core.DARKSTAR_SECRETARY_SYSTEM_PROMPT);
  ws.message({ setupComplete: {} });
  const ok = await pending;
  assert.equal(ok.result.connected, true);
  assert.equal(voice.decideVoiceTier({ geminiResult: ok.result, browserVoiceAvailable: true }).tier, "gemini_live");
  ok.adapter.dispose();
});

test("credential priority: sessionStorage key first, then runtime config", () => {
  assert.equal(voice.resolveGeminiLiveCredentials({ sessionApiKey: "s", runtimeConfig: { geminiFreeApiKey: "r" } }).source, "session_storage");
  assert.equal(voice.resolveGeminiLiveCredentials({ runtimeConfig: { geminiEphemeralToken: "t" } }).kind, "ephemeral_token");
  assert.equal(voice.resolveGeminiLiveCredentials({ runtimeConfig: { geminiFreeApiKey: "r" } }).kind, "api_key");
  assert.equal(voice.resolveGeminiLiveCredentials({ runtimeConfig: { geminiTokenEndpointUrl: "http://insecure.example" } }).kind, "none");
  assert.equal(voice.resolveGeminiLiveCredentials({}).kind, "none");
});

// ---------- 4. PCM ----------
test("PCM 16kHz encoder/decoder helpers", () => {
  const input = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2]);
  const b64 = voice.float32ToPcm16Base64(input, 16000, 16000);
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  assert.equal(bytes.length, input.length * 2);
  const view = new DataView(bytes.buffer);
  assert.equal(view.getInt16(0, true), 0);
  assert.equal(view.getInt16(2, true), Math.round(0.5 * 32767));
  assert.equal(view.getInt16(4, true), Math.round(-0.5 * 32768));
  assert.equal(view.getInt16(6, true), 32767);
  assert.equal(view.getInt16(8, true), -32768);
  assert.equal(view.getInt16(10, true), 32767, "clipped");
  assert.equal(view.getInt16(12, true), -32768, "clipped");
  const decoded = voice.decodePcm16ToFloat32(b64);
  assert.equal(decoded.length, input.length);
  assert.ok(Math.abs(decoded[1] - 0.5) < 1e-3);
  // resample 48k -> 16k reduces length to about a third
  const long = new Float32Array(4800).map((_, i) => Math.sin(i / 10));
  const rs = voice.float32ToPcm16Base64(long, 48000, 16000);
  assert.equal(Uint8Array.from(atob(rs), (c) => c.charCodeAt(0)).length / 2, 1600);
  // audio buffer helper
  const ctx = {
    createBuffer: (ch, len, rate) => { const data = new Float32Array(len); return { duration: len / rate, copyToChannel: (src) => data.set(src), getChannelData: () => data, _data: data }; },
  };
  const buf = voice.decodePcm16ToAudioBuffer(ctx, b64, 24000);
  assert.ok(Math.abs(buf._data[3] - 1) < 1e-3);
  assert.equal(voice.PCM_INPUT_RATE, 16000);
  assert.equal(voice.PCM_OUTPUT_RATE, 24000);
});

test("unlockAudioContext resumes suspended context inside gesture", async () => {
  let resumed = false;
  const ctx = { state: "suspended", resume: async () => { resumed = true; ctx.state = "running"; }, destination: {}, createBuffer: () => ({}), createBufferSource: () => ({ connect() {}, start() {} }) };
  const r = await voice.unlockAudioContext(() => ctx);
  assert.equal(r.ok, true);
  assert.equal(resumed, true);
  const none = await voice.unlockAudioContext(() => null);
  assert.equal(none.ok, false);
});

// ---------- 5. browser voice fallback ----------
function makeFakeWindow({ stt = true } = {}) {
  const spoken = [];
  const synth = { speak: (u) => { spoken.push(u); if (u.onstart) u.onstart(); }, cancel: () => {}, getVoices: () => [
    { name: "Google 國語（臺灣）", lang: "zh-TW" }, { name: "Ting-Ting", lang: "zh-CN" },
  ] };
  function Utterance(text) { this.text = text; }
  const recognitions = [];
  function Recognition() { recognitions.push(this); this.start = () => { this.started = true; }; this.stop = () => { this.stopped = true; if (this.onend) this.onend(); }; }
  const win = { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance };
  if (stt) win.webkitSpeechRecognition = Recognition;
  return { win, spoken, recognitions };
}

test("zh-TW voice selection preference", () => {
  const voices = [{ name: "cmn", lang: "zh-CN" }, { name: "hant", lang: "zh-Hant" }, { name: "Mei-Jia", lang: "zh-TW" }];
  assert.equal(bv.selectZhTwVoice(voices).name, "Mei-Jia");
  assert.equal(bv.selectZhTwVoice(voices.slice(0, 2)).name, "hant");
  assert.equal(bv.selectZhTwVoice([{ name: "cmn", lang: "zh-CN" }]).name, "cmn");
  assert.equal(bv.selectZhTwVoice([{ name: "en", lang: "en-US" }]), null);
  assert.equal(bv.selectZhTwVoice(null), null);
  assert.equal(bv.PAID_FALLBACK, false);
});

test("TTS speak / replayLast / setMuted", () => {
  const { win, spoken } = makeFakeWindow();
  const f = bv.createBrowserVoiceFallback({ win });
  assert.equal(f.unlockTts(), true);
  assert.equal(f.speak("您好"), true);
  const last = spoken[spoken.length - 1];
  assert.equal(last.text, "您好");
  assert.equal(last.lang, "zh-TW");
  assert.equal(last.voice.lang, "zh-TW");
  const before = spoken.length;
  assert.equal(f.replayLast(), true);
  assert.equal(spoken.length, before + 1);
  assert.equal(spoken[spoken.length - 1].text, "您好");
  f.setMuted(true);
  assert.equal(f.isMuted(), true);
  assert.equal(f.speak("不會播出"), false);
  assert.equal(f.replayLast(), false);
  f.setMuted(false);
  assert.equal(f.speak("恢復"), true);
  f.dispose();
});

test("STT feeds recognized speech into secretary state machine and triggers next spoken prompt", () => {
  const { win, spoken, recognitions } = makeFakeWindow();
  const session = createSecretarySession();
  session.start();
  const f = bv.createBrowserVoiceFallback({
    win,
    onTranscript: (e) => {
      if (e.isFinal) {
        const res = session.receiveCallerUtterance(e.text);
        f.speak(res.reply);
      }
    },
  });
  const r = f.startListening();
  assert.equal(r.ok, true);
  const rec = recognitions[0];
  assert.equal(rec.lang, "zh-TW");
  assert.equal(rec.interimResults, true);
  assert.equal(rec.continuous, false);
  assert.equal(f.isListening(), true);
  rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "我是王" }], { isFinal: false })] });
  rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "我是王小明" }], { isFinal: true })] });
  assert.equal(session.getState().fields.callerName, "王小明");
  assert.equal(spoken[spoken.length - 1].text, "方便留下您的聯絡方式嗎？例如電話或 Email。");
  f.stopListening();
  assert.equal(f.isListening(), false);
  f.dispose();

  const noStt = bv.createBrowserVoiceFallback({ win: makeFakeWindow({ stt: false }).win });
  assert.equal(noStt.startListening().code, "STT_UNAVAILABLE");
});

// ---------- 6. LINE ----------
test("LINE in-app browser detection", () => {
  assert.equal(bv.isLineInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari Line/14.12.0"), true);
  assert.equal(bv.isLineInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"), false);
  assert.equal(bv.isLineInAppBrowser("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36"), false);
  assert.equal(bv.isLineInAppBrowser(""), false);
  const caller = fs.readFileSync(path.join(moduleDir, "caller.html"), "utf8");
  assert.ok(caller.includes("偵測到 LINE 內建瀏覽器：若聽不到聲音或麥克風無法啟用，請點右下角 ⋯ →『以預設瀏覽器（Safari）開啟』"));
  for (const s of ["🎙️ 按一下說話", "🔊 重聽", "🔇 靜音", "免費即時語音留言", "不擅自承諾合約或金額", "sessionStorage"]) assert.ok(caller.includes(s), "caller.html missing " + s);
});

// ---------- 7. security ----------
function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

test("security audit for dual free voice files", () => {
  assert.ok(fs.existsSync(path.join(moduleDir, "browser-voice-fallback.mjs")));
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
    new RegExp(["s", "b_publishable_"].join("") + "[0-9A-Za-z_-]{10,}"),
    new RegExp(["gs", "k_"].join("") + "[0-9A-Za-z]{20,}"),
    new RegExp("\\b" + ["s", "k-"].join("") + "[0-9A-Za-z_-]{20,}"),
    new RegExp("\\b" + ["ey", "J"].join("") + "[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"),
  ];
  for (const f of walk(moduleDir)) {
    const src = fs.readFileSync(f, "utf8");
    const name = path.relative(moduleDir, f);
    if (/\.(mjs|js|html|css)$/.test(f)) {
      for (const re of unsafe) assert.ok(!re.test(src), name + " unsafe sink");
      for (const re of cdn) assert.ok(!re.test(src), name + " CDN");
    }
    for (const re of secrets) assert.ok(!re.test(src), name + " hardcoded secret");
    assert.ok(!/paid_fallback\s*[:=]\s*true/.test(src), name + " paid_fallback true");
    if (!name.startsWith("tests") && /\.(mjs|js)$/.test(f)) {
      // 電話秘書模組不直接 fetch；token endpoint 透過可注入 fetchImpl（預設 globalThis.fetch）
      const fetches = (src.match(/\bfetch\s*\(/g) || []).length;
      if (name === "index-ui.js") assert.equal(fetches, 1);
      else assert.equal(fetches, 0, name + " calls fetch directly");
      // 允許的公開預設端點（不含任何金鑰）：第一基地 line-webhook-relay 與其 voice-ws 語音中繼
      const withoutPresets = src
        .replaceAll("https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/line-webhook-relay", "")
        .replaceAll("wss://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/line-webhook-relay/voice-ws", "");
      assert.ok(!/supabase\.co/.test(withoutPresets), name + " hardcodes Supabase endpoint");
    }
  }
  assert.equal(voice.PAID_FALLBACK, false);
  assert.equal(bv.PAID_FALLBACK, false);
});
