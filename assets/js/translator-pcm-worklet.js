/* AIVAULT PCM capture worklet.
 * Captures mono microphone frames and transfers them to the page.
 * Audio is not uploaded or persisted by this processor.
 */
class AIVAULTPCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunkSize = 2048;
    this.buffer = new Float32Array(this.chunkSize);
    this.offset = 0;
    this.paused = false;
    this.port.onmessage = event => {
      if (event.data?.type === "pause") {
        this.paused = true;
        // Do not join a pre-TTS partial frame with speech captured after TTS.
        this.buffer.fill(0);
        this.offset = 0;
      }
      if (event.data?.type === "resume") {
        this.buffer.fill(0);
        this.offset = 0;
        this.paused = false;
      }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0] && outputs[0][0];
    if (output) output.fill(0);
    if (!this.paused && input && input.length) {
      let cursor = 0;
      while (cursor < input.length) {
        const count = Math.min(this.chunkSize - this.offset, input.length - cursor);
        this.buffer.set(input.subarray(cursor, cursor + count), this.offset);
        this.offset += count;
        cursor += count;
        if (this.offset === this.chunkSize) {
          const transferable = this.buffer;
          this.port.postMessage({ type: "pcm", sampleRate, samples: transferable }, [transferable.buffer]);
          this.buffer = new Float32Array(this.chunkSize);
          this.offset = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("aivault-pcm-capture", AIVAULTPCMProcessor);
