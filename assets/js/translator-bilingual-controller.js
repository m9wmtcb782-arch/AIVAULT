/* AIVAULT single-mic bilingual interpreter controller.
 * Uses one local streaming ASR session for both configured languages.
 * Audio is processed in-page; this controller does not upload or persist audio.
 */
(function (root) {
  "use strict";

  function baseLanguage(code) {
    return String(code || "").toLowerCase().split("-")[0];
  }

  function createController(options = {}) {
    const audioAdapter = options.audioAdapter || root.AIVAULTRealtimeAudio;
    const asrAdapter = options.asrAdapter || root.AIVAULTSherpaASR;
    const fromLanguage = baseLanguage(options.fromLanguage || "zh");
    const toLanguage = baseLanguage(options.toLanguage || "en");
    const translate = options.translate;
    const speak = options.speak;
    const onConversation = options.onConversation || (() => {});
    const onConversationUpdate = options.onConversationUpdate || (() => {});
    const onState = options.onState || (() => {});
    const onAmbiguous = options.onAmbiguous || (() => {});
    const onPartial = options.onPartial || (() => {});
    const stopAfterFirst = options.stopAfterFirst === true;
    if (!audioAdapter || !asrAdapter || typeof translate !== "function" || typeof speak !== "function") {
      throw new Error("雙語口譯控制器缺少必要的音訊、辨識、翻譯或語音播放介面");
    }
    if (fromLanguage === toLanguage) throw new Error("雙向口譯必須選擇兩種不同語言");

    let audioSession = null;
    let asrSession = null;
    let active = false;
    let speaking = false;
    let sequence = Number(options.startSequence) || 0;
    let queue = Promise.resolve();
    // Keep a short, bounded pre-roll while the WASM recognizer is loading.
    // This prevents the first utterance from being discarded after the mic opens.
    const maxPendingSamples = 16000 * 12;
    let pendingAudioFrames = [];
    let pendingAudioSamples = 0;
    let stopped = false;

    function clearPendingAudio() {
      pendingAudioFrames = [];
      pendingAudioSamples = 0;
    }

    function flushPendingAudio() {
      if (!asrSession || !pendingAudioFrames.length) return;
      const frames = pendingAudioFrames;
      clearPendingAudio();
      for (const frame of frames) {
        if (!active || stopped || !asrSession) break;
        asrSession.acceptAudio(frame, 16000);
      }
    }

    function routeFor(language) {
      const detected = baseLanguage(language);
      if (detected === fromLanguage) return { source: fromLanguage, target: toLanguage };
      if (detected === toLanguage) return { source: toLanguage, target: fromLanguage };
      return null;
    }

    function publishUpdate(event) {
      onConversationUpdate(Object.freeze({ ...event }));
    }

    async function handleResult(result) {
      const text = String(result?.text || "").trim();
      if (!active || !text) return;
      if (!result.isFinal) {
        onPartial(Object.freeze({ text, language: baseLanguage(result.language || "und"), confidence: result.confidence || 0 }));
        return;
      }
      const detected = baseLanguage(result.language || "und");
      const route = routeFor(detected);
      if (!route) {
        onAmbiguous({ text, detected, confidence: result.confidence || 0 });
        return;
      }

      const eventId = ++sequence;
      const event = {
        id: eventId,
        sequence: eventId,
        sourceLanguage: route.source,
        targetLanguage: route.target,
        sourceText: text,
        translatedText: "",
        status: "recognized",
        createdAt: new Date().toISOString()
      };
      onState("正在翻譯第 " + eventId + " 則對話");
      queue = queue.then(async () => {
        if (!active) return;
        event.status = "translating";
        const translated = await translate(text, route.source, route.target);
        const output = String(translated?.translation || translated || "").trim();
        if (!output) throw new Error("翻譯服務沒有回傳譯文");
        if (!active) return;

        event.translatedText = output;
        event.status = "translated";
        onConversation(Object.freeze({ ...event }));

        speaking = true;
        audioSession?.pause?.();
        event.status = "speaking";
        publishUpdate(event);
        try {
          await speak(output, route.target);
          event.status = "complete";
        } finally {
          // Clear any decoder state accumulated before/during TTS before listening resumes.
          asrSession?.reset?.();
          speaking = false;
          if (active && !stopAfterFirst) audioSession?.resume?.();
          publishUpdate(event);
        }
        if (stopAfterFirst) {
          await stop();
          onState("單句翻譯完成，譯文已播放。再次按麥克風可翻譯下一句。");
        } else {
          onState("第 " + eventId + " 則完成，繼續聆聽");
        }
      }).catch(async error => {
        speaking = false;
        event.status = "error";
        if (event.translatedText) publishUpdate(event);
        if (stopAfterFirst) await stop();
        onState((stopAfterFirst ? "單句翻譯失敗：" : "第 " + eventId + " 則處理失敗：") + (error?.message || "未知錯誤"));
      });
    }

    function acceptAudio(samples, sampleRate) {
      if (stopped || speaking || sampleRate !== 16000 || !(samples instanceof Float32Array)) return;
      if (!asrSession) {
        // Copy the frame because the worklet may reuse its backing buffer.
        const frame = new Float32Array(samples);
        pendingAudioFrames.push(frame);
        pendingAudioSamples += frame.length;
        while (pendingAudioSamples > maxPendingSamples && pendingAudioFrames.length) {
          pendingAudioSamples -= pendingAudioFrames.shift().length;
        }
        return;
      }
      if (!active) return;
      asrSession.acceptAudio(samples, sampleRate);
    }

    async function start(preparedAudioSession = null) {
      if (active) return;
      if (!asrAdapter.supported?.()) throw new Error("Sherpa-ONNX WASM 尚未載入");
      active = true;
      onState("正在初始化雙語語音辨識");
      try {
        asrSession = asrAdapter.createSession({
          module: options.module,
          config: options.asrConfig,
          onResult: result => { void handleResult(result); }
        });
        // Replay audio captured while the recognizer was still loading.
        flushPendingAudio();
        audioSession = preparedAudioSession || await audioAdapter.createMicrophoneSession({
          onAudioFrame: acceptAudio,
          onState: state => onState(state === "listening" ? "正在聆聽中文或英文" : state)
        });
        if (!active) await stop();
        else onState("正在聆聽中文或英文");
      } catch (error) {
        active = false;
        stopped = true;
        clearPendingAudio();
        if (audioSession) await audioSession.stop();
        audioSession = null;
        if (asrSession) asrSession.stop();
        asrSession = null;
        throw error;
      }
    }

    async function stop() {
      active = false;
      stopped = true;
      clearPendingAudio();
      if (audioSession) await audioSession.stop();
      audioSession = null;
      if (asrSession) asrSession.stop();
      asrSession = null;
      onState("口譯已停止");
    }

    return Object.freeze({
      start,
      stop,
      acceptAudio,
      get active() { return active; },
      get queued() { return sequence; }
    });
  }

  root.AIVAULTBilingualInterpreter = Object.freeze({ createController });
})(window);
