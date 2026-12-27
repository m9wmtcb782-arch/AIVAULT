import { syncIntakeToCloud, CLOUD_SYNC_LOCAL_ONLY_MESSAGE } from "./cloud-intake-client.mjs";
// 來電者通話頁 UI（不使用 HTML 字串注入，全部 createElement + textContent）
import {
  PDPA_RECORDING_DISCLOSURE_ZH,
  createSecretarySession,
  formatDuration,
  formatTaipeiTimestamp,
  extractContactDetails,
  isValidEmail,
} from "./secretary-core.mjs";
import {
  createVoiceCallAdapter,
  resolveGeminiLiveCredentials,
  connectGeminiLiveTier,
  connectVoiceRelayTier,
  resolveVoiceRelayUrl,
  decideVoiceTier,
  unlockAudioContext,
  createPcmPlayer,
  createPcmMicStreamer,
} from "./voice-call-adapter.mjs";
import { createBrowserVoiceFallback, detectBrowserVoiceSupport, isLineInAppBrowser } from "./browser-voice-fallback.mjs";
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

// 免費 Gemini Live 連線資訊只從本次分頁 sessionStorage 或執行期設定讀取（不寫死）。
function runtimeCredentials() {
  const cfg = globalThis.AIVAULT_PHONE_SECRETARY_CONFIG;
  return resolveGeminiLiveCredentials({ sessionApiKey: readSessionGeminiKey(), runtimeConfig: cfg });
}

const store = createCallLogStore();
let session = null;
let adapter = null;
let relayAdapter = null;
let inCall = false;
let startedAtMs = 0;
let timerId = null;
let mode = "text_test";
let recordingResult = null;
let tier = "text_mode";
let browserVoice = null;
let audioCtx = null;
let pcmPlayer = null;
let micStreamer = null;

if (isLineInAppBrowser(globalThis.navigator && globalThis.navigator.userAgent)) {
  $("lineBrowserBanner").hidden = false;
}

const TIER_LABELS = {
  gemini_live: "語音層級：Gemini Live 即時語音（免費額度）",
  browser_voice: "語音層級：手機內建免費語音（$0）",
  text_mode: "語音層級：文字輸入模式（$0）",
};

function setTierBadge(t) {
  const b = $("voiceTierBadge");
  b.textContent = TIER_LABELS[t] || "語音層級：尚未開始";
  b.className = "badge " + (t === "gemini_live" ? "ok" : t === "browser_voice" ? "coop" : "warn");
}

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

  const credentials = runtimeCredentials();
  // 預設：透過第一基地後端語音中繼連線 Gemini Live（手機不需輸入金鑰）。
  // 只有在本次分頁手動填入進階測試金鑰時，才改用直接連線。
  const useRelay = credentials.kind === "none";
  const relayCallbacks = {
    onTranscript: (e) => {
      if (tier === "gemini_live") {
        addCaption(e);
        autofillIntakeFromConversation();
      }
    },
    onAudioChunk: (data) => {
      if (tier === "gemini_live" && pcmPlayer) pcmPlayer.playPcmAudioChunk(data);
    },
    onRelayFallback: (info) => {
      if (inCall && tier === "gemini_live") fallbackFromRelayMidCall(info && info.code);
    },
  };
  const tierResult = useRelay
    ? await connectVoiceRelayTier({
        adapterOptions: {
          ...relayCallbacks,
          relayUrl: resolveVoiceRelayUrl(globalThis.AIVAULT_PHONE_SECRETARY_CONFIG),
        },
      })
    : await connectGeminiLiveTier({
    credentials,
    adapterOptions: {
      onStateChange: (s) => {
        if (!inCall) return;
        if (s.connected) setStatus("Gemini Live 即時語音已連線（免費額度）", "ok");
      },
      onTranscript: (e) => {
        if (tier === "gemini_live") addCaption(e);
      },
      onAudioChunk: (data) => {
        if (tier === "gemini_live" && pcmPlayer) pcmPlayer.playPcmAudioChunk(data);
      },
    },
  });
  const result = tierResult.result;
  if (useRelay && tierResult.adapter) relayAdapter = tierResult.adapter;
  else if (tierResult.adapter) adapter = tierResult.adapter;
  if (!inCall) {
    if (tierResult.adapter) tierResult.adapter.dispose();
    return;
  }
  const support = detectBrowserVoiceSupport(globalThis);
  const decision = decideVoiceTier({ geminiResult: result, browserVoiceAvailable: support.available });
  tier = decision.tier;
  setTierBadge(tier);
  const notice = $("fallbackNotice");
  if (tier === "gemini_live") {
    mode = "gemini_live";
    setStatus("Gemini Live 即時語音已連線（免費額度）", "ok");
    $("textTestCard").hidden = true;
    $("browserVoiceControls").hidden = true;
    notice.hidden = true;
    if (relayAdapter && adapter && typeof adapter.checkMic === "function") {
      const relayMic = await adapter.checkMic();
      if (!relayMic.ok) $("fallbackNotice").hidden = false, ($("fallbackNotice").textContent = "無法使用麥克風，您可以用下方文字輸入與暗星對話。");
    }
    startGeminiAudioUplink();
  } else {
    mode = "text_test";
    notice.hidden = false;
    notice.textContent = decision.notice;
    // 文字輸入框在第二層與第三層都保留作為備援
    $("textTestCard").hidden = false;
    if (tier === "browser_voice") {
      setStatus("手機內建免費語音（$0）· " + (decision.code || ""), "warn");
      $("textTestNote").textContent = "您也可以直接輸入文字，暗星會以手機內建免費語音朗讀回覆。本模式不會假裝已連線 Gemini Live。";
      activateBrowserVoice(started.reply);
    } else {
      setStatus(statusForCode(decision.code), "warn");
      $("browserVoiceControls").hidden = true;
      $("textTestNote").textContent =
        "目前未連線 Gemini Live 即時語音（" + (decision.code || "未連線") + "），且此瀏覽器不支援內建語音，改以文字輸入。本模式不會假裝已連線。";
    }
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
  handleCallerUtterance(value);
}

