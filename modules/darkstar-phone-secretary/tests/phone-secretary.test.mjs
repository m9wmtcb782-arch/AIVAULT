import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as core from "../secretary-core.mjs";
import * as voice from "../voice-call-adapter.mjs";
import * as storeMod from "../call-log-store.mjs";
import * as line from "../line-notify-payload.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const moduleDir = path.resolve(here, "..");

// ---------- 1. PDPA ----------
test("PDPA recording disclosure is mandatory and session transitions correctly", () => {
  assert.match(core.PDPA_RECORDING_DISCLOSURE_ZH, /個人資料保護法/);
  assert.match(core.PDPA_RECORDING_DISCLOSURE_ZH, /錄音/);
  assert.match(core.DARKSTAR_SECRETARY_SYSTEM_PROMPT, /個人資料保護法/);
  assert.ok(core.DARKSTAR_SECRETARY_SYSTEM_PROMPT.includes(core.PDPA_RECORDING_DISCLOSURE_ZH));
  assert.equal(core.PAID_FALLBACK, false);
  assert.equal(core.NO_UNAUTHORIZED_COMMITMENTS, true);
  assert.deepEqual([...core.CALL_CATEGORIES], ["urgent", "cooperation", "work", "personal", "spam_sales"]);

  const s = core.createSecretarySession();
  assert.equal(s.getState().state, "idle");
  assert.equal(s.getState().pdpaDisclosed, false);
  const started = s.start();
  assert.equal(started.state, "disclosing_pdpa");
  assert.equal(started.pdpaDisclosed, true);
  assert.ok(started.reply.startsWith(core.PDPA_RECORDING_DISCLOSURE_ZH), "first utterance must be the PDPA disclosure");
  const r1 = s.receiveCallerUtterance("我是王小明");
  assert.equal(r1.state, "collecting_info");
  const end = s.hangup();
  assert.equal(end.state, "completed");
  assert.equal(end.summary.pdpaDisclosed, true);
  assert.equal(s.getState().state, "completed");
});

// ---------- 2. guardrail ----------
test("commitment guardrail blocks unauthorized contract/price/payment commitments", () => {
  for (const bad of [
    "好的，我答應簽約。",
    "我們同意這個金額 50 萬元。",
    "同意報價，沒問題。",
    "我承諾付款。",
    "我保證會完成。",
    "可以簽約。",
  ]) {
    const g = core.checkCommitmentGuardrail(bad);
    assert.equal(g.safe, false, bad);
    assert.ok(g.violations.length > 0, bad);
    assert.equal(g.guardedReply, core.GUARDED_REPLY_ZH);
    assert.equal(g.no_unauthorized_commitments, true);
  }
  for (const ok of [
    core.GUARDED_REPLY_ZH,
    "這部分我無法代為答應，我會完整記錄並轉達本人。",
    "請問您怎麼稱呼呢？",
    core.PDPA_RECORDING_DISCLOSURE_ZH,
  ]) {
    assert.equal(core.checkCommitmentGuardrail(ok).safe, true, ok);
  }
  const s = core.createSecretarySession();
  s.start();
  const reviewed = s.reviewAssistantUtterance("好，我答應簽約並同意報價。");
  assert.equal(reviewed.safe, false);
  assert.equal(reviewed.reply, core.GUARDED_REPLY_ZH);
  assert.match(core.DARKSTAR_SECRETARY_SYSTEM_PROMPT, /嚴禁承諾/);
});

// ---------- 3. follow-ups ----------
test("dynamic follow-up progression and structured summary", () => {
  let t = new Date("2026-12-26T12:00:00Z").getTime();
  const s = core.createSecretarySession({ now: () => new Date(t) });
  const started = s.start();
  assert.equal(started.missingFields[0], "callerName");
  const steps = [
    ["我是王小明", "contactInfo"],
    ["0900-000-123", "purpose"],
    ["想討論合作提案", "details"],
    ["希望一起開發新產品的細節", "deadline"],
    ["沒有", "prepNeeded"],
  ];
  for (const [utter, nextField] of steps) {
    const r = s.receiveCallerUtterance(utter);
    assert.equal(r.nextPrompt && r.nextPrompt.field, nextField, utter + " -> " + JSON.stringify(r.nextPrompt));
    assert.equal(r.reply, core.FOLLOW_UP_PROMPTS_ZH[nextField]);
  }
  const last = s.receiveCallerUtterance("公司簡介");
  assert.equal(last.nextPrompt, null);
  assert.equal(last.fields.callerName, "王小明");
  assert.match(last.fields.contactInfo, /0900-000-123/);
  assert.equal(last.fields.deadline, "無");
  assert.equal(last.fields.prepNeeded, "公司簡介");
  t += 125000;
  const end = s.hangup();
  const sum = end.summary;
  assert.equal(sum.taipeiTime, "2026/12/26 20:00");
  assert.equal(sum.durationSec, 125);
  assert.equal(sum.durationLabel, "02:05");
  assert.equal(sum.fields.callerName, "王小明");
  for (const k of core.FOLLOW_UP_FIELDS) assert.ok(k in sum.fields);
  assert.equal(sum.category, "cooperation");
  assert.equal(sum.no_unauthorized_commitments, true);
  assert.equal(sum.paid_fallback, false);
  assert.match(sum.darkstarAssessment, /暗星判斷/);
});

