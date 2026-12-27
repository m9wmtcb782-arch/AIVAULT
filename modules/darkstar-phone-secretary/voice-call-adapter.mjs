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
    if (Array.isArray(sc.modelTurn && sc.modelTurn.parts) && typeof opts.onAudioChunk === "function") {
      for (const part of sc.modelTurn.parts) {
        const data = part && part.inlineData && part.inlineData.data;
        if (data) {
          try {
            opts.onAudioChunk(data, (part.inlineData.mimeType || "audio/pcm;rate=24000"));
          } catch {
            // 播放錯誤不影響逐字稿
          }
        }
      }
    }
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
        const quota = isQuota(reason) || (event && (event.code === 4429 || event.code === 1008));
        connected = false;
        if (mode !== "text_test") {
          setState("closed", quota ? "QUOTA_EXHAUSTED" : "CONNECTION_CLOSED", "text_test");
          mode = "text_test";
        }
        finish(textTest(quota ? "QUOTA_EXHAUSTED" : lastCode || "CONNECTION_CLOSED", quota ? "Gemini Live 免費額度不足，已切換為文字測試模式。" : "Gemini Live 連線已關閉，已切換為文字測試模式。"));
      };
    });
  }

  function sendAudioChunk(base64Pcm16) {
    if (!connected || !socket || typeof socket.send !== "function" || typeof base64Pcm16 !== "string" || !base64Pcm16) {
      return { ok: false, code: connected ? "INVALID_AUDIO" : "NOT_CONNECTED", paid_fallback: false };
    }
    try {
      socket.send(JSON.stringify({ realtimeInput: { audio: { data: base64Pcm16, mimeType: "audio/pcm;rate=16000" } } }));
      return { ok: true, paid_fallback: false };
    } catch {
      return { ok: false, code: "SEND_FAILED", paid_fallback: false };
    }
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
    sendAudioChunk,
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

// ============================================================================
// 階段 4：雙層免費即時語音（Gemini Live 免費 → 手機內建免費語音 → 文字輸入）
// ============================================================================

export const VOICE_TIERS = Object.freeze(["gemini_live", "browser_voice", "text_mode"]);
export const PCM_INPUT_RATE = 16000;
export const PCM_OUTPUT_RATE = 24000;

export const FALLBACK_REASON_ZH = Object.freeze({
  RELAY_OFFLINE: "目前離線，無法連線語音中繼",
  RELAY_CONNECTION_ERROR: "語音中繼無法連線",
  RELAY_CONNECTION_CLOSED: "語音中繼連線已關閉",
  RELAY_TIMEOUT: "語音中繼連線逾時",
  RELAY_UNAVAILABLE: "語音中繼尚未就緒",
  RELAY_ERROR: "語音中繼發生錯誤",
  QUOTA_EXHAUSTED: "免費額度已達上限",
  AUTH_REQUIRED: "需要登入授權",
  CORS_OR_NETWORK_ERROR: "網路或跨網域限制",
  GEMINI_LIVE_NOT_CONFIGURED: "尚未設定免費連線",
  MIC_UNAVAILABLE: "麥克風無法使用",
  CONNECTION_ERROR: "連線錯誤",
  CONNECTION_CLOSED: "連線已關閉",
  GEMINI_LIVE_ERROR: "服務錯誤",
  WEBSOCKET_UNSUPPORTED: "瀏覽器不支援即時連線",
  TOKEN_ENDPOINT_ERROR: "取得短期權杖失敗",
});

export function fallbackNoticeZh(code, nextTier) {
  if (nextTier === "browser_voice") {
    if (code === "QUOTA_EXHAUSTED") return "暗星即時語音免費額度已達上限，已切換為手機內建免費語音（$0）";
    const reason = FALLBACK_REASON_ZH[code] || "未連線";
    return "暗星即時語音目前未連線（" + reason + "），已切換為手機內建免費語音（$0）";
  }
  const reason = code === "QUOTA_EXHAUSTED" ? "免費額度已達上限" : FALLBACK_REASON_ZH[code] || "未連線";
  return "暗星即時語音目前未連線（" + reason + "），且此瀏覽器不支援內建語音，已切換為文字輸入模式（$0）";
}

/**
 * 三層自動降級：gemini_live → browser_voice → text_mode。
 */
export function decideVoiceTier({ geminiResult, browserVoiceAvailable } = {}) {
  const r = geminiResult && typeof geminiResult === "object" ? geminiResult : {};
  if (r.ok === true && r.connected === true) {
    return { tier: "gemini_live", code: null, notice: "Gemini Live 即時語音已連線（免費額度）", paid_fallback: false };
  }
  const code = typeof r.code === "string" && r.code ? r.code : "GEMINI_LIVE_NOT_CONFIGURED";
  const tier = browserVoiceAvailable ? "browser_voice" : "text_mode";
  return { tier, code, notice: fallbackNoticeZh(code, tier), paid_fallback: false };
}

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Float32 音訊 → 16-bit PCM（小端序）→ base64。可選擇重新取樣到 16kHz。
 */
export function float32ToPcm16Base64(input, inputRate = PCM_INPUT_RATE, targetRate = PCM_INPUT_RATE) {
  let samples = input instanceof Float32Array ? input : Float32Array.from(input || []);
  if (inputRate && targetRate && inputRate !== targetRate && samples.length) {
    const ratio = inputRate / targetRate;
    const outLen = Math.max(1, Math.round(samples.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const left = Math.floor(pos);
      const frac = pos - left;
      const a = samples[left] || 0;
      const b = samples[Math.min(left + 1, samples.length - 1)] ?? a;
      out[i] = a + (b - a) * frac;
    }
    samples = out;
  }
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, v < 0 ? Math.round(v * 32768) : Math.round(v * 32767), true);
  }
  return bytesToBase64(bytes);
}