export function handleCallerUtterance(value) {
  if (!inCall || !session) return null;
  const res = session.receiveCallerUtterance(value);
  const t = res.transcript;
  if (t.length >= 2) {
    addCaption(t[t.length - 2]);
    addCaption(t[t.length - 1]);
  }
  autofillIntakeFromConversation();
  if (tier === "browser_voice" && browserVoice && res.reply) browserVoice.speak(res.reply);
  else if (tier === "gemini_live" && relayAdapter) relayAdapter.sendCallerText(value);
  else if (tier === "gemini_live" && adapter) adapter.sendCallerText(value);
  return res;
}

function activateBrowserVoice(openingText) {
  if (browserVoice) browserVoice.dispose();
  browserVoice = createBrowserVoiceFallback({
    win: globalThis,
    lang: "zh-TW",
    onTranscript: (e) => {
      if (e && e.isFinal && e.text) handleCallerUtterance(e.text);
    },
    onListeningChange: (on) => {
      const b = $("talkBtn");
      b.textContent = on ? "🎙️ 聆聽中…（按一下停止）" : "🎙️ 按一下說話";
      b.classList.toggle("listening", Boolean(on));
      b.setAttribute("aria-pressed", on ? "true" : "false");
    },
    onError: (e) => {
      $("browserVoiceNote").hidden = false;
      $("browserVoiceNote").textContent =
        e && e.code === "STT_UNAVAILABLE" ? "此瀏覽器不支援語音辨識，請使用下方文字輸入。" : "語音辨識發生問題，請再按一次或改用文字輸入。";
    },
  });
  $("browserVoiceControls").hidden = false;
  const stt = browserVoice.support.stt;
  $("talkBtn").hidden = !stt;
  $("browserVoiceNote").hidden = stt;
  if (!stt) $("browserVoiceNote").textContent = "此瀏覽器不支援語音辨識，暗星仍會朗讀，您可以使用下方文字輸入回覆。";
  updateMuteButton();
  if (openingText) browserVoice.speak(openingText);
}

function updateMuteButton() {
  const muted = browserVoice ? browserVoice.isMuted() : false;
  $("muteBtn").textContent = muted ? "🔊 開啟語音" : "🔇 靜音";
  $("muteBtn").setAttribute("aria-pressed", muted ? "true" : "false");
}

function startGeminiAudioUplink() {
  if (!adapter || !audioCtx) return;
  const stream = adapter.getStream && adapter.getStream();
  if (!stream) return;
  micStreamer = createPcmMicStreamer({
    audioCtx,
    stream,
    onChunk: (b64) => {
      if (inCall && tier === "gemini_live" && relayAdapter) relayAdapter.sendAudioChunk(b64);
      else if (inCall && tier === "gemini_live" && adapter) adapter.sendAudioChunk(b64);
    },
  });
  micStreamer.start();
}

