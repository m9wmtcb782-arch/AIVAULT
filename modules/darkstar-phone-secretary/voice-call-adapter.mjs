// AIVAULT 電話秘書 — Gemini Live 即時語音接聽轉接器（$0 免費版）
// 金鑰只由執行期傳入，絕不寫死、絕不保存。離線測試可注入 webSocketFactory。
import { DARKSTAR_SECRETARY_SYSTEM_PROMPT, formatTaipeiTimestamp } from "./secretary-core.mjs";

export const PAID_FALLBACK = false;

export const VOICE_ENGINE_CONFIG = Object.freeze({
  engine: "gemini-live-free",
  paid_fallback: false,
  costTier: "free_only",
  liveStatus: "NOT_VERIFIED_UNTIL_LIVE_SESSION",
});

export const GEMINI_LIVE_MODEL = "models/gemini-3.1-flash-live-preview";
const LIVE_BASE = "wss://generativelanguage.googleapis.com/ws/google.ai.google.generativelanguage.v1beta.GenerativeService.";

export const AUDIO_MIME_CANDIDATES = Object.freeze(["audio/mp4", "audio/webm;codecs=opus", "audio/webm"]);

export function detectSupportedAudioMimeType(mediaRecorderClass) {
  const MR = mediaRecorderClass;
  if (!MR || typeof MR.isTypeSupported !== "function") return null;
  for (const type of AUDIO_MIME_CANDIDATES) {
    try {
      if (MR.isTypeSupported(type)) return type;
    } catch {
      // 忽略偵測錯誤，繼續嘗試下一個格式
    }
  }
  return null;
}

function isQuota(value) {
  if (value == null) return false;
  let s = "";
  try {
    s = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    s = String(value);
  }
  return /\b429\b|resource[_ -]?exhausted|quota|rate[_ -]?limit|too many requests|額度/i.test(s);
}

export function buildGeminiLiveSecretarySetup(options = {}) {
  const voice = typeof options.voice === "string" && /^[A-Za-z]+$/.test(options.voice) ? options.voice : "Kore";
  return {
    setup: {
      model: GEMINI_LIVE_MODEL,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
        thinkingConfig: { thinkingLevel: "minimal" },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: { parts: [{ text: DARKSTAR_SECRETARY_SYSTEM_PROMPT }] },
    },
  };
}

async function decodeMessage(data) {
  if (typeof data === "string") return data;
  if (data && typeof data.text === "function") return await data.text();
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  return "";
}

