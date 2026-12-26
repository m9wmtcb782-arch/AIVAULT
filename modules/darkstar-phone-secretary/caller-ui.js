// 來電者通話頁 UI（不使用 HTML 字串注入，全部 createElement + textContent）
import {
  PDPA_RECORDING_DISCLOSURE_ZH,
  createSecretarySession,
  formatDuration,
  formatTaipeiTimestamp,
} from "./secretary-core.mjs";
import { createVoiceCallAdapter } from "./voice-call-adapter.mjs";
import { createCallLogStore } from "./call-log-store.mjs";

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c) node.appendChild(c);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

// 本機免費 Gemini Live 測試金鑰只存於本次分頁 sessionStorage（關閉分頁自動清除），絕不寫入 localStorage。
export const GEMINI_SESSION_KEY = "aivault_phone_secretary_gemini_live_free_key_session";

function readSessionGeminiKey() {
  try {
    const ss = globalThis.sessionStorage;
    const v = ss && typeof ss.getItem === "function" ? ss.getItem(GEMINI_SESSION_KEY) : "";
    return typeof v === "string" ? v.trim() : "";
  } catch {
    return "";
  }
}

// 免費 Gemini Live 金鑰／短期權杖只從執行期設定或本次分頁 sessionStorage 讀取（不寫死）。
function runtimeCredentials() {
  const sessionKey = readSessionGeminiKey();
  if (sessionKey) return { apiKey: sessionKey };
  const cfg = globalThis.AIVAULT_PHONE_SECRETARY_CONFIG;
  if (!cfg || typeof cfg !== "object") return {};
  const out = {};
  if (typeof cfg.geminiEphemeralToken === "string" && cfg.geminiEphemeralToken.trim()) out.ephemeralToken = cfg.geminiEphemeralToken.trim();
  else if (typeof cfg.geminiFreeApiKey === "string" && cfg.geminiFreeApiKey.trim()) out.apiKey = cfg.geminiFreeApiKey.trim();
  return out;
}

const store = createCallLogStore();
let session = null;
let adapter = null;
let inCall = false;
let startedAtMs = 0;
let timerId = null;
let mode = "text_test";
let recordingResult = null;

$("pdpaText").textContent = PDPA_RECORDING_DISCLOSURE_ZH;

function setStatus(text, kind) {
  const b = $("connStatus");
  b.textContent = text;
  b.className = "badge " + (kind || "warn");
}

function addCaption(entry) {
  if (!entry) return;
  $("captionEmpty").hidden = true;
  const who = entry.speaker === "assistant" ? "暗星" : "來電者";
  const item = el("div", { class: "msg " + (entry.speaker === "assistant" ? "assistant" : "caller") }, [
    el("div", { class: "meta", text: who + " · " + (entry.taipei || formatTaipeiTimestamp(entry.at)) }),
    el("div", { text: entry.text }),
  ]);
  $("captionFeed").appendChild(item);
  $("captionFeed").scrollTop = $("captionFeed").scrollHeight;
}

function tick() {
  $("callTimer").textContent = formatDuration((Date.now() - startedAtMs) / 1000);
}

function statusForCode(code) {
  switch (code) {
    case "GEMINI_LIVE_NOT_CONFIGURED":
      return "文字測試模式 · GEMINI_LIVE_NOT_CONFIGURED（未設定 Gemini Live 免費金鑰，未連線）";
    case "QUOTA_EXHAUSTED":
      return "文字測試模式 · QUOTA_EXHAUSTED（Gemini Live 免費額度不足，未切換付費服務）";
    case "MIC_UNAVAILABLE":
      return "文字測試模式 · MIC_UNAVAILABLE（無法使用麥克風）";
    default:
      return "文字測試模式 · " + (code || "未連線 Gemini Live");
  }
}

async function startCall() {
  if (inCall) return;
  inCall = true;
  recordingResult = null;
  $("startBtn").disabled = true;
  $("hangupBtn").disabled = false;
  $("summaryCard").hidden = true;
  clear($("captionFeed"));
  $("captionEmpty").hidden = false;
  setStatus("正在確認語音引擎狀態…", "warn");

  session = createSecretarySession({ mode: "text_test" });
  adapter = createVoiceCallAdapter({
    ...runtimeCredentials(),
    onStateChange: (s) => {
      if (!inCall) return;
      if (s.connected) setStatus("Gemini Live 即時語音已連線（免費額度）", "ok");
      else if (s.mode === "text_test") setStatus(statusForCode(s.code), "warn");
    },
    onTranscript: (e) => {
      if (mode === "gemini_live") addCaption(e);
    },
  });

  const started = session.start();
  addCaption(started.transcript[0]);
  startedAtMs = Date.now();
  tick();
  timerId = setInterval(tick, 500);

  const result = await adapter.connect();
  if (!inCall) return;
  if (result.ok && result.connected) {
    mode = "gemini_live";
    setStatus("Gemini Live 即時語音已連線（免費額度）", "ok");
    $("textTestCard").hidden = true;
  } else {
    mode = "text_test";
    setStatus(statusForCode(result.code), "warn");
    $("textTestCard").hidden = false;
    $("textTestNote").textContent =
      "目前未連線 Gemini Live 即時語音（" + (result.code || "未連線") + "），改以文字輸入模擬來電內容。本模式不會假裝已連線。";
  }
  // 若麥克風可用，本機錄音（僅保留在本次頁面記憶體，不上傳）
  const mic = await adapter.checkMic();
  if (mic.ok && inCall) adapter.startRecording(mic.stream);
  if (mode === "text_test") $("callerText").focus();
}

