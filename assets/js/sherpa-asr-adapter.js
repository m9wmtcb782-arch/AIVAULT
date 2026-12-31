/* AIVAULT Sherpa-ONNX streaming ASR adapter.
 * Expects the official sherpa-onnx WASM runtime and model assets to be loaded
 * by the host page. Audio input must be mono Float32 PCM at 16 kHz.
 * This adapter never uploads or persists audio.
 */
(function (root) {
  "use strict";

  function detectTranscriptLanguage(text) {
    const value = String(text || "");
    let han = 0;
    let latin = 0;
    for (const char of value) {
      if (/\\p{Script=Han}/u.test(char)) han++;
      else if (/\\p{Script=Latin}/u.test(char)) latin++;
    }
    const letters = han + latin;
    if (!letters) return { language: "und", confidence: 0 };
    const hanRatio = han / letters;
    const latinRatio = latin / letters;
    if (han >= 2 && hanRatio >= 0.35 && han > latin) {
      return { language: "zh", confidence: Number(hanRatio.toFixed(2)) };
    }
    if (latin >= 4 && latinRatio >= 0.75 && latin > han) {
      return { language: "en", confidence: Number(latinRatio.toFixed(2)) };
    }
    return { language: "und", confidence: Number(Math.max(hanRatio, latinRatio).toFixed(2)) };
  }

  function createSession(options = {}) {
    const Module = options.module || root.Module;
    const createOnlineRecognizer = root.createOnlineRecognizer;
    if (!Module || typeof createOnlineRecognizer !== "function") {
      throw new Error("Sherpa-ONNX WASM runtime 尚未載入");
    }
    // The official prebuilt WASM demo embeds its model paths in the .data package.
    // Pass a config only when the host supplies a complete Sherpa OnlineRecognizer config.
    const recognizer = createOnlineRecognizer(Module, options.config);
    const stream = recognizer.createStream();
    let stopped = false;
    let lastText = "";

    function acceptAudio(samples, sampleRate) {
      if (stopped) return;
      if (sampleRate !== 16000) {
        throw new Error("Sherpa-ONNX 輸入必須是 16 kHz PCM");
      }
      if (!(samples instanceof Float32Array)) {
        throw new TypeError("音訊必須是 Float32Array");
      }
      stream.acceptWaveform(16000, samples);
      while (recognizer.isReady(stream)) recognizer.decode(stream);
      const result = recognizer.getResult(stream);
      const text = String(result?.text || "").trim();
      const endpoint = recognizer.isEndpoint(stream);
      if (text && text !== lastText) {
        lastText = text;
        options.onResult?.({ text, isFinal: false, ...detectTranscriptLanguage(text) });
      }
      if (endpoint) {
        if (text) options.onResult?.({ text, isFinal: true, ...detectTranscriptLanguage(text) });
        recognizer.reset(stream);
        lastText = "";
      }
    }

    function stop() {
      if (stopped) return;
      stopped = true;
      try { stream.free(); } finally { recognizer.free(); }
    }

    return Object.freeze({ acceptAudio, stop, get active() { return !stopped; } });
  }

  root.AIVAULTSherpaASR = Object.freeze({
    createSession,
    detectTranscriptLanguage,
    supported: () => typeof root.createOnlineRecognizer === "function"
  });
})(window);