export function decodePcm16ToFloat32(data) {
  const bytes = typeof data === "string" ? base64ToBytes(data) : data instanceof Uint8Array ? data : new Uint8Array(data || 0);
  const count = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}

export function decodePcm16ToAudioBuffer(audioCtx, data, sampleRate = PCM_OUTPUT_RATE) {
  if (!audioCtx || typeof audioCtx.createBuffer !== "function") return null;
  const floats = decodePcm16ToFloat32(data);
  const buffer = audioCtx.createBuffer(1, Math.max(1, floats.length), sampleRate);
  if (typeof buffer.copyToChannel === "function") buffer.copyToChannel(floats, 0);
  else buffer.getChannelData(0).set(floats);
  return buffer;
}

/**
 * iOS Safari 需要在使用者手勢中建立／喚醒 AudioContext。
 */
export async function unlockAudioContext(audioCtxFactory) {
  try {
    const factory =
      typeof audioCtxFactory === "function"
        ? audioCtxFactory
        : () => {
            const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
            return AC ? new AC() : null;
          };
    const ctx = factory();
    if (!ctx) return { ok: false, code: "AUDIO_CONTEXT_UNSUPPORTED", ctx: null };
    if (ctx.state === "suspended" && typeof ctx.resume === "function") await ctx.resume();
    // 播放一段靜音，確保 iOS 解除鎖定
    if (typeof ctx.createBuffer === "function" && typeof ctx.createBufferSource === "function") {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    }
    return { ok: true, ctx, state: ctx.state };
  } catch {
    return { ok: false, code: "AUDIO_CONTEXT_UNLOCK_FAILED", ctx: null };
  }
}

export function createPcmPlayer(audioCtx) {
  let nextTime = 0;
  const sources = new Set();
  function playPcmAudioChunk(data, sampleRate = PCM_OUTPUT_RATE) {
    if (!audioCtx) return false;
    try {
      const buffer = decodePcm16ToAudioBuffer(audioCtx, data, sampleRate);
      if (!buffer) return false;
      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(audioCtx.destination);
      const start = Math.max(audioCtx.currentTime, nextTime);
      src.start(start);
      nextTime = start + buffer.duration;
      sources.add(src);
      src.onended = () => sources.delete(src);
      return true;
    } catch {
      return false;
    }
  }
  function stopPlayback() {
    for (const s of Array.from(sources)) {
      try {
        s.stop();
      } catch {
        // 忽略
      }
    }
    sources.clear();
    nextTime = 0;
  }
  return { playPcmAudioChunk, stopPlayback };
}

/**
 * 麥克風 → 16kHz PCM16 base64 串流（Gemini Live realtimeInput 上行）。
 */
