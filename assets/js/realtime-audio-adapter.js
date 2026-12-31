/* AIVAULT realtime audio capture adapter.
 * Explicitly starts only after a user gesture.
 * Emits local Float32 PCM frames; does not upload, record, or retain them.
 */
(function (root) {
  "use strict";

  async function createMicrophoneSession(options = {}) {
    if (!root.isSecureContext || !root.navigator?.mediaDevices?.getUserMedia) {
      throw new Error("此瀏覽器環境不支援安全的麥克風擷取");
    }
    const AudioContextClass = root.AudioContext || root.webkitAudioContext;
    if (!AudioContextClass) throw new Error("此瀏覽器不支援 Web Audio");
    let stream = null;
    let context = null;
    let source = null;
    let processor = null;
    let stopped = false;

    async function stop() {
      if (stopped) return;
      stopped = true;
      if (processor) {
        processor.port.onmessage = null;
        try { processor.disconnect(); } catch (_) {}
      }
      if (source) {
        try { source.disconnect(); } catch (_) {}
      }
      if (stream) stream.getTracks().forEach(track => track.stop());
      if (context && context.state !== "closed") {
        try { await context.close(); } catch (_) {}
      }
      options.onState?.("stopped");
    }

    try {
      stream = await root.navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      context = new AudioContextClass();
      await context.resume();
      if (!context.audioWorklet) throw new Error("此瀏覽器不支援 AudioWorklet");
      await context.audioWorklet.addModule("./assets/js/translator-pcm-worklet.js");
      source = context.createMediaStreamSource(stream);
      processor = new AudioWorkletNode(context, "aivault-pcm-capture", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1]
      });
      processor.port.onmessage = event => {
        if (!stopped && event.data?.type === "pcm") {
          options.onAudioFrame?.(event.data.samples, event.data.sampleRate);
        }
      };
      source.connect(processor);
      processor.connect(context.destination);
      options.onState?.("listening");
      return Object.freeze({
        sampleRate: context.sampleRate,
        stop,
        get active() { return !stopped && stream?.getTracks().some(track => track.readyState === "live"); }
      });
    } catch (error) {
      if (processor) { try { processor.disconnect(); } catch (_) {} }
      if (source) { try { source.disconnect(); } catch (_) {} }
      if (stream) stream.getTracks().forEach(track => track.stop());
      if (context && context.state !== "closed") { try { await context.close(); } catch (_) {} }
      options.onState?.("error");
      throw error;
    }
  }

  root.AIVAULTRealtimeAudio = Object.freeze({
    createMicrophoneSession,
    supported: () => !!(root.isSecureContext && root.navigator?.mediaDevices?.getUserMedia &&
      (root.AudioContext || root.webkitAudioContext) &&
      ("AudioWorkletNode" in root))
  });
})(window);
