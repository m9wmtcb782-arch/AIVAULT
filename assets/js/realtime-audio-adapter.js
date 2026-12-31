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
    let resampler = null;
    let inputSampleRate = 0;

    function resetResampler() {
      resampler = null;
      inputSampleRate = 0;
    }

    function createStreamingResampler(sourceRate, targetRate) {
      const ratio = sourceRate / targetRate;
      let pending = new Float32Array(0);
      let position = 0;
      return (input) => {
        const combined = new Float32Array(pending.length + input.length);
        combined.set(pending, 0);
        combined.set(input, pending.length);
        const output = new Float32Array(Math.ceil(combined.length / ratio) + 1);
        let count = 0;
        while (position + 1 < combined.length) {
          const left = Math.floor(position);
          const fraction = position - left;
          output[count++] = combined[left] * (1 - fraction) + combined[left + 1] * fraction;
          position += ratio;
        }
        const consumed = Math.min(Math.floor(position), combined.length - 1);
        pending = combined.slice(consumed);
        position -= consumed;
        return output.slice(0, count);
      };
    }

    function pause() {
      if (stopped) return;
      resetResampler();
      processor?.port.postMessage({ type: "pause" });
    }

    function resume() {
      if (stopped) return;
      resetResampler();
      processor?.port.postMessage({ type: "resume" });
    }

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
      // Create and resume AudioContext synchronously from the initiating tap.
      // Safari may suspend contexts created after lengthy model/network awaits.
      context = new AudioContextClass();
      let resumeError = null;
      const resumePromise = context.resume().catch(error => { resumeError = error; });
      // Consume a permission request initiated synchronously by the click handler.
      const requestedStream = options.streamPromise || root.navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      stream = await requestedStream;
      await resumePromise;
      if (resumeError) throw resumeError;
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
          const sourceRate = Number(event.data.sampleRate);
          if (!Number.isFinite(sourceRate) || sourceRate < 16000) {
            options.onState?.("unsupported-sample-rate");
            return;
          }
          if (!resampler || inputSampleRate !== sourceRate) {
            inputSampleRate = sourceRate;
            resampler = createStreamingResampler(sourceRate, 16000);
          }
          const pcm16k = resampler(event.data.samples);
          if (pcm16k.length) options.onAudioFrame?.(pcm16k, 16000);
        }
      };
      source.connect(processor);
      processor.connect(context.destination);
      options.onState?.("listening");
      return Object.freeze({
        sampleRate: context.sampleRate,
        stop,
        pause,
        resume,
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
