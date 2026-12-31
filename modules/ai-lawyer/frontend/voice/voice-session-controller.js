import { classifyLegalQuestion } from "../routing/legal-domain-router.mjs";

/**
 * AIVAULT AI Lawyer — real-time voice session controller (Bot 04, Phase 1).
 *
 * Free browser tech only:
 *   STT : SpeechRecognition / webkitSpeechRecognition (interim results -> live transcript)
 *         fallback: MediaRecorder audio chunks -> /api/legal/voice-session (server STT, backend TBD)
 *         final fallback: text input
 *   TTS : response audio (base64 / URL) via Web Audio decode + AnalyserNode (drives lip-sync)
 *         fallback: speechSynthesis with boundary events (drives text viseme timeline)
 *   Barge-in (插話中斷): AnalyserNode VAD on mic + SpeechRecognition speechstart/interim
 *         -> immediate stop of playback, speechSynthesis.cancel(), AbortController abort of
 *            pending /api/legal/* reply, notify backend with action "interrupt".
 *
 * State machine: idle -> listening -> user_speaking -> thinking -> ai_speaking -> listening ...
 *                any speaking/thinking state -- barge-in --> listening
 *
 * Must only be started after the confidentiality gate is acknowledged.
 */

export const VOICE_STATES = Object.freeze({
  IDLE: "idle",
  LISTENING: "listening",
  USER_SPEAKING: "user_speaking",
  THINKING: "thinking",
  AI_SPEAKING: "ai_speaking",
  ERROR: "error",
});

const TRANSITIONS = {
  idle: ["listening", "error"],
  listening: ["user_speaking", "thinking", "idle", "error"],
  user_speaking: ["listening", "thinking", "idle", "error"],
  thinking: ["ai_speaking", "listening", "idle", "error"],
  ai_speaking: ["listening", "thinking", "idle", "error"],
  error: ["idle", "listening"],
};

export function canTransition(from, to) {
  return !!(TRANSITIONS[from] && TRANSITIONS[from].includes(to));
}

/** Simple energy-based voice activity detector with adaptive noise floor. */
export class VoiceActivityDetector {
  constructor({ threshold = 0.035, minSpeechMs = 220, hangoverMs = 600, adaptive = true } = {}) {
    this.threshold = threshold;
    this.minSpeechMs = minSpeechMs;
    this.hangoverMs = hangoverMs;
    this.adaptive = adaptive;
    this.noiseFloor = 0.005;
    this.speechSince = null;
    this.lastVoiceAt = 0;
    this.active = false;
  }
  static rms(byteTimeDomain) {
    let sum = 0;
    for (let i = 0; i < byteTimeDomain.length; i++) { const v = (byteTimeDomain[i] - 128) / 128; sum += v * v; }
    return Math.sqrt(sum / Math.max(1, byteTimeDomain.length));
  }
  /** @returns {{level:number, active:boolean, started:boolean, ended:boolean}} */
  update(level, now) {
    let started = false, ended = false;
    const thr = this.adaptive ? Math.max(this.threshold, this.noiseFloor * 3.2) : this.threshold;
    const voiced = level > thr;
    if (!voiced && this.adaptive && !this.active) this.noiseFloor = this.noiseFloor * 0.95 + level * 0.05;
    if (voiced) {
      if (this.speechSince === null) this.speechSince = now;
      this.lastVoiceAt = now;
      if (!this.active && now - this.speechSince >= this.minSpeechMs) { this.active = true; started = true; }
    } else {
      if (!this.active) this.speechSince = null;
      if (this.active && now - this.lastVoiceAt > this.hangoverMs) { this.active = false; this.speechSince = null; ended = true; }
    }
    return { level, active: this.active, started, ended, threshold: thr };
  }
  reset() { this.speechSince = null; this.active = false; }
}

/** Resolve with fallback if a promise does not settle within ms (prevents UI getting stuck). */
function settleWithin(promise, ms, fallback) {
  return Promise.race([Promise.resolve(promise), new Promise((res) => setTimeout(() => res(fallback), ms))]);
}