// ---------- 4. classification ----------
test("call classification and needsImmediateCallback", () => {
  const urgent = core.classifyCall({ transcript: "系統出事了，請立刻回電！" });
  assert.equal(urgent.category, "urgent");
  assert.equal(urgent.needsImmediateCallback, true);
  assert.equal(urgent.categoryLabelZh, "緊急");

  const major = core.classifyCall({ purpose: "想洽談重大合作提案與策略合作" });
  assert.equal(major.category, "cooperation");
  assert.equal(major.needsImmediateCallback, true);

  const coop = core.classifyCall({ purpose: "想了解合作可能性" });
  assert.equal(coop.category, "cooperation");

  const work = core.classifyCall({ purpose: "下週專案會議的報告進度" });
  assert.equal(work.category, "work");
  assert.equal(work.needsImmediateCallback, false);

  const personal = core.classifyCall({ purpose: "我是他朋友，想約週末聚餐" });
  assert.equal(personal.category, "personal");
  assert.equal(personal.needsImmediateCallback, false);

  const spam = core.classifyCall({ transcript: "我們有貸款優惠方案要推銷，很急喔" });
  assert.equal(spam.category, "spam_sales");
  assert.equal(spam.needsImmediateCallback, false);
  assert.equal(spam.categoryLabelZh, "推銷詐騙");

  for (const r of [urgent, major, coop, work, personal, spam]) {
    assert.ok(core.CALL_CATEGORIES.includes(r.category));
    assert.ok(r.urgencyScore >= 0 && r.urgencyScore <= 100);
    assert.ok(Array.isArray(r.reasons));
    assert.equal(r.paid_fallback, false);
  }
});

// ---------- 5. Taipei time ----------
test("Taipei time formatting (UTC+8) and missing time", () => {
  assert.equal(core.formatTaipeiTimestamp("2026-12-26T12:48:00Z"), "2026/12/26 20:48");
  assert.equal(core.formatTaipeiTimestamp("2026-12-26T16:30:00Z"), "2026/12/27 00:30");
  assert.equal(core.formatTaipeiTimestamp(new Date("2026-01-01T00:05:00+08:00")), "2026/01/01 00:05");
  assert.equal(core.formatTaipeiTimestamp(Date.UTC(2026, 11, 31, 15, 59)), "2026/12/31 23:59");
  for (const bad of [null, undefined, "", "not a date", {}, "   "]) {
    assert.equal(core.formatTaipeiTimestamp(bad), "時間未提供");
  }
});

// ---------- 6. voice adapter ----------
class FakeSocket {
  constructor(url) {
    this.url = url;
    this.sent = [];
    FakeSocket.instances.push(this);
  }
  send(d) {
    this.sent.push(d);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen && this.onopen();
  }
  message(obj) {
    this.onmessage && this.onmessage({ data: JSON.stringify(obj) });
  }
}
FakeSocket.instances = [];

test("voice engine config is free-only and mime detection works", () => {
  assert.equal(voice.VOICE_ENGINE_CONFIG.engine, "gemini-live-free");
  assert.equal(voice.VOICE_ENGINE_CONFIG.paid_fallback, false);
  assert.equal(voice.VOICE_ENGINE_CONFIG.costTier, "free_only");
  assert.equal(voice.VOICE_ENGINE_CONFIG.liveStatus, "NOT_VERIFIED_UNTIL_LIVE_SESSION");
  const safari = { isTypeSupported: (t) => t === "audio/mp4" };
  const chrome = { isTypeSupported: (t) => t.startsWith("audio/webm") };
  const chromePlain = { isTypeSupported: (t) => t === "audio/webm" };
  assert.equal(voice.detectSupportedAudioMimeType(safari), "audio/mp4");
  assert.equal(voice.detectSupportedAudioMimeType(chrome), "audio/webm;codecs=opus");
  assert.equal(voice.detectSupportedAudioMimeType(chromePlain), "audio/webm");
  assert.equal(voice.detectSupportedAudioMimeType({ isTypeSupported: () => false }), null);
  assert.equal(voice.detectSupportedAudioMimeType(undefined), null);
});

