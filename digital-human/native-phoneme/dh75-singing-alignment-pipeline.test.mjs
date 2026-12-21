import test from "node:test";
import assert from "node:assert/strict";
import { runDh64SingingAlignment } from "./dh75-singing-alignment-pipeline.mjs";

test("requires a known phoneme sequence and DH-51 duration model", async () => {
  await assert.rejects(() => runDh64SingingAlignment({ phonemes: [] }),
    /KNOWN_PHONEME_SEQUENCE_REQUIRED/);
  await assert.rejects(() => runDh64SingingAlignment({
    phonemes: [{ symbol: "a" }],
    durationModel: {}
  }), /DH51_DURATION_MODEL_REQUIRED/);
});

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

test("connects DH-48 posteriors to DH-74 for a supplied phoneme sequence", async () => {
  const phoneInventory = ["a", "m"];
  const model = {
    architecture: "AIVAULT_DH48_FRAME_MLP_V1",
    inputDim: 24,
    hiddenSize: 4,
    phoneCount: 2,
    w1: Array.from({ length: 4 }, (_, i) =>
      Array.from({ length: 24 }, (_, j) => (i + 1) * (j + 1) * 0.001)),
    b1: [0.1, 0.2, 0.3, 0.4],
    wPhone: [[0.2, 0.1, 0.1, 0.1], [0.1, 0.3, 0.1, 0.1]],
    bPhone: [0.1, 0.2],
    wTone: Array.from({ length: 5 }, (_, i) => [0.1 + i * 0.01, 0.2, 0.3, 0.4]),
    bTone: [0, 0.1, 0.2, 0.3, 0.4],
    phoneInventory,
    normalization: { mean: new Array(24).fill(0), scale: new Array(24).fill(1) },
    trainedEpochs: 1,
    trainingSeed: 4801
  };
  const payload = {
    schemaVersion: "1.0.0",
    model,
    metrics: {},
    splitManifest: {},
    provenance: { realCorpusVerified: false },
    limitations: [],
    createdBy: "AIVAULT_DH48_CPU_TRAINER"
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const checkpointSha256 = [...new Uint8Array(digest)]
    .map(value => value.toString(16).padStart(2, "0")).join("");
  const checkpoint = {
    ...payload,
    checkpointSha256,
    integrity: "SHA256_OF_CANONICAL_PAYLOAD"
  };
  const spectrum = {
    method: "CPU_STFT_MEL_AUTOCORRELATION",
    sampleRate: 16000,
    frameMs: 25,
    hopMs: 10,
    melBins: 8,
    durationMs: 55,
    frames: Array.from({ length: 4 }, (_, i) => ({
      centerMs: 12.5 + i * 10,
      mel: new Array(8).fill(0.1 + i * 0.1)
    }))
  };
  const durationModel = {
    architecture: "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
    phoneInventory,
    statistics: phoneInventory.map((phone, phoneId) => ({
      phoneId,
      phone,
      meanLogSeconds: Math.log(0.02),
      varianceLogSeconds: 0.2,
      unseen: false
    })),
    maxDurationFrames: 10
  };
  const result = await runDh64SingingAlignment({
    spectrum,
    checkpoint,
    featureContract: {
      baseMelBins: 8,
      contextRadius: 1,
      edgeMode: "replicate",
      frameMs: 25,
      hopMs: 10,
      sampleRate: 16000
    },
    sourceAudioSha256: "c".repeat(64),
    phonemes: [{ symbol: "a", syllableId: "s1" }, { symbol: "m", syllableId: "s2" }],
    durationModel
  });
  assert.equal(result.method, "DH75_DH74_OWNED_SINGING_ALIGNMENT_PIPELINE");
  assert.equal(result.alignment.phonemes.length, 2);
  assert.equal(result.alignment.alignmentStatus, "candidate_requires_human_review");
  assert.equal(result.alignment.durationMs, 55);
  assert.equal(result.alignment.phonemes[0].startMs, 0);
  assert.equal(result.alignment.phonemes.at(-1).endMs, 55);
  assert.ok(result.alignment.phonemes.every(item => item.durationMs > 0));
  assert.equal(result.automaticLyricRecognition, false);
});