/** iOS Safari requires audio to be unlocked inside a user gesture. */
export async function unlockAudio(audioCtx, timeoutMs = 1500) {
  const result = { audioContext: false, mediaElement: false, speechSynthesis: false };
  try {
    if (audioCtx && audioCtx.state === "suspended") await settleWithin(audioCtx.resume(), timeoutMs, undefined);
    if (audioCtx) {
      const buf = audioCtx.createBuffer(1, 1, 22050);
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(audioCtx.destination);
      src.start(0);
      result.audioContext = audioCtx.state === "running";
    }
  } catch (_) { /* noop */ }
  try {
    if (typeof Audio === "function") {
      const a = new Audio();
      a.muted = true;
      a.setAttribute("playsinline", "");
      const p = a.play();
      // Some engines (observed in headless Chromium) leave play() pending forever; never block the session on it.
      if (p && p.then) await settleWithin(p.then(() => { result.mediaElement = true; }).catch(() => {}), timeoutMs, undefined);
    }
  } catch (_) { /* noop */ }
  try {
    if (typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance === "function") {
      const u = new SpeechSynthesisUtterance("");
      u.volume = 0;
      speechSynthesis.speak(u);
      result.speechSynthesis = true;
    }
  } catch (_) { /* noop */ }
  return result;
}

function pickRecorderMime() {
  if (typeof MediaRecorder !== "function" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac"]) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch (_) { /* noop */ }
  }
  return "";
}

async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) bin += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
  return btoa(bin);
}