test("adapter honestly reports GEMINI_LIVE_NOT_CONFIGURED and enters text-test mode", async () => {
  let factoryCalled = false;
  const a = voice.createVoiceCallAdapter({ webSocketFactory: () => { factoryCalled = true; return new FakeSocket("x"); } });
  const r = await a.connect();
  assert.equal(r.ok, false);
  assert.equal(r.code, "GEMINI_LIVE_NOT_CONFIGURED");
  assert.equal(r.mode, "text_test");
  assert.equal(r.connected, false);
  assert.equal(r.paid_fallback, false);
  assert.equal(factoryCalled, false);
  assert.equal(a.getStatus().connected, false);
});

test("adapter reports MIC_UNAVAILABLE honestly", async () => {
  const a = voice.createVoiceCallAdapter({
    apiKey: "runtime-placeholder",
    mediaDevices: { getUserMedia: async () => { throw new Error("NotAllowedError"); } },
    webSocketFactory: (u) => new FakeSocket(u),
  });
  const r = await a.connect();
  assert.equal(r.code, "MIC_UNAVAILABLE");
  assert.equal(r.mode, "text_test");
  assert.equal(r.connected, false);
  const b = voice.createVoiceCallAdapter({ apiKey: "runtime-placeholder", mediaDevices: null });
  const savedNav = globalThis.navigator;
  const r2 = await b.connect();
  assert.equal(r2.code, "MIC_UNAVAILABLE");
  void savedNav;
});

test("mock WebSocket session injects secretary prompt and connects on setupComplete", async () => {
  FakeSocket.instances = [];
  const transcripts = [];
  const a = voice.createVoiceCallAdapter({
    ephemeralToken: "runtime-ephemeral-placeholder",
    webSocketFactory: (u) => new FakeSocket(u),
    onTranscript: (e) => transcripts.push(e),
  });
  const p = a.connect({ requireMic: false });
  await Promise.resolve();
  const ws = FakeSocket.instances[0];
  assert.ok(ws.url.includes("BidiGenerateContentConstrained?access_token="));
  ws.open();
  const setup = JSON.parse(ws.sent[0]);
  assert.equal(setup.setup.model, voice.GEMINI_LIVE_MODEL);
  assert.equal(setup.setup.systemInstruction.parts[0].text, core.DARKSTAR_SECRETARY_SYSTEM_PROMPT);
  ws.message({ setupComplete: {} });
  const r = await p;
  assert.equal(r.ok, true);
  assert.equal(r.connected, true);
  assert.equal(r.mode, "gemini_live");
  assert.equal(r.paid_fallback, false);
  ws.message({ serverContent: { inputTranscription: { text: "我是測試來電者" } } });
  ws.message({ serverContent: { outputTranscription: { text: "請問您的聯絡方式？" } } });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(transcripts.length, 2);
  assert.equal(transcripts[0].speaker, "caller");
  assert.equal(transcripts[1].speaker, "assistant");
  assert.match(transcripts[0].taipei, /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
});

test("adapter reports QUOTA_EXHAUSTED on 429/quota error with no paid retry", async () => {
  FakeSocket.instances = [];
  const a = voice.createVoiceCallAdapter({ apiKey: "runtime-placeholder", webSocketFactory: (u) => new FakeSocket(u) });
  const p = a.connect({ requireMic: false });
  await Promise.resolve();
  const ws = FakeSocket.instances[0];
  assert.ok(ws.url.includes("BidiGenerateContent?key="));
  ws.open();
  ws.message({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } });
  const r = await p;
  assert.equal(r.code, "QUOTA_EXHAUSTED");
  assert.equal(r.mode, "text_test");
  assert.equal(r.connected, false);
  assert.equal(r.paid_fallback, false);
  assert.equal(FakeSocket.instances.length, 1, "no retry");
  const q = a.reportQuotaExhausted();
  assert.equal(q.code, "QUOTA_EXHAUSTED");
  const paid = voice.createVoiceCallAdapter({ apiKey: "x", [["paid", "fallback"].join("_")]: true });
  const pr = await paid.connect();
  assert.equal(pr.code, "PAID_FALLBACK_REJECTED");
});