export function createPcmMicStreamer({ audioCtx, stream, onChunk, processorFactory } = {}) {
  let source = null;
  let processor = null;
  let sink = null;
  function start() {
    if (!audioCtx || !stream || typeof audioCtx.createMediaStreamSource !== "function") return { ok: false, code: "MIC_STREAM_UNSUPPORTED" };
    try {
      source = audioCtx.createMediaStreamSource(stream);
      processor = typeof processorFactory === "function" ? processorFactory(audioCtx) : audioCtx.createScriptProcessor(4096, 1, 1);
      sink = audioCtx.createGain();
      sink.gain.value = 0;
      source.connect(processor);
      processor.connect(sink);
      sink.connect(audioCtx.destination);
      processor.onaudioprocess = (event) => {
        try {
          const channel = event.inputBuffer.getChannelData(0);
          const b64 = float32ToPcm16Base64(channel, event.inputBuffer.sampleRate || audioCtx.sampleRate, PCM_INPUT_RATE);
          if (typeof onChunk === "function") onChunk(b64);
        } catch {
          // 忽略單塊錯誤
        }
      };
      return { ok: true };
    } catch {
      return { ok: false, code: "MIC_STREAM_FAILED" };
    }
  }
  function stop() {
    for (const node of [processor, source, sink]) {
      try {
        if (node && typeof node.disconnect === "function") node.disconnect();
      } catch {
        // 忽略
      }
    }
    if (processor) processor.onaudioprocess = null;
    processor = source = sink = null;
  }
  return { start, stop };
}

