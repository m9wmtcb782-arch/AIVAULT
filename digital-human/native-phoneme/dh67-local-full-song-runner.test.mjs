import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { DH46_MODEL_SCHEMA } from "./dh46-bidirectional-gru-runtime.mjs";
import { DH47_TRAINING_SCHEMA } from "./dh47-cpu-gru-trainer.mjs";
import { exportDH48Checkpoint } from "./dh48-checkpoint-integrity.mjs";
import { runDH67LocalFullSongInference } from "./dh67-local-full-song-runner.mjs";

function rightsFixture() {
  return {
    sourceType: "original_recording",
    evidenceRef: "synthetic-test-fixture",
    usageScope: "inference",
    rightsConfirmed: true,
    consentConfirmed: true
  };
}

function direction(hiddenSize = 2, inputSize = 46) {
  return {
    inputKernel: new Array(hiddenSize * 3 * inputSize).fill(0),
    recurrentKernel: new Array(hiddenSize * 3 * hiddenSize).fill(0),
    inputBias: new Array(hiddenSize * 3).fill(0),
    recurrentBias: new Array(hiddenSize * 3).fill(0)
  };
}
function modelFixture() {
  const hiddenSize = 2, inputSize = 46;
  return {
    schema: DH46_MODEL_SCHEMA,
    version: "dh67-synthetic-fixture",
    inputSize, hiddenSize,
    labels: [JSON.stringify(["a", 1]), JSON.stringify(["i", 2])],
    normalization: { mean: new Array(inputSize).fill(0), scale: new Array(inputSize).fill(1) },
    forward: direction(hiddenSize, inputSize),
    backward: direction(hiddenSize, inputSize),
    outputKernel: new Array(2 * hiddenSize * 2).fill(0),
    outputBias: [2, 0],
    weightsSource: "SYNTHETIC_TEST_FIXTURE",
    trainedWeightsVerified: false,
    training: {
      schema: DH47_TRAINING_SCHEMA,
      trainingStatus: "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW",
      weightsPersisted: false,
      speakerIds: { train: ["speaker-a"], validation: ["speaker-b"], test: ["speaker-c"] },
      sourceSampleIds: ["sample-a"],
      sourceAudioSha256: ["a".repeat(64)]
    }
  };
}
async function checkpoint() {
  return (await exportDH48Checkpoint(modelFixture(), { cryptoProvider: webcrypto })).checkpoint;
}
function wavFile({ durationMs = 21_000, sampleRate = 16_000 } = {}) {
  const samples = Math.round(durationMs * sampleRate / 1000);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const ascii = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  ascii(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true);
  ascii(8, "WAVE"); ascii(12, "fmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ascii(36, "data"); view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) {
    const value = 0.3 * Math.sin(2 * Math.PI * 220 * i / sampleRate);
    view.setInt16(44 + i * 2, Math.round(value * 32767), true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}
function decodeWav(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    throw new Error("TEST_WAV_INVALID");
  }
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bits = view.getUint16(34, true);
  const dataBytes = view.getUint32(40, true);
  assert.equal(bits, 16);
  const frames = dataBytes / (channels * 2);
  const data = Array.from({ length: channels }, (_, channel) => {
    const pcm = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      pcm[i] = view.getInt16(44 + (i * channels + channel) * 2, true) / 32768;
    }
    return pcm;
  });
  return {
    sampleRate, numberOfChannels: channels, length: frames,
    duration: frames / sampleRate,
    getChannelData(channel) { return data[channel]; }
  };
}
function audioContextFactory() {
  return {
    state: "running",
    async decodeAudioData(bytes) { return decodeWav(bytes); },
    async close() { this.state = "closed"; }
  };
}

test("runs a local 21-second file through two DH52 chunks and returns merged DH63 candidates", async () => {
  const progress = [];
  const result = await runDH67LocalFullSongInference({
    checkpointText: await checkpoint(),
    audioFile: wavFile(),
    options: {
      audioRights: rightsFixture(),
      cryptoProvider: webcrypto,
      audioContextFactory,
      onProgress: value => progress.push(value)
    }
  });
  assert.equal(result.schema, "aivault.dh67.local-full-song-candidates.v1");
  assert.equal(result.chunkPlan.chunkCount, 2);
  assert.equal(result.summary.chunkCount, 2);
  assert.equal(result.uploaded, false);
  assert.equal(result.persisted, false);
  assert.equal(result.automaticAlignment, false);
  assert.equal(result.approvalStatus, "CANDIDATE_ONLY");
  assert.equal(result.model.checksumVerified, true);
  assert.equal(result.model.trainedWeightsVerified, false);
  assert.equal(result.segments.length, 1);
  assert.equal(result.segments[0].candidatePhone, "a");
  assert.equal(result.segments[0].candidateTone, 1);
  assert.equal(result.segments[0].status, "candidate");
  assert.equal(result.segments[0].reviewRequired, true);
  assert.deepEqual(result.segments[0].chunkIndices, [0, 1]);
  assert.equal(progress.length, 2);
  assert.equal(progress[1].completedChunks, 2);
  assert.equal("phone" in result.segments[0], false);
  assert.equal("tone" in result.segments[0], false);
});

test("rejects a modified DH48 checkpoint before decoding audio", async () => {
  const text = await checkpoint();
  const tampered = text.replace('"weightsPersisted":false', '"weightsPersisted":true');
  let decodeCalls = 0;
  await assert.rejects(() => runDH67LocalFullSongInference({
    checkpointText: tampered,
    audioFile: wavFile({ durationMs: 1000 }),
    options: {
      audioRights: rightsFixture(),
      cryptoProvider: webcrypto,
      audioContextFactory: () => {
        decodeCalls++;
        return audioContextFactory();
      }
    }
  }), /DIGEST_MISMATCH/);
  assert.equal(decodeCalls, 0);
});

test("aborts between bounded chunks without uploading or persisting", async () => {
  const controller = new AbortController();
  const checkpointText = await checkpoint();
  controller.abort();
  await assert.rejects(() => runDH67LocalFullSongInference({
    checkpointText,
    audioFile: wavFile({ durationMs: 1000 }),
    options: { audioRights: rightsFixture(), cryptoProvider: webcrypto, audioContextFactory, signal: controller.signal }
  }), error => error.name === "AbortError");
});

test("rejects source files beyond the configured local size budget", async () => {
  const checkpointText = await checkpoint();
  await assert.rejects(() => runDH67LocalFullSongInference({
    checkpointText,
    audioFile: new Blob([new Uint8Array(2048)]),
    options: { audioRights: rightsFixture(), cryptoProvider: webcrypto, maxSourceBytes: 1024, audioContextFactory }
  }), /SOURCE_FILE_SIZE_LIMIT_EXCEEDED/);
});

test("requires explicit rights, consent and inference/evaluation scope before local processing", async () => {
  const checkpointText = await checkpoint();
  let decodeCalls = 0;
  await assert.rejects(() => runDH67LocalFullSongInference({
    checkpointText,
    audioFile: wavFile({ durationMs: 1000 }),
    options: {
      cryptoProvider: webcrypto,
      audioContextFactory: () => {
        decodeCalls++;
        return audioContextFactory();
      }
    }
  }), /AUDIO_RIGHTS_AND_CONSENT_REQUIRED/);
  assert.equal(decodeCalls, 0);
});
