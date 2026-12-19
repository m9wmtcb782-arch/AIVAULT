/**
 * AIVAULT AI Lawyer — runtime device & feature detection (Bot 04, Phase 1).
 * Pure detection only: never requests permissions, never touches existing pages.
 * Detection is heuristic; real-device behaviour must be confirmed by the test plan.
 */

export const COMPAT_VERSION = "bot04-phase1";

function safe(fn, fallback) {
  try { return fn(); } catch (_) { return fallback; }
}

/** @param {object} [env] injectable for tests: { navigator, window, document } */
export function getEnv(env) {
  const g = typeof globalThis !== "undefined" ? globalThis : {};
  return {
    navigator: (env && env.navigator) || g.navigator || {},
    window: (env && env.window) || g.window || g,
    document: (env && env.document) || g.document || null,
  };
}

export function detectPlatform(env) {
  const { navigator: nav } = getEnv(env);
  const ua = String(nav.userAgent || "");
  const platform = String(nav.platform || "");
  const maxTouch = Number(nav.maxTouchPoints || 0);
  const isIPhone = /iPhone|iPod/.test(ua);
  // iPadOS 13+ reports itself as "Macintosh"; touch points disambiguate.
  const isIPad = /iPad/.test(ua) || (/Macintosh|MacIntel/.test(ua + platform) && maxTouch > 1 && !/iPhone/.test(ua));
  const isIOS = isIPhone || isIPad || /iPad|iPhone|iPod/.test(ua);
  const isAndroid = /Android/.test(ua);
  const isFirefox = /Firefox\/|FxiOS/.test(ua);
  const isEdge = /Edg\//.test(ua);
  const isCriOS = /CriOS/.test(ua);
  const isChrome = /Chrome\/|CriOS/.test(ua) && !isEdge;
  const isSafari = /Safari\//.test(ua) && !/Chrome\/|CriOS|Chromium|Edg\/|FxiOS|OPiOS/.test(ua);
  // On iOS/iPadOS every browser uses WebKit, so Chrome/Firefox on iOS behave like Safari.
  const isWebKitIOS = isIOS;
  let deviceClass = "desktop";
  if (isIPad) deviceClass = "ipad";
  else if (isIPhone) deviceClass = "iphone";
  else if (isAndroid) deviceClass = /Mobile/.test(ua) ? "android-phone" : "android-tablet";
  else if (maxTouch > 1 && /Mobile/.test(ua)) deviceClass = "mobile-other";
  const osVersion = (() => {
    const m = ua.match(/OS (\d+)[_.](\d+)/);
    if (isIOS && m) return Number(m[1] + "." + m[2]);
    const a = ua.match(/Android (\d+(?:\.\d+)?)/);
    if (isAndroid && a) return Number(a[1]);
    return null;
  })();
  return { ua, isIOS, isIPhone, isIPad, isAndroid, isSafari, isChrome, isEdge, isFirefox, isCriOS, isWebKitIOS, deviceClass, osVersion };
}

export function detectWebGL(env) {
  const { document: doc } = getEnv(env);
  if (!doc || typeof doc.createElement !== "function") return { webgl: false, webgl2: false };
  return safe(() => {
    const c = doc.createElement("canvas");
    const gl2 = c.getContext && c.getContext("webgl2");
    const gl1 = gl2 || (c.getContext && (c.getContext("webgl") || c.getContext("experimental-webgl")));
    return { webgl: !!gl1, webgl2: !!gl2 };
  }, { webgl: false, webgl2: false });
}

export function detectFeatures(env) {
  const { navigator: nav, window: win } = getEnv(env);
  const md = nav.mediaDevices || null;
  const SR = win.SpeechRecognition || win.webkitSpeechRecognition || null;
  const AC = win.AudioContext || win.webkitAudioContext || null;
  const webgl = detectWebGL(env);
  return {
    secureContext: typeof win.isSecureContext === "boolean" ? win.isSecureContext : null,
    mediaDevices: !!md,
    getUserMedia: !!(md && typeof md.getUserMedia === "function"),
    mediaRecorder: typeof win.MediaRecorder === "function",
    speechRecognition: !!SR,
    speechRecognitionCtor: SR ? (win.SpeechRecognition ? "SpeechRecognition" : "webkitSpeechRecognition") : null,
    speechSynthesis: !!win.speechSynthesis && typeof win.SpeechSynthesisUtterance === "function",
    audioContext: !!AC,
    audioWorklet: !!(AC && win.AudioWorkletNode),
    webAssembly: typeof win.WebAssembly === "object",
    webgl: webgl.webgl,
    webgl2: webgl.webgl2,
    offscreenCanvas: typeof win.OffscreenCanvas === "function",
    createImageBitmap: typeof win.createImageBitmap === "function",
    abortController: typeof win.AbortController === "function" || typeof AbortController === "function",
    webSocket: typeof win.WebSocket === "function",
    esModules: true,
    deviceMemoryGB: typeof nav.deviceMemory === "number" ? nav.deviceMemory : null,
    hardwareConcurrency: typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null,
  };
}