test("MediaRecorder recording produces blob url and revoke helper works", async () => {
  class FakeRecorder {
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = opts && opts.mimeType;
    }
    static isTypeSupported(t) {
      return t === "audio/mp4";
    }
    start() {}
    stop() {
      this.ondataavailable && this.ondataavailable({ data: new Blob(["abc"], { type: "audio/mp4" }) });
      this.onstop && this.onstop();
    }
  }
  const a = voice.createVoiceCallAdapter({ MediaRecorderImpl: FakeRecorder });
  const st = a.startRecording({});
  assert.equal(st.ok, true);
  assert.equal(st.mimeType, "audio/mp4");
  const rec = await a.stopRecording();
  assert.equal(rec.ok, true);
  assert.ok(rec.blob && rec.blob.size > 0);
  assert.ok(typeof rec.url === "string" && rec.url.startsWith("blob:"));
  assert.equal(a.revokeRecordingUrl(rec.url), true);
  const none = voice.createVoiceCallAdapter({});
  assert.equal(none.startRecording(null).ok, false);
  const e = a.addTranscript("caller", "文字測試留言");
  assert.match(e.taipei, /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
  a.enableTextTestMode();
  assert.equal(a.getStatus().mode, "text_test");
});

// ---------- 7. store ----------
test("call log store CRUD, filters, handled, export/import, secret rejection, demo labels", () => {
  const storage = storeMod.createMemoryStorage();
  const store = storeMod.createCallLogStore({ storage });
  assert.equal(store.storageKey, "aivault_phone_secretary_logs_v1");
  const a = store.addCall({ id: "a", createdAt: "2026-12-26T01:00:00Z", callerName: "王小明", category: "urgent", needsImmediateCallback: true, fields: { purpose: "緊急事件" } });
  assert.equal(a.ok, true);
  store.addCall({ id: "b", createdAt: "2026-12-26T02:00:00Z", callerName: "陳合作", category: "cooperation" });
  store.addCall({ id: "c", createdAt: "2026-12-26T03:00:00Z", callerName: "推銷員", category: "spam_sales" });
  assert.equal(store.listCalls().length, 3);
  assert.equal(store.listCalls()[0].id, "c", "newest first");
  assert.equal(store.listCalls()[0].taipeiTime, "2026/12/26 11:00");
  assert.deepEqual(store.listCalls({ category: "cooperation" }).map((c) => c.id), ["b"]);
  assert.deepEqual(store.listCalls({ urgentOrCallback: true }).map((c) => c.id), ["a"]);
  assert.deepEqual(store.listCalls({ needsImmediateCallback: true }).map((c) => c.id), ["a"]);
  assert.deepEqual(store.listCalls({ query: "陳" }).map((c) => c.id), ["b"]);
  assert.equal(store.getCall("a").callerName, "王小明");
  assert.equal(store.getCall("zzz"), null);
  assert.equal(store.markHandled("b", true).record.status, "handled");
  assert.deepEqual(store.listCalls({ status: "handled" }).map((c) => c.id), ["b"]);
  assert.equal(store.listCalls({ status: "pending" }).length, 2);
  store.markHandled("b", false);
  assert.equal(store.getCall("b").status, "pending");

  const exported = store.exportCallsJson();
  const parsed = JSON.parse(exported);
  assert.equal(parsed.calls.length, 3);

  const other = storeMod.createCallLogStore({ storage: storeMod.createMemoryStorage() });
  const imp = other.importCallsJson(exported, { merge: false });
  assert.equal(imp.ok, true);
  assert.equal(other.listCalls().length, 3);

  const fakeKey = ["AI", "za"].join("") + "SyA1234567890abcdefghijklmnop";
  const bad1 = other.importCallsJson(JSON.stringify({ calls: [{ id: "x", note: fakeKey }] }));
  assert.equal(bad1.ok, false);
  assert.equal(bad1.code, "SECRET_REJECTED");
  const bad2 = other.importCallsJson(JSON.stringify({ calls: [{ id: "x", password: "hunter2" }] }));
  assert.equal(bad2.code, "SECRET_REJECTED");
  const bad3 = other.importCallsJson(JSON.stringify({ calls: [{ id: "x", api_key: "abc" }] }));
  assert.equal(bad3.code, "SECRET_REJECTED");
  const bearer = other.importCallsJson(JSON.stringify({ calls: [{ id: "x", h: ["Bea", "rer"].join("") + " abcdefghijklmnop123" }] }));
  assert.equal(bearer.code, "SECRET_REJECTED");
  assert.equal(other.importCallsJson("{not json").code, "INVALID_JSON");
  assert.equal(other.importCallsJson(JSON.stringify({ hello: 1 })).code, "INVALID_STRUCTURE");
  assert.equal(other.importCallsJson(JSON.stringify({ calls: [{ id: "x", category: "alien" }] })).code, "INVALID_CATEGORY");
  assert.equal(other.listCalls().length, 3, "failed imports do not change store");
  assert.equal(store.addCall({ id: "s", token: "abc" }).code, "SECRET_REJECTED");

  const demo = storeMod.createDemoCallRecords();
  assert.ok(demo.length >= 3);
  for (const d of demo) {
    assert.equal(d.isDemo, true);
    assert.equal(d.demoLabel, "示範資料");
  }
  store.loadDemoCalls();
  assert.equal(store.listCalls({ isDemo: true }).length, demo.length);
  assert.equal(store.listCalls({ isDemo: false }).length, 3);
  assert.equal(store.clearDemoCalls().removed, demo.length);
  assert.equal(store.listCalls().length, 3);

  assert.equal(store.deleteCall("c").ok, true);
  assert.equal(store.listCalls().length, 2);
  store.clearAllCalls();
  assert.equal(store.listCalls().length, 0);

  // persisted across store instances sharing storage
  const s2 = storeMod.createCallLogStore({ storage });
  s2.addCall({ id: "p", callerName: "持久" });
  assert.equal(storeMod.createCallLogStore({ storage }).getCall("p").callerName, "持久");
});