function str(v) {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * 依優先順序解析 Gemini Live 免費連線憑證（全部 $0）：
 * 1. 本次分頁 sessionStorage 手動測試金鑰
 * 2. 執行期設定 globalThis.AIVAULT_PHONE_SECRETARY_CONFIG：直接金鑰、短期權杖，或唯讀 token endpoint URL（＋選填執行期授權）
 * 絕不從程式碼讀取任何寫死的金鑰。
 */
export function resolveGeminiLiveCredentials({ sessionApiKey, runtimeConfig } = {}) {
  const session = str(sessionApiKey);
  if (session) return { kind: "api_key", apiKey: session, source: "session_storage" };
  const cfg = runtimeConfig && typeof runtimeConfig === "object" ? runtimeConfig : {};
  if (str(cfg.geminiEphemeralToken)) return { kind: "ephemeral_token", ephemeralToken: str(cfg.geminiEphemeralToken), source: "runtime_config" };
  if (str(cfg.geminiFreeApiKey)) return { kind: "api_key", apiKey: str(cfg.geminiFreeApiKey), source: "runtime_config" };
  const url = str(cfg.geminiTokenEndpointUrl);
  if (url && /^https:\/\//i.test(url)) {
    return {
      kind: "token_endpoint",
      tokenEndpointUrl: url,
      authToken: str(cfg.geminiTokenEndpointAuthToken),
      headers: cfg.geminiTokenEndpointHeaders && typeof cfg.geminiTokenEndpointHeaders === "object" ? { ...cfg.geminiTokenEndpointHeaders } : {},
      requestBody: cfg.geminiTokenEndpointBody && typeof cfg.geminiTokenEndpointBody === "object" ? { ...cfg.geminiTokenEndpointBody } : { action: "token", voice_name: "Kore" },
      source: "runtime_token_endpoint",
    };
  }
  return { kind: "none", source: "none" };
}

/**
 * 唯讀呼叫 token endpoint 取得短期權杖。失敗時誠實回報原因，不假裝已連線。
 */
export async function fetchEphemeralTokenFromEndpoint(cred, fetchImpl) {
  const f = typeof fetchImpl === "function" ? fetchImpl : globalThis.fetch;
  if (!cred || cred.kind !== "token_endpoint" || typeof f !== "function") {
    return { ok: false, code: "GEMINI_LIVE_NOT_CONFIGURED", paid_fallback: false };
  }
  const headers = { "Content-Type": "application/json", ...(cred.headers || {}) };
  if (cred.authToken) headers.Authorization = "Bearer " + cred.authToken;
  let res;
  try {
    res = await f(cred.tokenEndpointUrl, { method: "POST", headers, body: JSON.stringify(cred.requestBody || { action: "token", voice_name: "Kore" }) });
  } catch {
    return { ok: false, code: "CORS_OR_NETWORK_ERROR", paid_fallback: false };
  }
  const status = res && typeof res.status === "number" ? res.status : 0;
  if (status === 401 || status === 403) return { ok: false, code: "AUTH_REQUIRED", status, paid_fallback: false };
  if (status === 429) return { ok: false, code: "QUOTA_EXHAUSTED", status, paid_fallback: false };
  if (status < 200 || status >= 300) return { ok: false, code: "TOKEN_ENDPOINT_ERROR", status, paid_fallback: false };
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const token = body && (str(body.token) || str(body.ephemeral_token) || str(body.ephemeralToken) || str(body.name));
  if (!token) return { ok: false, code: "TOKEN_ENDPOINT_ERROR", status, paid_fallback: false };
  return { ok: true, ephemeralToken: token, model: body && str(body.model), paid_fallback: false };
}

/**
 * 第一層：解析憑證並嘗試 Gemini Live。回傳結果交給 decideVoiceTier 決定層級。
 */
export async function connectGeminiLiveTier({ credentials, adapterFactory, fetchImpl, adapterOptions = {}, connectOptions = {} } = {}) {
  const cred = credentials || { kind: "none" };
  const make = typeof adapterFactory === "function" ? adapterFactory : (o) => createVoiceCallAdapter(o);
  if (cred.kind === "none") {
    return { result: { ok: false, code: "GEMINI_LIVE_NOT_CONFIGURED", connected: false, paid_fallback: false }, adapter: null };
  }
  let adapterOpts = { ...adapterOptions };
  if (cred.kind === "api_key") adapterOpts.apiKey = cred.apiKey;
  else if (cred.kind === "ephemeral_token") adapterOpts.ephemeralToken = cred.ephemeralToken;
  else if (cred.kind === "token_endpoint") {
    const t = await fetchEphemeralTokenFromEndpoint(cred, fetchImpl);
    if (!t.ok) return { result: { ok: false, code: t.code, connected: false, status: t.status, paid_fallback: false }, adapter: null };
    adapterOpts.ephemeralToken = t.ephemeralToken;
  }
  const adapter = make(adapterOpts);
  const result = await adapter.connect(connectOptions);
  return { result, adapter };
}

// ---------- 後端語音中繼（line-webhook-relay/voice-ws）：手機不需輸入 Gemini 金鑰 ----------
export const DEFAULT_VOICE_RELAY_WS_URL = "wss://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/line-webhook-relay/voice-ws";

export function resolveVoiceRelayUrl(runtimeConfig) {
  const cfg = runtimeConfig && typeof runtimeConfig === "object" ? runtimeConfig : {};
  const custom = typeof cfg.voiceRelayWsUrl === "string" ? cfg.voiceRelayWsUrl.trim() : "";
  if (custom && /^wss:\/\//i.test(custom)) return custom;
  if (custom && /^ws:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(custom)) return custom;
  return DEFAULT_VOICE_RELAY_WS_URL;
}

/**
 * 透過後端中繼連線 Gemini Live。回傳與 createVoiceCallAdapter 相容的介面。
 */
export function createVoiceRelayAdapter(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const url = typeof opts.relayUrl === "string" && opts.relayUrl ? opts.relayUrl : DEFAULT_VOICE_RELAY_WS_URL;
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 8000;
  let socket = null;
  let connected = false;
  let disposed = false;
  const transcript = [];

  const emit = (fn, arg) => {
    if (typeof fn === "function") {
      try {
        fn(arg);
      } catch {
        // ignore
      }
    }
  };

  function addTranscript(speaker, text) {
    const t = typeof text === "string" ? text.trim() : "";
    if (!t) return;
    const entry = { speaker, text: t, at: new Date().toISOString(), taipei: formatTaipeiTimestamp(new Date()), paid_fallback: false };
    transcript.push(entry);
    emit(opts.onTranscript, entry);
  }

  function closeSocket() {
    if (socket) {
      try {
        socket.close();
      } catch {
        // ignore
      }
    }
    socket = null;
    connected = false;
  }

  function fail(code) {
    closeSocket();
    return { ok: false, code, mode: "text_test", connected: false, viaRelay: true, paid_fallback: false };
  }

  function handleMessage(msg, onReady, onFail) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "quota_exceeded" || msg.type === "relay_unavailable") {
      const code = msg.type === "quota_exceeded" ? "QUOTA_EXHAUSTED" : "RELAY_UNAVAILABLE";
      if (!connected) onFail(code);
      else {
        connected = false;
        emit(opts.onRelayFallback, { code, paid_fallback: false });
      }
      closeSocket();
      return;
    }
    if (msg.error) {
      const code = isQuota(msg.error) ? "QUOTA_EXHAUSTED" : "RELAY_ERROR";
      if (!connected) onFail(code);
      else emit(opts.onRelayFallback, { code, paid_fallback: false });
      closeSocket();
      return;
    }
    if (msg.setupComplete || msg.type === "live_open") {
      if (!connected) {
        connected = true;
        onReady();
      }
      return;
    }
    if (msg.type === "call_time_limit") {
      emit(opts.onRelayFallback, { code: "CALL_TIME_LIMIT", paid_fallback: false });
      return;
    }
    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.inputTranscription && sc.inputTranscription.text) addTranscript("caller", sc.inputTranscription.text);
    if (sc.outputTranscription && sc.outputTranscription.text) addTranscript("assistant", sc.outputTranscription.text);
    if (sc.modelTurn && Array.isArray(sc.modelTurn.parts)) {
      for (const part of sc.modelTurn.parts) {
        const data = part && part.inlineData && part.inlineData.data;
        if (data) emit(opts.onAudioChunk, data);
      }
    }
  }

  async function connect() {
    const factory = opts.webSocketFactory || (typeof globalThis.WebSocket === "function" ? (u) => new globalThis.WebSocket(u) : null);
    if (!factory) return fail("WEBSOCKET_UNSUPPORTED");
    // 瀏覽器明確離線時不嘗試連線，直接誠實回報並交由第二層處理。
    if (!opts.webSocketFactory && globalThis.navigator && globalThis.navigator.onLine === false) return fail("RELAY_OFFLINE");
    return await new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const done = (r) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(r);
      };
      try {
        socket = factory(url);
      } catch {
        done(fail("RELAY_CONNECTION_ERROR"));
        return;
      }
      timer = setTimeout(() => done(fail("RELAY_TIMEOUT")), timeoutMs);
      const ws = socket;
      ws.onmessage = async (event) => {
        let msg = null;
        try {
          msg = JSON.parse(await decodeMessage(event && event.data));
        } catch {
          return;
        }
        handleMessage(
          msg,
          () => done({ ok: true, status: "connected", mode: "gemini_live", connected: true, viaRelay: true, paid_fallback: false }),
          (code) => done(fail(code)),
        );
      };
      ws.onerror = () => done(fail("RELAY_CONNECTION_ERROR"));
      ws.onclose = () => {
        if (!settled) done(fail("RELAY_CONNECTION_CLOSED"));
        else if (connected && !disposed) {
          connected = false;
          emit(opts.onRelayFallback, { code: "RELAY_CONNECTION_CLOSED", paid_fallback: false });
        }
        connected = false;
      };
    });
  }

  function sendJson(obj) {
    if (!connected || !socket || typeof socket.send !== "function") return false;
    try {
      socket.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  return {
    viaRelay: true,
    connect,
    sendAudioChunk: (b64) => (typeof b64 === "string" && b64 && sendJson({ type: "audio", data: b64, mimeType: "audio/pcm;rate=16000" }) ? { ok: true, paid_fallback: false } : { ok: false, paid_fallback: false }),
    sendCallerText: (value) => {
      addTranscript("caller", value);
      sendJson({ type: "text", text: String(value || "") });
    },
    isConnected: () => connected,
    getTranscript: () => transcript.map((t) => ({ ...t })),
    dispose: () => {
      disposed = true;
      sendJson({ type: "close" });
      closeSocket();
    },
  };
}

export async function connectVoiceRelayTier({ adapterFactory, adapterOptions = {} } = {}) {
  const make = typeof adapterFactory === "function" ? adapterFactory : (o) => createVoiceRelayAdapter(o);
  const adapter = make(adapterOptions);
  const result = await adapter.connect();
  return { result, adapter };
}