function renderSummary(summary, record) {
  const body = $("summaryBody");
  clear(body);
  const badges = el("div", { class: "row" }, [
    el("span", { class: "badge " + (summary.category === "urgent" ? "urgent" : summary.category === "cooperation" ? "coop" : ""), text: summary.categoryLabelZh }),
  ]);
  if (summary.needsImmediateCallback) badges.appendChild(el("span", { class: "badge callback", text: "需立即回電" }));
  badges.appendChild(el("span", { class: "badge", text: record.mode === "gemini_live" ? "Gemini Live" : tier === "browser_voice" ? "手機內建免費語音" : "文字輸入模式" }));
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


function fallbackFromRelayMidCall(code) {
  if (relayAdapter) relayAdapter.dispose();
  relayAdapter = null;
  if (micStreamer) micStreamer.stop();
  micStreamer = null;
  const support = detectBrowserVoiceSupport(globalThis);
  const notice = $("fallbackNotice");
  notice.hidden = false;
  $("textTestCard").hidden = false;
  if (support.available) {
    tier = "browser_voice";
    setTierBadge(tier);
    notice.textContent = "Gemini Live 語音中繼已中斷（" + (code || "連線結束") + "），已自動改用手機內建免費語音。";
    setStatus("手機內建免費語音（$0）", "warn");
    activateBrowserVoice("");
  } else {
    tier = "text_mode";
    setTierBadge(tier);
    notice.textContent = "Gemini Live 語音中繼已中斷（" + (code || "連線結束") + "），已改用文字輸入。";
    setStatus("文字輸入模式", "warn");
  }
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
  lastSavedCallId = saved.ok && saved.record ? saved.record.id : null;
  prefillIntakeFromSummary(summary);
  $("intakeStatus").textContent = lastSavedCallId ? "請確認以下留存資料與回覆偏好，確認後按「儲存／更新留存資料」。" : "留言未儲存，無法更新留存資料。";
  renderSummary(summary, { mode });
  $("saveNote").textContent = saved.ok
    ? "留言已儲存至本機來電留言庫（管理中心可查看）。暗星僅記錄與轉達，未代為答應任何合約、金額或承諾。"
    : "留言儲存失敗（" + saved.code + "）。";
  setStatus("通話已結束 · " + (mode === "gemini_live" ? "Gemini Live" : "文字測試模式"), "ok");
  $("textTestCard").hidden = true;
  $("startBtn").disabled = false;
  if (adapter) adapter.dispose();
  if (relayAdapter) relayAdapter.dispose();
  relayAdapter = null;
  if (micStreamer) micStreamer.stop();
  micStreamer = null;
  if (pcmPlayer) pcmPlayer.stopPlayback();
  if (browserVoice) browserVoice.dispose();
  browserVoice = null;
  $("browserVoiceControls").hidden = true;
  $("browserVoiceNote").hidden = true;
}

$("startBtn").addEventListener("click", () => {
  // iOS Safari：必須在點擊手勢中解除 AudioContext 與 speechSynthesis 鎖定
  unlockAudioContext()
    .then((r) => {
      if (r && r.ok && r.ctx) {
        audioCtx = r.ctx;
        pcmPlayer = createPcmPlayer(audioCtx);
      }
    })
    .catch(() => {});
  try {
    const unlocker = createBrowserVoiceFallback({ win: globalThis });
    unlocker.unlockTts();
  } catch {
    // 忽略
  }
  startCall().catch(() => setStatus("啟動失敗，請改用文字輸入模式", "warn"));
});

$("talkBtn").addEventListener("click", () => {
  if (!browserVoice || tier !== "browser_voice") return;
  if (browserVoice.isListening()) browserVoice.stopListening();
  else browserVoice.startListening();
});
$("replayBtn").addEventListener("click", () => {
  if (browserVoice) browserVoice.replayLast();
});
$("muteBtn").addEventListener("click", () => {
  if (!browserVoice) return;
  browserVoice.setMuted(!browserVoice.isMuted());
  updateMuteButton();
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

// ---------- 留存資料與回覆偏好確認（結構化來電建檔） ----------
let lastSavedCallId = null;
const intakeEdited = new Set();
let intakePrefTouched = false;

function intakeEmailFeedback() {
  const v = $("intakeEmail").value.trim();
  $("intakeEmailFeedback").textContent = !v ? "" : isValidEmail(v) ? "✅ 信箱格式正確" : "❌ 信箱格式不正確，請確認是否為 xxx@xxx.xxx";
}

function autofillIntakeFromConversation() {
  if (!session) return;
  const st = session.getState();
  const callerText = st.transcript.filter((t) => t.speaker === "caller").map((t) => t.text).join(" ");
  const captionText = $("captionFeed") ? $("captionFeed").textContent || "" : "";
  const found = extractContactDetails([st.fields.contactInfo || "", callerText, captionText].join(" "));
  if (found.email && !intakeEdited.has("intakeEmail") && !$("intakeEmail").value.trim()) $("intakeEmail").value = found.email;
  if (found.phone && !intakeEdited.has("intakePhone") && !$("intakePhone").value.trim()) $("intakePhone").value = found.phone;
  const name = st.fields.callerName;
  if (name && name !== "未提供" && !intakeEdited.has("intakeName") && !$("intakeName").value.trim()) $("intakeName").value = name;
  if (!intakePrefTouched) $("intakeReplyPref").value = isValidEmail($("intakeEmail").value.trim()) ? "email" : "none";
  intakeEmailFeedback();
}

function prefillIntakeFromSummary(summary) {
  autofillIntakeFromConversation();
  const setIfEmpty = (id, v) => {
    if (!intakeEdited.has(id) && !$("intake" + id.slice(6)).value && v && v !== "未提供") $("intake" + id.slice(6)).value = v;
  };
  void setIfEmpty;
  if (!intakeEdited.has("intakeMessage") && !$("intakeMessage").value.trim()) $("intakeMessage").value = summary.message && summary.message !== "未提供" ? summary.message : "";
  if (!intakeEdited.has("intakeNeeds") && !$("intakeNeeds").value.trim()) $("intakeNeeds").value = summary.needs && summary.needs !== "未提供" ? summary.needs : "";
  if (!intakeEdited.has("intakeIssue") && !$("intakeIssue").value.trim()) $("intakeIssue").value = summary.issueToResolve && summary.issueToResolve !== "未提供" ? summary.issueToResolve : "";
}

for (const id of ["intakeName", "intakePhone", "intakeEmail", "intakeMessage", "intakeNeeds", "intakeIssue"]) {
  $(id).addEventListener("input", () => {
    intakeEdited.add(id);
    if (id === "intakeEmail") {
      intakeEmailFeedback();
      if (!intakePrefTouched && isValidEmail($("intakeEmail").value.trim())) $("intakeReplyPref").value = "email";
    }
  });
}
$("intakeReplyPref").addEventListener("change", () => {
  intakePrefTouched = true;
});

$("intakeForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const email = $("intakeEmail").value.trim().toLowerCase();
  if (email && !isValidEmail(email)) {
    $("intakeStatus").textContent = "❌ 聯絡信箱格式不正確，未儲存。";
    return;
  }
  const pref = $("intakeReplyPref").value;
  const formValues = {
    callerName: $("intakeName").value.trim() || "未提供",
    callerPhone: $("intakePhone").value.trim(),
    callerEmail: email,
    message: $("intakeMessage").value.trim(),
    needs: $("intakeNeeds").value.trim(),
    issueToResolve: $("intakeIssue").value.trim(),
    replyPreference: pref,
  };
  let r;
  if (!lastSavedCallId || !store.getCall(lastSavedCallId)) {
    // 直接填表送出（未開始／結束通話）：只要有任一有效欄位就直接建立留存紀錄並同步雲端
    const meaningful = [email, formValues.callerPhone, formValues.message, formValues.needs, formValues.issueToResolve].some((v) => Boolean(v));
    if (!meaningful) {
      $("intakeStatus").textContent = "❌ 請至少填寫聯絡信箱、聯絡電話、留言內容、需求或需要解決的事情其中一項，再按「儲存／更新留存資料」。";
      return;
    }
    if (pref === "email" && !email) {
      $("intakeStatus").textContent = "❌ 您選擇「希望暗星回覆信箱」，請填寫聯絡信箱後再送出。";
      return;
    }
    const created = store.addCall({
      createdAt: new Date().toISOString(),
      ...formValues,
      mode: "text_test",
      recordingNote: "此筆為來電者直接填寫表單送出（未進行語音通話）。",
    });
    if (created.ok && created.record) lastSavedCallId = created.record.id;
    r = created;
  } else {
    r = store.updateCallRecord(lastSavedCallId, formValues);
  }
  if (r.ok) {
    // 先存本機，再嘗試選用的雲端同步（未設定 Endpoint 時不會發出任何網路請求）
    $("intakeCloudSyncStatus").textContent = "雲端同步檢查中…";
    syncIntakeToCloud(r.record)
      .then((c) => {
        if (c.ok) {
          $("intakeCloudSyncStatus").textContent =
            r.record.emailReplyStatus === "pending_darkstar"
              ? "✅ 已送出至第一基地暗星雲端資料庫，暗星將自動回覆您的信箱。"
              : "✅ 已送出至第一基地暗星雲端資料庫。";
        } else {
          $("intakeCloudSyncStatus").textContent = c.mode === "local_only" && !c.code ? CLOUD_SYNC_LOCAL_ONLY_MESSAGE : c.message || CLOUD_SYNC_LOCAL_ONLY_MESSAGE;
        }
      })
      .catch(() => {
        $("intakeCloudSyncStatus").textContent = "雲端同步未成功，本機資料已保存。NOT VERIFIED。";
      });
  }
  $("intakeStatus").textContent = r.ok
    ? "✅ 已儲存留存資料。" + (r.record.emailReplyStatus === "pending_darkstar" ? "此留言已排入暗星待回信清單，暗星將自動以 Email 回覆您的信箱。" : "")
    : "❌ 儲存失敗（" + r.code + "）。";
});