function sendText() {
  if (!inCall || !session) return;
  const input = $("callerText");
  const value = input.value.trim();
  if (!value) return;
  input.value = "";
  const res = session.receiveCallerUtterance(value);
  const t = res.transcript;
  if (t.length >= 2) {
    addCaption(t[t.length - 2]);
    addCaption(t[t.length - 1]);
  }
  adapter.sendCallerText(value);
}

function renderSummary(summary, record) {
  const body = $("summaryBody");
  clear(body);
  const badges = el("div", { class: "row" }, [
    el("span", { class: "badge " + (summary.category === "urgent" ? "urgent" : summary.category === "cooperation" ? "coop" : ""), text: summary.categoryLabelZh }),
  ]);
  if (summary.needsImmediateCallback) badges.appendChild(el("span", { class: "badge callback", text: "需立即回電" }));
  badges.appendChild(el("span", { class: "badge", text: record.mode === "gemini_live" ? "Gemini Live" : "文字測試模式" }));
  body.appendChild(badges);
  const dl = el("dl");
  const rows = [
    ["來電時間", summary.taipeiTime + "（台北時間）"],
    ["通話時長", summary.durationLabel],
    ["姓名", summary.fields.callerName],
    ["聯絡方式", summary.fields.contactInfo],
    ["目的", summary.fields.purpose],
    ["細節", summary.fields.details],
    ["期限", summary.fields.deadline],
    ["需先準備", summary.fields.prepNeeded],
    ["暗星判斷", summary.darkstarAssessment],
  ];
  for (const [k, v] of rows) {
    dl.appendChild(el("dt", { text: k }));
    dl.appendChild(el("dd", { text: v }));
  }
  body.appendChild(dl);
  $("summaryCard").hidden = false;
}

async function hangup() {
  if (!inCall) return;
  inCall = false;
  if (timerId) clearInterval(timerId);
  timerId = null;
  tick();
  $("hangupBtn").disabled = true;
  const ended = session.hangup();
  const summary = ended.summary;
  if (adapter) {
    const rec = await adapter.stopRecording();
    recordingResult = rec && rec.ok ? rec : null;
  }
  const state = session.getState();
  const saved = store.addCall({
    createdAt: new Date(startedAtMs).toISOString(),
    callerName: summary.callerName,
    contactInfo: summary.contactInfo,
    fields: summary.fields,
    durationSec: summary.durationSec,
    category: summary.category,
    categoryLabelZh: summary.categoryLabelZh,
    urgencyScore: summary.urgencyScore,
    needsImmediateCallback: summary.needsImmediateCallback,
    majorCooperation: summary.classification.majorCooperation,
    reasons: summary.classification.reasons,
    darkstarAssessment: summary.darkstarAssessment,
    transcript: state.transcript,
    mode,
    pdpaDisclosed: summary.pdpaDisclosed,
    recordingNote: recordingResult ? "本次通話有本機錄音，但錄音只保留在通話頁記憶體，重新整理後無法播放。" : "本次通話沒有錄音（麥克風不可用或文字測試模式）。",
  });
  renderSummary(summary, { mode });
  $("saveNote").textContent = saved.ok
    ? "留言已儲存至本機來電留言庫（管理中心可查看）。暗星僅記錄與轉達，未代為答應任何合約、金額或承諾。"
    : "留言儲存失敗（" + saved.code + "）。";
  setStatus("通話已結束 · " + (mode === "gemini_live" ? "Gemini Live" : "文字測試模式"), "ok");
  $("textTestCard").hidden = true;
  $("startBtn").disabled = false;
  if (adapter) adapter.dispose();
}

$("startBtn").addEventListener("click", () => {
  startCall().catch(() => setStatus("啟動失敗，請改用文字測試模式", "warn"));
});
$("hangupBtn").addEventListener("click", () => {
  hangup().catch(() => {});
});
$("sendTextBtn").addEventListener("click", sendText);
$("callerText").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendText();
  }
});

// ---------- 本機免費 Gemini Live 測試設定（sessionStorage 限定） ----------
function refreshGeminiKeyStatus(extra) {
  const has = Boolean(readSessionGeminiKey());
  $("geminiKeyStatus").textContent =
    (extra ? extra + " " : "") +
    (has ? "本次分頁已設定免費測試金鑰（只存於 sessionStorage）。" : "目前未設定金鑰：將使用文字測試模式。");
}

$("saveGeminiKeyBtn").addEventListener("click", () => {
  const input = $("geminiKeyInput");
  const value = input.value.trim();
  if (!value) {
    refreshGeminiKeyStatus("請先輸入金鑰。");
    return;
  }
  try {
    globalThis.sessionStorage.setItem(GEMINI_SESSION_KEY, value);
    input.value = "";
    refreshGeminiKeyStatus("已儲存。");
  } catch {
    refreshGeminiKeyStatus("此瀏覽器無法使用 sessionStorage，未儲存。");
  }
});

$("clearGeminiKeyBtn").addEventListener("click", () => {
  try {
    globalThis.sessionStorage.removeItem(GEMINI_SESSION_KEY);
  } catch {
    // 忽略
  }
  $("geminiKeyInput").value = "";
  refreshGeminiKeyStatus("已清除本次金鑰。");
});

refreshGeminiKeyStatus();
