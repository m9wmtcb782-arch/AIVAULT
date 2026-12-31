/* AIVAULT Sherpa-ONNX streaming ASR adapter.
 * Expects the official sherpa-onnx WASM runtime and model assets to be loaded
 * by the host page. Audio input must be mono Float32 PCM at 16 kHz.
 * This adapter never uploads or persists audio.
 */
(function (root) {
  "use strict";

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
        options.onResult?.({ text, isFinal: false });
      }
      if (endpoint) {
        if (text) options.onResult?.({ text, isFinal: true });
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
    supported: () => typeof root.createOnlineRecognizer === "function"
  });
})(window);