// ---------- 8. LINE payload ----------
test("LINE Messaging API payload structure, required fields, scrubbing, NOT VERIFIED", () => {
  assert.equal(line.LINE_PUSH_STATUS, "NOT VERIFIED");
  assert.equal(line.PAID_FALLBACK, false);
  const rec = {
    callerName: "王小明",
    contactInfo: "0900-000-123",
    createdAt: "2026-12-26T12:48:00Z",
    durationSec: 95,
    category: "cooperation",
    majorCooperation: true,
    needsImmediateCallback: true,
    fields: { purpose: "重大合作提案", details: "討論細節", deadline: "下週三", prepNeeded: "公司簡介" },
    darkstarAssessment: "暗星判斷：合作，建議立即通知本人回電。",
  };
  const r = line.buildLineNotifyPayload(rec, { managementUrl: "https://example.com/modules/darkstar-phone-secretary/index.html" });
  assert.equal(r.line_push_status, "NOT VERIFIED");
  assert.match(r.notice, /NOT VERIFIED/);
  assert.equal(r.sent, false);
  assert.equal(r.paid_fallback, false);
  const p = r.payload;
  assert.equal(typeof p.to, "string");
  assert.equal(p.messages.length, 2);
  assert.equal(p.messages[0].type, "flex");
  assert.ok(p.messages[0].altText.length > 0 && p.messages[0].altText.length <= 400);
  assert.equal(p.messages[0].contents.type, "bubble");
  assert.equal(p.messages[1].type, "text");
  const json = JSON.stringify(p);
  for (const needle of ["王小明", "0900-000-123", "2026/12/26 20:48", "01:35", "重大合作", "重大合作提案", "暗星判斷", "管理中心"]) {
    assert.ok(json.includes(needle), "missing " + needle);
  }
  assert.equal(p.messages[0].contents.footer.contents[0].action.type, "uri");

  const demo = line.buildLineNotifyPayload({ ...storeMod.createDemoCallRecords()[0] }, {});
  assert.ok(JSON.stringify(demo.payload).includes("示範資料"));
  assert.equal(demo.isDemo, true);

  const fakeKey = ["AI", "za"].join("") + "SyA1234567890abcdefghijklmnop";
  const scrubbed = line.buildLineNotifyPayload({ ...rec, callerName: "洩漏 " + fakeKey }, {});
  assert.ok(!JSON.stringify(scrubbed.payload).includes(fakeKey));
  const urgent = line.buildLineNotifyPayload({ ...rec, category: "urgent" }, {});
  assert.ok(JSON.stringify(urgent.payload).includes("緊急"));
});

// ---------- 9. static audit ----------
function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