/** Which MediaRecorder mime types are supported (iOS Safari historically only audio/mp4). */
export function supportedRecorderMimeTypes(env) {
  const { window: win } = getEnv(env);
  const MR = win.MediaRecorder;
  if (!MR || typeof MR.isTypeSupported !== "function") return [];
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac", "audio/ogg;codecs=opus", "audio/wav"]
    .filter((t) => safe(() => MR.isTypeSupported(t), false));
}

/**
 * Full capability report + recommended strategy per subsystem.
 * Strategies are recommendations; nothing here claims a device was tested.
 */
export function getCapabilityReport(env) {
  const platform = detectPlatform(env);
  const features = detectFeatures(env);
  const recorderMimeTypes = supportedRecorderMimeTypes(env);

  const avatarRenderer = features.webgl2 ? "webgl2" : features.webgl ? "webgl" : "canvas2d";
  let sttStrategy = "none";
  if (features.speechRecognition && !platform.isIOS) sttStrategy = "speech-recognition";
  else if (features.speechRecognition && platform.isIOS) sttStrategy = "speech-recognition-ios-limited";
  if (sttStrategy === "none" && features.getUserMedia && features.mediaRecorder) sttStrategy = "mediarecorder-server";
  const sttFallback = features.getUserMedia && features.mediaRecorder ? "mediarecorder-server" : "text-input";

  const notes = [];
  if (platform.isIOS) {
    notes.push("iOS/iPadOS：Web Audio 與語音播放需在使用者點擊手勢中解鎖（AudioContext.resume + 靜音播放）。");
    notes.push("iOS：webkitSpeechRecognition 可用性與穩定性因版本而異，且可能與音訊播放互相搶佔；需準備 MediaRecorder 分段上傳備援。");
    notes.push("iOS Safari：speechSynthesis 語音清單可能延遲載入（voiceschanged），且切到背景會中斷朗讀。");
    notes.push("iOS：相機 getUserMedia 需 HTTPS 且由使用者手勢觸發；不支援時改用 <input type=file capture>。");
  }
  if (features.secureContext === false) notes.push("非安全內容（非 HTTPS）：麥克風與相機 API 會被瀏覽器封鎖。");
  if (!features.webgl) notes.push("無 WebGL：數位人改用 2D Canvas 備援渲染。");
  if (!features.speechSynthesis) notes.push("無 speechSynthesis：AI 回覆僅以文字與伺服器音訊播放。");
  if (features.deviceMemoryGB !== null && features.deviceMemoryGB <= 2) notes.push("低記憶體裝置：OCR 建議逐頁處理並降低 PDF 轉圖解析度。");

  return {
    version: COMPAT_VERSION,
    platform,
    features,
    recorderMimeTypes,
    strategy: {
      avatarRenderer,
      avatarFallback: "canvas2d",
      stt: sttStrategy,
      sttFallback: sttStrategy === sttFallback ? "text-input" : sttFallback,
      tts: features.speechSynthesis ? "speech-synthesis" : "server-audio-or-text",
      ocr: features.webAssembly ? "tesseract-wasm" : "server-or-manual",
      camera: features.getUserMedia ? "getUserMedia" : "file-input-capture",
    },
    notes,
    verification: "REQUIRES TEST — 偵測結果為執行期推測，實機行為須依 PHASE1-ARCHITECTURE.md 測試計畫驗證。",
  };
}

export default { COMPAT_VERSION, detectPlatform, detectFeatures, detectWebGL, supportedRecorderMimeTypes, getCapabilityReport };