export function createVoiceCallAdapter(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const now = typeof opts.now === "function" ? opts.now : () => new Date();
  let status = "idle";
  let mode = "idle";
  let lastCode = null;
  let socket = null;
  let connected = false;
  let recorder = null;
  let chunks = [];
  let recordingMime = null;
  let recording = null;
  let stream = null;
  const transcript = [];
  const objectUrls = new Set();

  function emitState(detail = {}) {
    if (typeof opts.onStateChange === "function") {
      try {
        opts.onStateChange({ status, mode, connected, code: lastCode, paid_fallback: false, ...detail });
      } catch {
        // 狀態回呼錯誤不影響轉接器
      }
    }
  }

  function setState(nextStatus, code, nextMode) {
    status = nextStatus;
    if (code !== undefined) lastCode = code;
    if (nextMode) mode = nextMode;
    emitState();
  }

  function addTranscript(speaker, value, at) {
    const t = typeof value === "string" ? value.trim() : "";
    if (!t) return null;
    const when = at || now();
    const entry = {
      speaker: speaker === "assistant" ? "assistant" : "caller",
      text: t,
      at: new Date(when).toISOString(),
      taipei: formatTaipeiTimestamp(when),
    };
    transcript.push(entry);
    if (typeof opts.onTranscript === "function") {
      try {
        opts.onTranscript({ ...entry, paid_fallback: false });
      } catch {
        // 忽略回呼錯誤
      }
    }
    return entry;
  }

  function textTest(code, message) {
    connected = false;
    setState("text_test", code, "text_test");
    return {
      ok: false,
      code,
      message,
      mode: "text_test",
      connected: false,
      textTestAvailable: true,
      paid_fallback: false,
    };
  }

  async function checkMic() {
    const md = opts.mediaDevices !== undefined ? opts.mediaDevices : globalThis.navigator && globalThis.navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== "function") return { ok: false, code: "MIC_UNAVAILABLE" };
    try {
      stream = await md.getUserMedia({ audio: true });
      return { ok: true, stream };
    } catch {
      return { ok: false, code: "MIC_UNAVAILABLE" };
    }
  }

  function handleServerMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.error) {
      const quota = isQuota(msg.error) || msg.error.code === 429;
      closeSocket();
      textTest(quota ? "QUOTA_EXHAUSTED" : "GEMINI_LIVE_ERROR", quota ? "Gemini Live 免費額度不足，已切換為文字測試模式。" : "Gemini Live 發生錯誤，已切換為文字測試模式。");
      return;
    }
    if (msg.setupComplete) {
      connected = true;
      setState("connected", null, "gemini_live");
      return;
    }
    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.inputTranscription && sc.inputTranscription.text) addTranscript("caller", sc.inputTranscription.text);
    if (sc.outputTranscription && sc.outputTranscription.text) addTranscript("assistant", sc.outputTranscription.text);
  }

  function closeSocket() {
    if (socket) {
      try {
        socket.close();
      } catch {
        // 忽略
      }
    }
    socket = null;
    connected = false;
  }

  async function connect(connectOptions = {}) {
    if (opts.paid_fallback === true || opts.paidFallback === true || connectOptions.paid_fallback === true) {
      return { ok: false, code: "PAID_FALLBACK_REJECTED", message: "不允許切換到付費服務。", mode, connected: false, paid_fallback: false };
    }
    const token = typeof opts.ephemeralToken === "string" ? opts.ephemeralToken.trim() : "";
    const apiKey = typeof opts.apiKey === "string" ? opts.apiKey.trim() : "";
    if (!token && !apiKey) {
      return textTest("GEMINI_LIVE_NOT_CONFIGURED", "尚未設定 Gemini Live 免費金鑰或短期權杖，已切換為文字測試模式。");
    }
    if (connectOptions.requireMic !== false) {
      const mic = await checkMic();
      if (!mic.ok) return textTest("MIC_UNAVAILABLE", "無法使用麥克風，已切換為文字測試模式。");
    }
    const factory = opts.webSocketFactory || (typeof globalThis.WebSocket === "function" ? (url) => new globalThis.WebSocket(url) : null);
    if (!factory) return textTest("WEBSOCKET_UNSUPPORTED", "此環境不支援即時語音連線，已切換為文字測試模式。");
    const url = token
      ? LIVE_BASE + "BidiGenerateContentConstrained?access_token=" + encodeURIComponent(token)
      : LIVE_BASE + "BidiGenerateContent?key=" + encodeURIComponent(apiKey);
    setState("connecting", null, "gemini_live");
    return await new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      try {
        socket = factory(url);
      } catch (error) {
        finish(textTest(isQuota(String(error && error.message)) ? "QUOTA_EXHAUSTED" : "CONNECTION_ERROR", "無法連線至 Gemini Live，已切換為文字測試模式。"));
        return;
      }
      const ws = socket;
      ws.onopen = () => {
        try {
          ws.send(JSON.stringify(buildGeminiLiveSecretarySetup({ voice: opts.voice })));
        } catch {
          closeSocket();
          finish(textTest("CONNECTION_ERROR", "無法送出 Gemini Live 設定，已切換為文字測試模式。"));
        }
      };
      ws.onmessage = async (event) => {
        let msg = null;
        try {
          msg = JSON.parse(await decodeMessage(event && event.data));
        } catch {
          return;
        }
        const wasConnected = connected;
        handleServerMessage(msg);
        if (!wasConnected && connected) {
          finish({ ok: true, status: "connected", mode: "gemini_live", connected: true, liveStatus: VOICE_ENGINE_CONFIG.liveStatus, paid_fallback: false });
        } else if (mode === "text_test") {
          finish({ ok: false, code: lastCode, mode: "text_test", connected: false, textTestAvailable: true, paid_fallback: false });
        }
      };
      ws.onerror = () => {
        closeSocket();
        finish(textTest("CONNECTION_ERROR", "Gemini Live 連線錯誤，已切換為文字測試模式。"));
      };
      ws.onclose = (event) => {
        const reason = event && (event.reason || event.code);
        const quota = isQuota(reason) || (event && event.code === 4429);
        connected = false;
        if (mode !== "text_test") {
          setState("closed", quota ? "QUOTA_EXHAUSTED" : "CONNECTION_CLOSED", "text_test");
          mode = "text_test";
        }
        finish(textTest(quota ? "QUOTA_EXHAUSTED" : lastCode || "CONNECTION_CLOSED", quota ? "Gemini Live 免費額度不足，已切換為文字測試模式。" : "Gemini Live 連線已關閉，已切換為文字測試模式。"));
      };
    });
  }

  function reportQuotaExhausted(detail) {
    closeSocket();
    return textTest("QUOTA_EXHAUSTED", "Gemini Live 免費額度不足" + (detail ? "：" + String(detail) : "") + "，已切換為文字測試模式。");
  }

  function enableTextTestMode(code = "TEXT_TEST_MODE") {
    return textTest(code, "已切換為文字測試模式。");
  }

  function sendCallerText(value) {
    const entry = addTranscript("caller", value);
    if (connected && socket && typeof socket.send === "function") {
      try {
        socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: String(value) }] }], turnComplete: true } }));
      } catch {
        // 送出失敗不影響逐字稿
      }
    }
    return entry;
  }

  function startRecording(mediaStream) {
    const MR = opts.MediaRecorderImpl || globalThis.MediaRecorder;
    const src = mediaStream || stream;
    if (!MR || !src) return { ok: false, code: "MIC_UNAVAILABLE", message: "無法錄音：沒有可用的麥克風或錄音功能。", paid_fallback: false };
    recordingMime = detectSupportedAudioMimeType(MR);
    chunks = [];
    try {
      recorder = recordingMime ? new MR(src, { mimeType: recordingMime }) : new MR(src);
    } catch {
      recorder = null;
      return { ok: false, code: "RECORDER_ERROR", message: "無法啟動錄音。", paid_fallback: false };
    }
    recorder.ondataavailable = (event) => {
      if (event && event.data && event.data.size > 0) chunks.push(event.data);
    };
    try {
      recorder.start();
    } catch {
      return { ok: false, code: "RECORDER_ERROR", message: "無法啟動錄音。", paid_fallback: false };
    }
    setState(status, lastCode, mode);
    return { ok: true, mimeType: recordingMime, paid_fallback: false };
  }

  function stopRecording() {
    return new Promise((resolve) => {
      if (!recorder) {
        resolve({ ok: false, code: "NOT_RECORDING", blob: null, url: null, paid_fallback: false });
        return;
      }
      const rec = recorder;
      rec.onstop = () => {
        const BlobCtor = globalThis.Blob;
        const type = recordingMime || rec.mimeType || "application/octet-stream";
        const blob = BlobCtor ? new BlobCtor(chunks, { type }) : null;
        let url = null;
        if (blob && globalThis.URL && typeof globalThis.URL.createObjectURL === "function") {
          url = globalThis.URL.createObjectURL(blob);
          objectUrls.add(url);
        }
        recording = { blob, url, mimeType: type, size: blob ? blob.size : 0 };
        recorder = null;
        resolve({ ok: true, ...recording, paid_fallback: false });
      };
      try {
        rec.stop();
      } catch {
        recorder = null;
        resolve({ ok: false, code: "RECORDER_ERROR", blob: null, url: null, paid_fallback: false });
      }
    });
  }

  function revokeRecordingUrl(url) {
    const target = url || (recording && recording.url);
    if (target && globalThis.URL && typeof globalThis.URL.revokeObjectURL === "function") {
      try {
        globalThis.URL.revokeObjectURL(target);
      } catch {
        // 忽略
      }
      objectUrls.delete(target);
      if (recording && recording.url === target) recording.url = null;
      return true;
    }
    return false;
  }

  function dispose() {
    closeSocket();
    for (const u of Array.from(objectUrls)) revokeRecordingUrl(u);
    if (stream && typeof stream.getTracks === "function") {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // 忽略
        }
      }
    }
    stream = null;
  }

  return {
    connect,
    checkMic,
    reportQuotaExhausted,
    enableTextTestMode,
    sendCallerText,
    addTranscript,
    startRecording,
    stopRecording,
    revokeRecordingUrl,
    dispose,
    getStream: () => stream,
    getRecording: () => (recording ? { ...recording } : null),
    getTranscript: () => transcript.map((e) => ({ ...e })),
    getStatus: () => ({ status, mode, connected, code: lastCode, engine: VOICE_ENGINE_CONFIG.engine, paid_fallback: false }),
  };
}