test("static security and red-line audit of modules/darkstar-phone-secretary", async () => {
  const files = walk(moduleDir);
  const rel = files.map((f) => path.relative(moduleDir, f)).sort();
  for (const required of ["secretary-core.mjs", "voice-call-adapter.mjs", "call-log-store.mjs", "line-notify-payload.mjs", "caller.html", "index.html", "tests/phone-secretary.test.mjs"]) {
    assert.ok(rel.includes(required), "missing " + required);
  }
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
  ];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    const name = path.relative(moduleDir, f);
    if (/\.(mjs|js|html|css)$/.test(f)) {
      for (const re of unsafe) assert.ok(!re.test(src), name + " contains unsafe sink " + re);
      for (const re of cdn) assert.ok(!re.test(src), name + " contains CDN " + re);
      if (/\.html$/.test(f)) {
        for (const m of src.matchAll(/<(?:script|link)\b[^>]*(?:src|href)=["']([^"']+)["']/gi)) {
          assert.ok(!/^(https?:)?\/\//i.test(m[1]), name + " loads external " + m[1]);
          if (m[1].startsWith("data:")) continue;
          const target = path.resolve(path.dirname(f), m[1]);
          assert.ok(fs.existsSync(target), name + " references missing " + m[1]);
        }
      }
    }
    for (const re of secrets) assert.ok(!re.test(src), name + " contains hardcoded secret pattern");
    assert.ok(!/paid_fallback\s*[:=]\s*true/.test(src), name + " sets paid_fallback true");
  }
  // no external network calls in module code (fetch / XMLHttpRequest / sendBeacon)
  for (const f of files.filter((x) => !x.includes(path.sep + "tests" + path.sep))) {
    const src = fs.readFileSync(f, "utf8");
    if (path.basename(f) === "index-ui.js") {
      // 階段 1B：只允許「測試推播」按鈕在使用者已設定 Endpoint 時呼叫一次 fetch
      assert.equal((src.match(/\bfetch\s*\(/g) || []).length, 1, f + " should contain exactly one explicit test-push fetch");
      assert.ok(src.includes('testPushBtn'), f + " fetch must belong to the test push button");
    } else {
      assert.ok(!/\bfetch\s*\(/.test(src), f + " calls fetch");
    }
    assert.ok(!/XMLHttpRequest|sendBeacon/.test(src), f + " uses XHR/beacon");
  }
  for (const mod of ["secretary-core.mjs", "voice-call-adapter.mjs", "call-log-store.mjs", "line-notify-payload.mjs"]) {
    const m = await import(pathToFileURL(path.join(moduleDir, mod)).href);
    assert.equal(m.PAID_FALLBACK, false, mod);
  }
  assert.equal(voice.VOICE_ENGINE_CONFIG.paid_fallback, false);
  assert.equal(line.LINE_PUSH_STATUS, "NOT VERIFIED");
});

test("pages contain required honest labels and controls", () => {
  const caller = fs.readFileSync(path.join(moduleDir, "caller.html"), "utf8");
  for (const s of ["個人資料保護法", "開始通話", "結束通話", "免費即時語音留言", "不擅自承諾合約或金額", "callTimer", "captionFeed", "<title>AIVAULT 電話秘書｜來電通話</title>", "<h1>📞 AIVAULT 電話秘書</h1>"]) {
    assert.ok(caller.includes(s), "caller.html missing " + s);
  }
  const topBadges = caller.slice(caller.indexOf('id="topBadges"'), caller.indexOf("</div>", caller.indexOf('id="topBadges"')));
  assert.ok(!topBadges.includes("paid_fallback"), "caller top badges should not show raw paid_fallback copy");
  assert.ok(!caller.includes("暗星 AI 電話秘書"), "caller.html still has old product title");
  const index = fs.readFileSync(path.join(moduleDir, "index.html"), "utf8");
  for (const s of ["📞 AIVAULT 電話秘書", "複製來電連結", "示範資料", "LINE 通知格式預覽", "NOT VERIFIED", "匯出 JSON 備份", "匯入 JSON 備份"]) {
    assert.ok(index.includes(s), "index.html missing " + s);
  }
  const indexUi = fs.readFileSync(path.join(moduleDir, "index-ui.js"), "utf8");
  for (const s of ["全部", "緊急與需回電", "合作", "工作", "個人", "推銷詐騙", "待處理", "已處理"]) {
    assert.ok(indexUi.includes('"' + s + '"'), "index-ui.js missing filter " + s);
  }
});
