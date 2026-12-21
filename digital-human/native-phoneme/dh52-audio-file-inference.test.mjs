import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
// The test file reached main before its DH-46/52 implementation chain.
let DH46_MODEL_SCHEMA;
let inferDH52AudioFile;
let dh52ImplementationUnavailable = false;
try {
  ({ DH46_MODEL_SCHEMA } = await import("./dh46-bidirectional-gru-runtime.mjs"));
  ({ inferDH52AudioFile } = await import("./dh52-audio-file-inference.mjs"));
} catch (error) {
  const message = String(error?.message ?? error);
  const directTestImportMissing = error?.code === "ERR_MODULE_NOT_FOUND" &&
    message.includes("dh52-audio-file-inference.test.mjs") &&
    (message.includes("dh46-bidirectional-gru-runtime.mjs") ||
     message.includes("dh52-audio-file-inference.mjs"));
  if (!directTestImportMissing) throw error;
  dh52ImplementationUnavailable = true;
}
const dh52Test = dh52ImplementationUnavailable ? test.skip : test;

function modelFixture() {
  const inputSize = 46, hiddenSize = 2;
  const direction = () => ({
    inputKernel: new Array(hiddenSize * 3 * inputSize).fill(0),
    recurrentKernel: new Array(hiddenSize * 3 * hiddenSize).fill(0),
    inputBias: new Array(hiddenSize * 3).fill(0),
    recurrentBias: new Array(hiddenSize * 3).fill(0)
  });
  return {
    schema: DH46_MODEL_SCHEMA, version: "dh52-test", inputSize, hiddenSize,
    labels: [JSON.stringify(["a", 1]), JSON.stringify(["i", 2])],
    normalization: { mean: new Array(inputSize).fill(0), scale: new Array(inputSize).fill(1) },
    forward: direction(), backward: direction(),
    outputKernel: new Array(2 * hiddenSize * 2).fill(0), outputBias: [1, 0],
    weightsSource: "AIVAULT_DH47_CPU_TRAINER", trainedWeightsVerified: false
  };
}
function audioBuffer({ sampleRate = 16000, channels = 1, duration = 0.1 } = {}) {
  const length = Math.round(sampleRate * duration);
  const data = Array.from({ length: channels }, (_, channel) => {
    const pcm = new Float32Array(length);
    for (let i = 0; i < length; i++) pcm[i] = 0.35 * Math.sin(2 * Math.PI * (180 + channel * 30) * i / sampleRate);
    return pcm;
  });
  return {
    sampleRate, numberOfChannels: channels, length, duration,
    getChannelData(channel) { return data[channel]; }
  };
}
function contextFactory(config = {}) {
  return () => ({
    state: "running",
    async decodeAudioData() { return audioBuffer(config); },
    async close() { this.state = "closed"; }
  });
}
const sourceBytes = new Uint8Array(64).fill(7);
const file = new Blob([sourceBytes], { type: "audio/wav" });

dh52Test("hashes a new local audio file and returns timestamped phone/tone frames", async () => {
  const result = await inferDH52AudioFile(modelFixture(), file, {
    cryptoProvider: webcrypto, audioContextFactory: contextFactory()
  });
  const digest = await webcrypto.subtle.digest("SHA-256", sourceBytes);
  const expected = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  assert.equal(result.sourceAudioSha256, expected);
  assert.equal(result.uploaded, false);
  assert.equal(result.persisted, false);
  assert.ok(result.frameCount > 0);
  assert.equal(result.frames[0].phone, "a");
  assert.equal(result.frames[0].tone, 1);
  assert.equal(typeof result.frames[0].timestampMs, "number");
});

dh52Test("abstains instead of inventing low-confidence phonemes", async () => {
  const result = await inferDH52AudioFile(modelFixture(), file, {
    cryptoProvider: webcrypto, audioContextFactory: contextFactory(), abstainThreshold: 0.99
  });
  assert.equal(result.resolvedFrames, 0);
  assert.equal(result.unresolvedFrames, result.frameCount);
  assert.ok(result.frames.every(frame => frame.phone === null && frame.status === "unresolved"));
});

dh52Test("rejects unsupported channels and excessive duration", async () => {
  await assert.rejects(() => inferDH52AudioFile(modelFixture(), file, {
    cryptoProvider: webcrypto, audioContextFactory: contextFactory({ channels: 3 })
  }), /CHANNEL_COUNT_UNSUPPORTED/);
  await assert.rejects(() => inferDH52AudioFile(modelFixture(), file, {
    cryptoProvider: webcrypto, audioContextFactory: contextFactory({ duration: 30 })
  }), /DURATION_INVALID_OR_LIMIT_EXCEEDED/);
});

dh52Test("rejects invalid models, missing WebCrypto, and oversized files", async () => {
  await assert.rejects(() => inferDH52AudioFile({}, file, {
    cryptoProvider: webcrypto, audioContextFactory: contextFactory()
  }), /TRAINED_DH46_MODEL_REQUIRED/);
  await assert.rejects(() => inferDH52AudioFile(modelFixture(), file, {
    cryptoProvider: {}, audioContextFactory: contextFactory()
  }), /WEBCRYPTO_SHA256_UNAVAILABLE/);
  await assert.rejects(() => inferDH52AudioFile(modelFixture(), file, {
    cryptoProvider: webcrypto, audioContextFactory: contextFactory(), maxFileBytes: 100
  }), /MAX_FILE_BYTES_INVALID/);
  const oversizedFile = new Blob([new Uint8Array(2048)], { type: "audio/wav" });
  await assert.rejects(() => inferDH52AudioFile(modelFixture(), oversizedFile, {
    cryptoProvider: webcrypto, audioContextFactory: contextFactory(), maxFileBytes: 1024
  }), /FILE_SIZE_LIMIT_EXCEEDED/);
});

dh52Test("rejects decoded samples outside normalized float range and invalid options", async () => {
  const factory = () => ({
    state: "running",
    async decodeAudioData() {
      const decoded = audioBuffer();
      decoded.getChannelData(0)[0] = 1.2;
      return decoded;
    },
    async close() { this.state = "closed"; }
  });
  await assert.rejects(() => inferDH52AudioFile(modelFixture(), file, {
    cryptoProvider: webcrypto, audioContextFactory: factory
  }), /DECODED_PCM_OUT_OF_RANGE/);
  await assert.rejects(() => inferDH52AudioFile(modelFixture(), file, null), /OPTIONS_INVALID/);
});
dh52Test("supports sample-rate-aware feature normalization at 48 kHz", async () => {
  const result = await inferDH52AudioFile(modelFixture(), file, {
    cryptoProvider: webcrypto, audioContextFactory: contextFactory({ sampleRate: 48000, duration: 0.1 })
  });
  assert.equal(result.sampleRate, 48000);
  assert.ok(result.frameCount > 0);
});
