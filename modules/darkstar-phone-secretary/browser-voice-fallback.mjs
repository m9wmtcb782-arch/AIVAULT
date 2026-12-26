// AIVAULT 電話秘書 — 第二層：手機／瀏覽器內建免費中文語音（$0）
// 使用瀏覽器內建 speechSynthesis（朗讀）與 SpeechRecognition / webkitSpeechRecognition（辨識）。
// 不呼叫任何付費語音服務；所有物件皆可注入，方便離線測試。

export const PAID_FALLBACK = false;

export function detectBrowserVoiceSupport(win = globalThis) {
  const w = win || {};
  const Recognition = w.SpeechRecognition || w.webkitSpeechRecognition || null;
  const synth = w.speechSynthesis || null;
  const Utterance = w.SpeechSynthesisUtterance || null;
  const tts = Boolean(synth && typeof synth.speak === "function" && typeof Utterance === "function");
  const stt = typeof Recognition === "function";
  return {
    tts,
    stt,
    recognitionCtor: Recognition,
    recognitionKind: w.SpeechRecognition ? "SpeechRecognition" : w.webkitSpeechRecognition ? "webkitSpeechRecognition" : null,
    // 第二層至少要能朗讀暗星的回應；辨識不可用時仍可用文字輸入框。
    available: tts,
    paid_fallback: false,
  };
}

export function selectZhTwVoice(voices) {
  const list = Array.isArray(voices) ? voices.filter((v) => v && typeof v.lang === "string") : [];
  const norm = (s) => s.toLowerCase().replace(/_/g, "-");
  const tw = list.find((v) => norm(v.lang) === "zh-tw") || list.find((v) => /meijia|taiwan/i.test(String(v.name || "")) && norm(v.lang).startsWith("zh"));
  if (tw) return tw;
  const hant = list.find((v) => norm(v.lang).startsWith("zh-hant"));
  if (hant) return hant;
  const zh = list.find((v) => norm(v.lang) === "zh" || norm(v.lang).startsWith("zh-"));
  return zh || null;
}

export function isLineInAppBrowser(userAgent) {
  return /Line\//i.test(String(userAgent || ""));
}

export function createBrowserVoiceFallback(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const win = opts.win || globalThis;
  const lang = typeof opts.lang === "string" && opts.lang ? opts.lang : "zh-TW";
  const support = detectBrowserVoiceSupport(win);
  let muted = false;
  let lastSpoken = "";
  let speaking = false;
  let recognition = null;
  let listening = false;
  let disposed = false;

  const call = (fn, arg) => {
    if (typeof fn === "function") {
      try {
        fn(arg);
      } catch {
        // 回呼錯誤不影響語音
      }
    }
  };

  function voices() {
    try {
      return support.tts && typeof win.speechSynthesis.getVoices === "function" ? win.speechSynthesis.getVoices() || [] : [];
    } catch {
      return [];
    }
  }

  function unlockTts() {
    if (!support.tts) return false;
    try {
      const u = new win.SpeechSynthesisUtterance("");
      u.volume = 0;
      u.lang = lang;
      win.speechSynthesis.speak(u);
      return true;
    } catch {
      return false;
    }
  }

  function speakNow(text) {
    if (!support.tts || muted || disposed) return false;
    try {
      const u = new win.SpeechSynthesisUtterance(text);
      u.lang = lang;
      const v = selectZhTwVoice(voices());
      if (v) u.voice = v;
      u.onstart = () => {
        speaking = true;
        call(opts.onSpeakingChange, true);
      };
      u.onend = () => {
        speaking = false;
        call(opts.onSpeakingChange, false);
      };
      u.onerror = () => {
        speaking = false;
        call(opts.onSpeakingChange, false);
      };
      win.speechSynthesis.speak(u);
      return true;
    } catch (error) {
      call(opts.onError, { code: "TTS_ERROR", message: String((error && error.message) || error) });
      return false;
    }
  }

  function speak(text) {
    const t = typeof text === "string" ? text.trim() : "";
    if (!t) return false;
    lastSpoken = t;
    return speakNow(t);
  }

  function replayLast() {
    if (!lastSpoken) return false;
    stopSpeaking();
    return speakNow(lastSpoken);
  }

  function stopSpeaking() {
    if (!support.tts) return;
    try {
      win.speechSynthesis.cancel();
    } catch {
      // 忽略
    }
    speaking = false;
  }

  function setMuted(value) {
    muted = Boolean(value);
    if (muted) stopSpeaking();
    return muted;
  }

  function startListening() {
    if (!support.stt || disposed) {
      call(opts.onError, { code: "STT_UNAVAILABLE", message: "此瀏覽器不支援語音辨識，請改用文字輸入。" });
      return { ok: false, code: "STT_UNAVAILABLE", paid_fallback: false };
    }
    if (listening) return { ok: true, alreadyListening: true, paid_fallback: false };
    try {
      recognition = new support.recognitionCtor();
    } catch {
      return { ok: false, code: "STT_UNAVAILABLE", paid_fallback: false };
    }
    recognition.lang = lang;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const results = event && event.results ? event.results : [];
      let interim = "";
      let finalText = "";
      for (let i = event && typeof event.resultIndex === "number" ? event.resultIndex : 0; i < results.length; i++) {
        const r = results[i];
        const text = r && r[0] && typeof r[0].transcript === "string" ? r[0].transcript : "";
        if (r && r.isFinal) finalText += text;
        else interim += text;
      }
      if (interim) call(opts.onTranscript, { text: interim, isFinal: false, paid_fallback: false });
      if (finalText.trim()) call(opts.onTranscript, { text: finalText.trim(), isFinal: true, paid_fallback: false });
    };
    recognition.onerror = (event) => {
      listening = false;
      call(opts.onListeningChange, false);
      call(opts.onError, { code: "STT_ERROR", message: String((event && event.error) || "speech recognition error") });
    };
    recognition.onend = () => {
      listening = false;
      call(opts.onListeningChange, false);
    };
    try {
      stopSpeaking();
      recognition.start();
      listening = true;
      call(opts.onListeningChange, true);
      return { ok: true, paid_fallback: false };
    } catch {
      listening = false;
      return { ok: false, code: "STT_START_FAILED", paid_fallback: false };
    }
  }

  function stopListening() {
    if (recognition && listening) {
      try {
        recognition.stop();
      } catch {
        // 忽略
      }
    }
    listening = false;
    call(opts.onListeningChange, false);
  }

  function dispose() {
    disposed = true;
    stopListening();
    stopSpeaking();
    recognition = null;
  }

  return {
    support,
    unlockTts,
    speak,
    replayLast,
    stopSpeaking,
    setMuted,
    isMuted: () => muted,
    isSpeaking: () => speaking,
    getLastSpoken: () => lastSpoken,
    startListening,
    stopListening,
    isListening: () => listening,
    dispose,
  };
}