function base64ToArrayBuffer(b64) {
  const clean = String(b64).replace(/^data:[^;]+;base64,/, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export class VoiceSessionController {
  /**
   * @param {object} opts
   * @param {object} opts.api LegalApiClient
   * @param {object} [opts.avatar] DigitalHumanEngine
   * @param {function} [opts.isConsentGranted] () => boolean
   * @param {string} [opts.locale]
   */
  constructor(opts = {}) {
    this.api = opts.api;
    this.avatar = opts.avatar || null;
    this.isConsentGranted = typeof opts.isConsentGranted === "function" ? opts.isConsentGranted : () => true;
    this.locale = opts.locale || "zh-TW";
    this.lawyer = opts.lawyer || null;
    this.state = VOICE_STATES.IDLE;
    this.sessionId = null;
    this.caseId = opts.caseId || null;
    this.caseContext = { facts: [], issues: [], evidenceRefs: [] };
    this.transcript = []; // {role:'user'|'assistant'|'system', text, final, ts, interrupted?}
    this.interim = "";
    this.inputMode = null; // speech-recognition | mediarecorder-server | text
    this.listeners = new Set();
    this.audioCtx = null;
    this.micStream = null;
    this.micAnalyser = null;
    this.outAnalyser = null;
    this.recognition = null;
    this.recorder = null;
    this.currentSource = null;
    this.currentAudioEl = null;
    this.replyAbort = null;
    this.vad = new VoiceActivityDetector(opts.vad || { threshold: 0.04, minSpeechMs: 260 });
    this._vadTimer = 0;
    this._wantListening = false;
    this._silenceTimer = 0;
    this.endOfTurnMs = opts.endOfTurnMs ?? 1100;
    this._uttId = 0;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(type, detail = {}) { for (const fn of this.listeners) { try { fn({ type, state: this.state, ...detail }); } catch (_) { /* noop */ } } }

  _setState(next) {
    if (next === this.state) return true;
    if (!canTransition(this.state, next)) { this._emit("invalid-transition", { from: this.state, to: next }); return false; }
    const prev = this.state;
    this.state = next;
    if (this.avatar) {
      if (next === "listening" || next === "user_speaking") this.avatar.setMode("listening");
      else if (next === "thinking") this.avatar.setMode("thinking");
      else if (next === "idle") this.avatar.setMode("idle");
    }
    this._emit("state", { from: prev, to: next });
    return true;
  }

  setLawyer(lawyer) { this.lawyer = lawyer; }
  setCaseId(id) { this.caseId = id || null; this._emit("case", { caseId: this.caseId }); }

  _ensureAudioContext() {
    if (!this.audioCtx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (AC) this.audioCtx = new AC();
    }
    return this.audioCtx;
  }

  /** Call from a click handler. Unlocks audio, opens mic, starts STT. */
  async start() {
    if (!this.isConsentGranted()) {
      this._emit("consent-required", {});
      throw new Error("尚未同意機密告知，無法啟用麥克風");
    }
    const ctx = this._ensureAudioContext();
    const unlock = await unlockAudio(ctx);
    this._emit("audio-unlocked", unlock);

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
        if (ctx) {
          const src = ctx.createMediaStreamSource(this.micStream);
          this.micAnalyser = ctx.createAnalyser();
          this.micAnalyser.fftSize = 1024;
          src.connect(this.micAnalyser);
          this._startVadLoop();
        }
      } catch (err) {
        this._emit("mic-error", { message: "無法取得麥克風：" + ((err && err.name) || err) });
      }
    }

    this._wantListening = true;
    const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
    if (SR) {
      this.inputMode = "speech-recognition";
      this._startRecognition(SR);
    } else if (this.micStream && typeof MediaRecorder === "function") {
      this.inputMode = "mediarecorder-server";
      this._emit("notice", { message: "此瀏覽器不支援內建語音辨識，改以錄音分段送交伺服器辨識（需後端支援）。" });
    } else {
      this.inputMode = "text";
      this._emit("notice", { message: "此瀏覽器無法使用語音輸入，請改用文字輸入。" });
    }
    this._setState(VOICE_STATES.LISTENING);
    this._emit("input-mode", { mode: this.inputMode });

    // Open backend voice session (non-blocking; backend may not exist yet).
    if (this.api) {
      this.api.voiceSession({ action: "start", caseId: this.caseId, lawyerId: this.lawyer && this.lawyer.id, locale: this.locale, context: this.caseContext })
        .then((res) => { if (res && (res.session_id || res.sessionId)) this.sessionId = res.session_id || res.sessionId; if (res && (res.case_id || res.caseId)) this.setCaseId(res.case_id || res.caseId); this._emit("session", { sessionId: this.sessionId }); })
        .catch((err) => this._emit("backend-unavailable", { endpoint: "/api/legal/voice-session", error: err.toJSON ? err.toJSON() : String(err) }));
    }
    return { inputMode: this.inputMode };
  }

  _startRecognition(SR) {
    const rec = new SR();
    rec.lang = this.locale;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onspeechstart = () => { if (this.state === VOICE_STATES.AI_SPEAKING || this.state === VOICE_STATES.THINKING) this.bargeIn("speech-recognition"); };
    rec.onresult = (e) => {
      let interim = "", finalText = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      if ((interim || finalText) && (this.state === VOICE_STATES.AI_SPEAKING || this.state === VOICE_STATES.THINKING)) this.bargeIn("speech-recognition-result");
      if (interim) {
        this.interim = interim.trim();
        if (this.state === VOICE_STATES.LISTENING) this._setState(VOICE_STATES.USER_SPEAKING);
        this._emit("transcript", { role: "user", text: this.interim, final: false });
      }
      if (finalText.trim()) {
        this.interim = "";
        clearTimeout(this._silenceTimer);
        this._pendingFinal = ((this._pendingFinal || "") + " " + finalText.trim()).trim();
        this._emit("transcript", { role: "user", text: this._pendingFinal, final: false });
        this._silenceTimer = setTimeout(() => this._commitUserTurn(), this.endOfTurnMs);
      }
    };
    rec.onerror = (e) => {
      const code = e && e.error;
      this._emit("recognition-error", { code });
      if (code === "not-allowed" || code === "service-not-allowed") {
        this._wantListening = false;
        if (this.micStream && typeof MediaRecorder === "function") { this.inputMode = "mediarecorder-server"; this._emit("input-mode", { mode: this.inputMode }); }
      }
    };
    rec.onend = () => {
      // Browsers stop recognition periodically; restart while the session wants listening.
      if (this._wantListening && this.inputMode === "speech-recognition") {
        setTimeout(() => { try { rec.start(); } catch (_) { /* already started */ } }, 250);
      }
    };
    this.recognition = rec;
    try { rec.start(); } catch (err) { this._emit("recognition-error", { code: String(err && err.message || err) }); }
  }

  _startVadLoop() {
    const buf = new Uint8Array(this.micAnalyser.fftSize);
    const tick = () => {
      if (!this.micAnalyser) return;
      this.micAnalyser.getByteTimeDomainData(buf);
      const level = VoiceActivityDetector.rms(buf);
      const r = this.vad.update(level, performance.now());
      this._emit("mic-level", { level, active: r.active });
      if (r.started) {
        if (this.state === VOICE_STATES.AI_SPEAKING || this.state === VOICE_STATES.THINKING) this.bargeIn("vad");
        else if (this.state === VOICE_STATES.LISTENING) {
          this._setState(VOICE_STATES.USER_SPEAKING);
          if (this.inputMode === "mediarecorder-server") this._startChunkRecording();
        }
      }
      if (r.ended && this.state === VOICE_STATES.USER_SPEAKING && this.inputMode === "mediarecorder-server") this._stopChunkRecording();
      if (r.ended && this.state === VOICE_STATES.USER_SPEAKING && this.inputMode !== "mediarecorder-server" && !this._pendingFinal && !this.interim) this._setState(VOICE_STATES.LISTENING);
      this._vadTimer = setTimeout(tick, 50);
    };
    tick();
  }

  _startChunkRecording() {
    if (this.recorder || !this.micStream) return;
    const mimeType = pickRecorderMime();
    try {
      this.recorder = new MediaRecorder(this.micStream, mimeType ? { mimeType } : undefined);
    } catch (err) { this._emit("recognition-error", { code: "MEDIARECORDER_FAILED" }); return; }
    const chunks = [];
    this.recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    this.recorder.onstop = async () => {
      const type = this.recorder && this.recorder.mimeType || mimeType || "audio/webm";
      this.recorder = null;
      if (!chunks.length) return;
      const blob = new Blob(chunks, { type });
      await this._sendAudioChunk(blob, type);
    };
    this.recorder.start(1000);
  }

  _stopChunkRecording() {
    if (this.recorder && this.recorder.state !== "inactive") { try { this.recorder.stop(); } catch (_) { /* noop */ } }
  }

  async _sendAudioChunk(blob, mimeType) {
    if (!this.api) return;
    this._setState(VOICE_STATES.THINKING);
    const signal = this._newReplySignal();
    try {
      const audio = { mime_type: mimeType, base64: await blobToBase64(blob) };
      const res = await this.api.voiceSession({ action: "audio_chunk", sessionId: this.sessionId, caseId: this.caseId, lawyerId: this.lawyer && this.lawyer.id, locale: this.locale, audio, context: this.caseContext }, { signal });
      if (res && (res.user_transcript || res.transcript_in)) this._pushTranscript("user", res.user_transcript || res.transcript_in, true);
      await this._handleReply(res);
    } catch (err) { this._handleReplyError(err); }
  }

  _newReplySignal() {
    if (this.replyAbort) { try { this.replyAbort.abort(); } catch (_) { /* noop */ } }
    this.replyAbort = new AbortController();
    return this.replyAbort.signal;
  }

  _commitUserTurn() {
    const text = (this._pendingFinal || "").trim();
    this._pendingFinal = "";
    if (text) this.sendUserText(text, { channel: "voice" });
  }

  _pushTranscript(role, text, final = true, extra = {}) {
    const entry = { role, text: String(text || ""), final, ts: Date.now(), ...extra };
    this.transcript.push(entry);
    this._emit("transcript", entry);
    return entry;
  }

  /** Send a user turn (from speech or typed text) to intake + voice-session. */
  async sendUserText(text, { channel = "text" } = {}) {
    text = String(text || "").trim();
    if (!text) return null;
    if (!this.isConsentGranted()) { this._emit("consent-required", {}); return null; }
    clearTimeout(this._silenceTimer);
    this._pushTranscript("user", text, true, { channel });
    // This deterministic classifier is confined to the legal workspace. It only
    // attaches routing hints; it does not call a model or fetch legal sources.
    const legalRouting = classifyLegalQuestion(text, { jurisdiction: this.jurisdiction || "TW" });
    this._emit("legal-routing", legalRouting);
    this._setState(VOICE_STATES.THINKING);
    const signal = this._newReplySignal();
    try {
      let res = null;
      if (this.api) {
        // Keep case context bound: intake first when there is no case yet.
        if (!this.caseId) {
          try {
            const intake = await this.api.intake({ message: text, channel, lawyerId: this.lawyer && this.lawyer.id, locale: this.locale, legal_routing: legalRouting, context: this.caseContext }, { signal });
            if (intake && (intake.case_id || intake.caseId)) this.setCaseId(intake.case_id || intake.caseId);
            if (intake && (intake.reply || intake.answer)) res = intake;
          } catch (err) {
            if (err && err.aborted) throw err;
            this._emit("backend-unavailable", { endpoint: "/api/legal/intake", error: err.toJSON ? err.toJSON() : String(err) });
          }
        }
        if (!res) {
          res = await this.api.voiceSession({ action: "user_text", sessionId: this.sessionId, caseId: this.caseId, lawyerId: this.lawyer && this.lawyer.id, locale: this.locale, transcript: text, legal_routing: legalRouting, context: this.caseContext }, { signal });
        }
      }
      return await this._handleReply(res);
    } catch (err) {
      this._handleReplyError(err);
      return null;
    }
  }

  _handleReplyError(err) {
    if (err && err.aborted) { this._emit("reply-aborted", {}); return; }
    const info = err && err.toJSON ? err.toJSON() : { message: String(err) };
    this._emit("backend-unavailable", { endpoint: info.endpoint || "/api/legal/voice-session", error: info });
    this._pushTranscript("system", "法律後端 /api/legal/* 目前無法回應（可能尚未部署）。您的發言已保留在對話紀錄中，稍後可重試。", true, { error: info });
    if (this.state === VOICE_STATES.THINKING) this._setState(this._wantListening ? VOICE_STATES.LISTENING : VOICE_STATES.IDLE);
  }

  async _handleReply(res) {
    if (!res) { if (this.state === VOICE_STATES.THINKING) this._setState(this._wantListening ? VOICE_STATES.LISTENING : VOICE_STATES.IDLE); return null; }
    if (res.case_id || res.caseId) this.setCaseId(res.case_id || res.caseId);
    if (res.context && typeof res.context === "object") this.caseContext = { ...this.caseContext, ...res.context };
    const text = res.reply || res.answer || res.text || (res.output_transcription && res.output_transcription.text) || "";
    if (text) this._pushTranscript("assistant", text, true, { citations: res.citations || null, requiresHumanReview: true });
    const audioB64 = res.audio_base64 || (res.audio && (res.audio.base64 || res.audio.data)) || null;
    const audioUrl = res.audio_url || (res.audio && res.audio.url) || null;
    if (audioB64 || audioUrl) await this.playAudioReply({ base64: audioB64, url: audioUrl, text });
    else if (text) await this.speakText(text);
    else if (this.state === VOICE_STATES.THINKING) this._setState(this._wantListening ? VOICE_STATES.LISTENING : VOICE_STATES.IDLE);
    return res;
  }

  _pickVoice() {
    if (typeof speechSynthesis === "undefined") return null;
    const voices = speechSynthesis.getVoices() || [];
    const hints = (this.lawyer && this.lawyer.voice && this.lawyer.voice.preferredVoiceHints) || [];
    const lang = (this.lawyer && this.lawyer.voice && this.lawyer.voice.lang) || this.locale;
    const sameLang = voices.filter((v) => (v.lang || "").toLowerCase().replace("_", "-").startsWith(lang.toLowerCase().slice(0, 2)));
    for (const h of hints) { const v = sameLang.find((x) => (x.name || "").includes(h)); if (v) return v; }
    return sameLang.find((v) => /zh[-_]TW/i.test(v.lang)) || sameLang[0] || null;
  }

  /** Speak text with browser TTS; drives avatar via boundary events / text timeline. */
  speakText(text) {
    return new Promise((resolve) => {
      const id = ++this._uttId;
      this._setState(VOICE_STATES.AI_SPEAKING);
      if (typeof speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance !== "function") {
        if (this.avatar) this.avatar.speakText(text);
        const ms = Math.min(20000, Math.max(1500, String(text).length * 180));
        this._speakTimer = setTimeout(() => { if (id === this._uttId) this._finishSpeaking(); resolve(); }, ms);
        return;
      }
      const u = new SpeechSynthesisUtterance(String(text));
      u.lang = (this.lawyer && this.lawyer.voice && this.lawyer.voice.lang) || this.locale;
      u.pitch = (this.lawyer && this.lawyer.voice && this.lawyer.voice.pitch) || 1;
      u.rate = (this.lawyer && this.lawyer.voice && this.lawyer.voice.rate) || 1;
      const v = this._pickVoice();
      if (v) u.voice = v;
      if (this.avatar) this.avatar.speakText(text);
      u.onboundary = (e) => { if (this.avatar && typeof e.charIndex === "number") this.avatar.onSpeechBoundary(e.charIndex, text); };
      const done = () => { if (id === this._uttId) this._finishSpeaking(); resolve(); };
      u.onend = done;
      u.onerror = done;
      this._currentUtterance = u;
      try { speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (_) { done(); }
    });
  }

  /** Play server-provided audio; AnalyserNode output drives avatar lip-sync. */
  async playAudioReply({ base64 = null, url = null, text = "" } = {}) {
    const ctx = this._ensureAudioContext();
    this._setState(VOICE_STATES.AI_SPEAKING);
    try {
      let arrayBuf = null;
      if (base64) arrayBuf = base64ToArrayBuffer(base64);
      else if (url) { const r = await fetch(url); arrayBuf = await r.arrayBuffer(); }
      if (ctx && arrayBuf) {
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        src.connect(an);
        an.connect(ctx.destination);
        this.outAnalyser = an;
        this.currentSource = src;
        if (this.avatar) { this.avatar.attachAnalyser(an); this.avatar.startAudioSpeaking(); }
        await new Promise((resolve) => {
          src.onended = resolve;
          src.start(0);
        });
        this.currentSource = null;
        this._finishSpeaking();
        return;
      }
    } catch (err) {
      this._emit("playback-error", { message: String(err && err.message || err) });
    }
    if (text) return this.speakText(text);
    this._finishSpeaking();
  }

  _finishSpeaking() {
    if (this.avatar) { this.avatar.attachAnalyser(null); this.avatar.stopSpeaking(); }
    this._currentUtterance = null;
    if (this.state === VOICE_STATES.AI_SPEAKING) this._setState(this._wantListening ? VOICE_STATES.LISTENING : VOICE_STATES.IDLE);
  }

  /** 插話中斷：immediately stop AI output and return to listening. */
  bargeIn(reason = "manual") {
    const wasBusy = this.state === VOICE_STATES.AI_SPEAKING || this.state === VOICE_STATES.THINKING;
    this._uttId++;
    clearTimeout(this._speakTimer);
    if (this.replyAbort) { try { this.replyAbort.abort("barge-in"); } catch (_) { /* noop */ } this.replyAbort = null; }
    if (this.api && typeof this.api.abortAll === "function" && wasBusy) this.api.abortAll("barge-in");
    if (this.currentSource) { try { this.currentSource.stop(0); } catch (_) { /* noop */ } this.currentSource = null; }
    if (this.currentAudioEl) { try { this.currentAudioEl.pause(); } catch (_) { /* noop */ } this.currentAudioEl = null; }
    if (typeof speechSynthesis !== "undefined") { try { speechSynthesis.cancel(); } catch (_) { /* noop */ } }
    if (this.avatar) { this.avatar.attachAnalyser(null); this.avatar.stopSpeaking(); }
    if (wasBusy) {
      const last = [...this.transcript].reverse().find((t) => t.role === "assistant");
      if (last && this.state === VOICE_STATES.AI_SPEAKING) last.interrupted = true;
      this._setState(VOICE_STATES.LISTENING);
      this._emit("barge-in", { reason });
      if (this.api && this.sessionId) {
        this.api.voiceSession({ action: "interrupt", sessionId: this.sessionId, caseId: this.caseId }).catch(() => { /* backend optional */ });
      }
    }
    return wasBusy;
  }

  stop() {
    this._wantListening = false;
    this.bargeIn("stop");
    clearTimeout(this._vadTimer);
    clearTimeout(this._silenceTimer);
    if (this.recognition) { try { this.recognition.onend = null; this.recognition.stop(); } catch (_) { /* noop */ } this.recognition = null; }
    this._stopChunkRecording();
    if (this.micStream) { this.micStream.getTracks().forEach((t) => t.stop()); this.micStream = null; }
    this.micAnalyser = null;
    if (this.api && this.sessionId) this.api.voiceSession({ action: "end", sessionId: this.sessionId, caseId: this.caseId }).catch(() => {});
    if (this.state !== VOICE_STATES.IDLE) { this.state = VOICE_STATES.IDLE; this._emit("state", { to: "idle" }); }
    if (this.avatar) this.avatar.setMode("idle");
  }
}

export default { VOICE_STATES, canTransition, VoiceActivityDetector, unlockAudio, VoiceSessionController };
