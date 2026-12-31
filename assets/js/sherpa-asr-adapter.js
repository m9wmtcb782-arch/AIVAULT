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
      if (/\p{Script=Han}/u.test(char)) han++;
      else if (/\p{Script=Latin}/u.test(char)) latin++;
    }
    const letters = han + latin;
    if (!letters) return { language: "und", confidence: 0 };
    const hanRatio = han / letters;
    const latinRatio = latin / letters;

    // This compact model supports only Chinese and English. A single Han
    // character or a short Latin response ("OK", "No", "I") is still useful
    // evidence; mixed-script utterances stay ambiguous unless one script
    // clearly dominates (at least 90% of script-bearing characters), so we do not silently route code-switching by guess.
    if (han > 0 && latin === 0) {
      return { language: "zh", confidence: 1 };
    }
    if (latin > 0 && han === 0) {
      return { language: "en", confidence: 1 };
    }
    if (hanRatio >= 0.9) {
      return { language: "zh", confidence: Number(hanRatio.toFixed(2)) };
    }
    if (latinRatio >= 0.9) {
      return { language: "en", confidence: Number(latinRatio.toFixed(2)) };
    }
    return { language: "und", confidence: Number(Math.max(hanRatio, latinRatio).toFixed(2)) };
  }

  function createSmallBilingualConfig() {
    return {
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        transducer: {
          encoder: "./encoder.onnx",
          decoder: "./decoder.onnx", // Build this from the FP32 decoder, as upstream recommends.
          joiner: "./joiner.onnx"
        },
        paraformer: { encoder: "", decoder: "" },
        zipformer2Ctc: { model: "" },
        nemoCtc: { model: "" },
        toneCtc: { model: "" },
        kaldi: { modelDir: "" },
        tokens: "./tokens.txt",
        numThreads: 1,
        provider: "cpu",
        debug: 0,
        modelType: "zipformer",
        modelingUnit: "bpe",
        bpeVocab: "./bpe.model"
      },
      decodingMethod: "greedy_search",
      maxActivePaths: 4,
      enableEndpoint: 1,
      rule1MinTrailingSilence: 2.4,
      rule2MinTrailingSilence: 1.2,
      rule3MinUtteranceLength: 20,
      hotwordsFile: "",
      hotwordsScore: 1.5,
      ctcFstDecoderConfig: { graph: "", maxActive: 3000 },
      ruleFsts: "",
      ruleFars: ""
    };
  }

  function createSession(options = {}) {
    const Module = options.module || root.Module;
    const createOnlineRecognizer = root.createOnlineRecognizer;
    if (!Module || typeof createOnlineRecognizer !== "function") {
      throw new Error("Sherpa-ONNX WASM runtime 尚未載入");
    }
    // The official prebuilt WASM demo embeds its model paths in the .data package.
    // Pass a config only when the host supplies a complete Sherpa OnlineRecognizer config.
    const recognizer = createOnlineRecognizer(Module, options.config || createSmallBilingualConfig());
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

    function reset() {
      if (stopped) return;
      recognizer.reset(stream);
      lastText = "";
    }

    function stop() {
      if (stopped) return;
      stopped = true;
      try { stream.free(); } finally { recognizer.free(); }
    }

    return Object.freeze({ acceptAudio, reset, stop, get active() { return !stopped; } });
  }

  root.AIVAULTSherpaASR = Object.freeze({
    createSession,
    createSmallBilingualConfig,
    detectTranscriptLanguage,
    supported: () => typeof root.createOnlineRecognizer === "function"
  });
})(window);
