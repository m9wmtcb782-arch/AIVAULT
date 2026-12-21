import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { DH46_MODEL_SCHEMA } from "./dh46-bidirectional-gru-runtime.mjs";
import { inferDH67LongAudioCandidates } from "./dh67-long-audio-inference.mjs";

function modelFixture() {
  const inputSize = 46, hiddenSize = 2;
  const direction = () => ({
    inputKernel: new Array(hiddenSize * 3 * inputSize).fill(0),
    recurrentKernel: new Array(hiddenSize * 3 * hiddenSize).fill(0),
    inputBias: new Array(hiddenSize * 3).fill(0),
    recurrentBias: new Array(hiddenSize * 3).fill(0)
  });
  return {
    schema: DH46_MODEL_SCHEMA, version: "dh67-test", inputSize, hiddenSize,
    labels: [JSON.stringify(["a", 1]), JSON.stringify(["i", 2])],
    normalization: { mean: new Array(inputSize).fill(0), scale: new Array(inputSize).fill(1) },
    forward: direction(), backward: direction(),
    outputKernel: new Array(2 * hiddenSize * 2).fill(0), outputBias: [1, 0],
    weightsSource: "AIVAULT_DH47_CPU_TRAINER", trainedWeightsVerified: false
  };
}
function sourceBuffer({ sampleRate = 8000, channels = 1, duration = 45.2 } = {}) {
  const length = Math.round(sampleRate * duration);
  const data = Array.from({ length: channels }, (_, channel) => {
    const pcm = new Float32Array(length);
    for (let i = 0; i < length; i++) pcm[i] = 0.2 * Math.sin(2 * Math.PI * (180 + channel * 30) * i / sampleRate);
    return pcm;
  });
  return {
    sampleRate, numberOfChannels: channels, length, duration: length / sampleRate,
    getChannelData(channel) { return data[channel]; }
  };
}
function decodeWav(bytes) {
  const view = new DataView(bytes);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const dataLength = view.getUint32(40, true);
  const frames = dataLength / (channels * 2);
  const data = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const value = view.getInt16(44 + (i * channels + ch) * 2, true);
      data[ch][i] = value < 0 ? value / 32768 : value / 32767;
    }
  }
  return {
    sampleRate, numberOfChannels: channels, length: frames, duration: frames / sampleRate,
    getChannelData(channel) { return data[channel]; }
  };
}
function audioContextFactory(config = {}) {
  let first = true;
  return () => ({
    state: "running",
    async decodeAudioData(bytes) {
      if (first) { first = false; return sourceBuffer(config); }
      return decodeWav(bytes);
    },
    async close() { this.state = "closed"; }
  });
}
const rights = {
  sourceType: "original_recording",
  evidenceRef: "local-user-rights-declaration",
  usageScope: "singing inference and evaluation",
  rightsConfirmed: true,
  consentConfirmed: true
};
const sourceFile = new Blob([new Uint8Array(128).fill(9)], { type: "audio/wav" });

test("runs local DH-52/DH-63 sequentially across overlapping chunks and merges candidates", async () => {
  const progress = [];
  const result = await inferDH67LongAudioCandidates(modelFixture(), sourceFile, {
    cryptoProvider: webcrypto,
    audioContextFactory: audioContextFactory(),
    audioRights: rights,
    onProgress: item => progress.push(item)
  });
  assert.equal(result.schema, "aivault.dh67.long-audio-candidate-inference.v1");
  assert.equal(result.chunkPlan.chunkCount, 3);
  assert.equal(result.chunkDiagnostics.length, 3);
  assert.ok(result.chunkDiagnostics.every(item => item.frameCount > 0));
  assert.ok(result.chunkDiagnostics.every(item => /^[a-f0-9]{64}$/.test(item.sourceAudioSha256)));
  assert.equal(result.merged.sourceAudioSha256, result.sourceAudioSha256);
  assert.equal(result.merged.approvalStatus, "CANDIDATE_ONLY");
  assert.equal(result.automaticAlignment, false);
  assert.equal(result.uploaded, false);
  assert.equal(result.persisted, false);
  assert.equal(result.modelAccuracy, "NOT_VERIFIED");
  assert.equal(result.sampleRateCompatibility, "NOT_VERIFIED_MODEL_TRAINING_RATE_NOT_RECORDED");
  assert.ok(result.merged.segments.every(item => item.status === "candidate" && item.reviewRequired === true));
  assert.ok(result.merged.segments.every(item => !("phone" in item) && !("tone" in item)));
  assert.equal(progress.at(-1).phase, "inference");
  assert.equal(progress.at(-1).completed, 3);
});

test("retains model-abstained argmax candidates as review-only and never approves them", async () => {
  const result = await inferDH67LongAudioCandidates(modelFixture(), sourceFile, {
    cryptoProvider: webcrypto,
    audioContextFactory: audioContextFactory(),
    audioRights: rights,
    abstainThreshold: 0.99
  });
  assert.ok(result.chunkDiagnostics.every(item => item.unresolvedFrames > 0));
  assert.ok(result.merged.segments.some(item => item.reviewState === "model_abstained" &&
    item.candidatePhone === "a" && item.status === "candidate" && item.reviewRequired === true));
  assert.ok(result.merged.segments.every(item => !("phone" in item) && !("tone" in item)));
});

test("requires rights and consent declarations before reading audio", async () => {
  await assert.rejects(() => inferDH67LongAudioCandidates(modelFixture(), sourceFile, {
    cryptoProvider: webcrypto,
    audioContextFactory: audioContextFactory()
  }), /AUDIO_RIGHTS_AND_CONSENT_REQUIRED/);
});

test("rejects unsupported decoded sample rate and channel count", async () => {
  const invalidFactory = config => () => ({
    state: "running",
    async decodeAudioData() { return sourceBuffer(config); },
    async close() { this.state = "closed"; }
  });
  await assert.rejects(() => inferDH67LongAudioCandidates(modelFixture(), sourceFile, {
    cryptoProvider: webcrypto, audioContextFactory: invalidFactory({ sampleRate: 7000 }),
    audioRights: rights
  }), /SAMPLE_RATE_INVALID/);
  await assert.rejects(() => inferDH67LongAudioCandidates(modelFixture(), sourceFile, {
    cryptoProvider: webcrypto, audioContextFactory: invalidFactory({ channels: 3 }),
    audioRights: rights
  }), /CHANNEL_COUNT_UNSUPPORTED/);
});

test("cancels between chunks and rejects malformed rights declarations", async () => {
  const controller = new AbortController();
  let count = 0;
  await assert.rejects(() => inferDH67LongAudioCandidates(modelFixture(), sourceFile, {
    cryptoProvider: webcrypto,
    audioContextFactory: audioContextFactory(),
    audioRights: rights,
    signal: controller.signal,
    onProgress: item => {
      if (item.phase === "inference" && ++count === 1) controller.abort();
    }
  }), /DH67_INFERENCE_ABORTED/);
  await assert.rejects(() => inferDH67LongAudioCandidates(modelFixture(), sourceFile, {
    cryptoProvider: webcrypto,
    audioContextFactory: audioContextFactory(),
    audioRights: { ...rights, consentConfirmed: false }
  }), /AUDIO_RIGHTS_AND_CONSENT_REQUIRED/);
});
