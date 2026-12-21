import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { runDh64AcousticPosterior } from "./dh75-acoustic-posterior-runtime.mjs";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const inventory = ["a", "m", "n"];
const contract = {
  baseMelBins: 8,
  contextRadius: 1,
  edgeMode: "replicate",
  frameMs: 25,
  hopMs: 10,
  sampleRate: 16000
};
function model() {
  const inputDim = 24, hiddenSize = 4, phoneCount = 3;
  return {
    architecture: "AIVAULT_DH48_FRAME_MLP_V1",
    inputDim, hiddenSize, phoneCount,
    w1: Array.from({ length: hiddenSize }, (_, i) =>
      Array.from({ length: inputDim }, (_, j) => (i + 1) * (j + 1) * 0.0001)),
    b1: [0.1, 0.2, 0.3, 0.4],
    wPhone: [
      [0.2, 0.1, 0.1, 0.1],
      [0.1, 0.3, 0.1, 0.1],
      [0.1, 0.1, 0.4, 0.1]
    ],
    bPhone: [0.1, 0.2, 0.3],
    wTone: Array.from({ length: 5 }, (_, i) => [0.1 + i * 0.01, 0.2, 0.3, 0.4]),
    bTone: [0, 0.1, 0.2, 0.3, 0.4],
    phoneInventory: inventory.slice(),
    normalization: {
      mean: new Array(inputDim).fill(0),
      scale: new Array(inputDim).fill(1)
    },
    trainedEpochs: 2,
    trainingSeed: 4801
  };
}
async function checkpoint(overrides = {}) {
  const payload = {
    schemaVersion: "1.0.0",
    model: model(),
    metrics: { test: { phoneAccuracy: 0.5 } },
    splitManifest: { leakageChecked: true },
    provenance: { realCorpusVerified: false },
    limitations: [],
    createdBy: "AIVAULT_DH48_CPU_TRAINER",
    ...overrides
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const checkpointSha256 = [...new Uint8Array(digest)]
    .map(value => value.toString(16).padStart(2, "0")).join("");
  return { ...payload, checkpointSha256, integrity: "SHA256_OF_CANONICAL_PAYLOAD" };
}
function spectrum(overrides = {}) {
  return {
    schemaVersion: "1.0.0",
    method: "CPU_STFT_MEL_AUTOCORRELATION",
    sampleRate: 16000,
    frameMs: 25,
    hopMs: 10,
    melBins: 8,
    durationMs: 55,
    frames: [
      { centerMs: 12.5, mel: new Array(8).fill(0.1) },
      { centerMs: 22.5, mel: new Array(8).fill(0.2) },
      { centerMs: 32.5, mel: new Array(8).fill(0.3) },
      { centerMs: 42.5, mel: new Array(8).fill(0.4) }
    ],
    ...overrides
  };
}
const hash = "b".repeat(64);

test("verifies a DH-48 checkpoint and emits normalized phone/tone posteriors", async () => {
  const result = await runDh64AcousticPosterior({
    spectrum: spectrum(),
    checkpoint: await checkpoint(),
    featureContract: contract,
    sourceAudioSha256: hash
  });
  assert.equal(result.method, "DH75_DH48_CPU_MLP_FRAME_POSTERIORS");
  assert.equal(result.frameProbabilities.length, 4);
  assert.equal(result.frameProbabilities[0].length, 3);
  assert.equal(result.toneProbabilities[0].length, 5);
  for (const row of result.frameProbabilities) {
    assert.ok(Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-10);
  }
  assert.equal(result.frameTimesMs[0], 12.5);
  assert.equal(result.requiresHumanReview, true);
  assert.equal(result.inferenceStatus, "REAL_CORPUS_NOT_VERIFIED");
});

test("reproduces DH-49 replicated context at the recording boundaries", async () => {
  const result = await runDh64AcousticPosterior({
    spectrum: spectrum(),
    checkpoint: await checkpoint(),
    featureContract: contract,
    sourceAudioSha256: hash
  });
  assert.equal(result.temporalContext.radius, 1);
  assert.equal(result.temporalContext.frameCount, 3);
  assert.equal(result.frameProbabilities.length, 4);
});

test("rejects a tampered checkpoint payload", async () => {
  const cp = await checkpoint();
  cp.model.bPhone[0] += 0.5;
  await assert.rejects(() => runDh64AcousticPosterior({
    spectrum: spectrum(),
    checkpoint: cp,
    featureContract: contract,
    sourceAudioSha256: hash
  }), /CHECKPOINT_SHA256_MISMATCH/);
});

test("rejects feature-contract and model-shape mismatches", async () => {
  const validCheckpoint = await checkpoint();
  await assert.rejects(() => runDh64AcousticPosterior({
    spectrum: spectrum({ melBins: 40 }),
    checkpoint: validCheckpoint,
    featureContract: contract,
    sourceAudioSha256: hash
  }), /DH42_FEATURE_CONTRACT_MISMATCH/);
  const cp = await checkpoint();
  cp.model.inputDim = 40;
  const bytes = new TextEncoder().encode(JSON.stringify({
    schemaVersion: cp.schemaVersion,
    model: cp.model,
    metrics: cp.metrics,
    splitManifest: cp.splitManifest,
    provenance: cp.provenance,
    limitations: cp.limitations,
    createdBy: cp.createdBy
  }));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  cp.checkpointSha256 = [...new Uint8Array(digest)]
    .map(value => value.toString(16).padStart(2, "0")).join("");
  await assert.rejects(() => runDh64AcousticPosterior({
    spectrum: spectrum(),
    checkpoint: cp,
    featureContract: contract,
    sourceAudioSha256: hash
  }), /MODEL_HIDDEN_LAYER_SHAPE_INVALID/);
});

test("enforces source hash, frame count and inference compute budget", async () => {
  const validCheckpoint = await checkpoint();
  await assert.rejects(() => runDh64AcousticPosterior({
    spectrum: spectrum(),
    checkpoint: validCheckpoint,
    featureContract: contract,
    sourceAudioSha256: "bad"
  }), /SOURCE_AUDIO_SHA256_REQUIRED/);
  const manyFrames = Array.from({ length: 6000 }, (_, i) => ({
    centerMs: i * 10 + 12.5,
    mel: new Array(8).fill(0.1)
  }));
  const bigModel = model();
  bigModel.hiddenSize = 256;
  bigModel.inputDim = 24;
  bigModel.w1 = Array.from({ length: 256 }, () => new Array(24).fill(0.1));
  bigModel.b1 = new Array(256).fill(0);
  bigModel.wPhone = Array.from({ length: 256 }, () => new Array(256).fill(0.1));
  bigModel.phoneCount = 256;
  bigModel.phoneInventory = Array.from({ length: 256 }, (_, i) => "p" + i);
  bigModel.bPhone = new Array(256).fill(0);
  bigModel.wTone = Array.from({ length: 5 }, () => new Array(256).fill(0.1));
  bigModel.bTone = new Array(5).fill(0);
  const payload = {
    schemaVersion: "1.0.0", model: bigModel, metrics: {}, splitManifest: {},
    provenance: {}, limitations: [], createdBy: "AIVAULT_DH48_CPU_TRAINER"
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const cp = { ...payload, checkpointSha256: [...new Uint8Array(digest)]
    .map(value => value.toString(16).padStart(2, "0")).join(""),
    integrity: "SHA256_OF_CANONICAL_PAYLOAD" };
  await assert.rejects(() => runDh64AcousticPosterior({
    spectrum: spectrum({ frames: manyFrames, durationMs: 60000 }),
    checkpoint: cp,
    featureContract: contract,
    sourceAudioSha256: hash
  }), /INFERENCE_COMPUTE_BUDGET_EXCEEDED/);
});
