import test from "node:test";
import assert from "node:assert/strict";
import { runDh72GapAwareSingingAlignment } from "./dh72-gap-aware-alignment-pipeline.mjs";

const inventory = ["m", "a", "n"];
const hash = "d".repeat(64);
const durationModel = {
  architecture: "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
  phoneInventory: inventory.slice(),
  statistics: inventory.map((phone, phoneId) => ({
    phone, phoneId, meanLogSeconds: Math.log(0.02),
    varianceLogSeconds: 0.2, unseen: false
  }))
};
function phoneRow(id) { return inventory.map((_, i) => i === id ? 0.94 : 0.03); }
function input(overrides = {}) {
  const levels = [0.25, 0.24, 0.23, 0.22, 0.001, 0.001, 0.24, 0.23];
  const frames = levels.map((rms, i) => ({
    rms,
    spectralFlux: i === 4 || i === 5 ? 0.001 : 0.2,
    spectralCentroidHz: 1200,
    voiced: !(i === 4 || i === 5),
    centerMs: i * 10 + 12.5
  }));
  return {
    spectrum: {
      method: "CPU_STFT_MEL_AUTOCORRELATION",
      durationMs: 80,
      hopMs: 10,
      frames
    },
    frameProbabilities: [
      phoneRow(0), phoneRow(0), phoneRow(1), phoneRow(1),
      [0.34, 0.33, 0.33], [0.34, 0.33, 0.33],
      phoneRow(2), phoneRow(2)
    ],
    phonemes: [
      { symbol: "m", syllableId: "s1" },
      { symbol: "a", syllableId: "s1" },
      { symbol: "n", syllableId: "s2" }
    ],
    phoneInventory: inventory,
    durationModel,
    sourceAudioSha256: hash,
    ...overrides
  };
}

test("connects DH-71 gap scores to DH-70 alignment", () => {
  const result = runDh72GapAwareSingingAlignment(input());
  assert.equal(result.method, "DH72_DH71_DH70_GAP_AWARE_SINGING_ALIGNMENT_PIPELINE");
  assert.equal(result.gapCandidates.gapPosterior.length, 8);
  assert.equal(result.alignment.phonemes.map(x => x.symbol).join(""), "man");
  assert.ok(result.alignment.gaps.length >= 1);
  assert.equal(result.pipelineStatus, "CANDIDATE_REQUIRES_HUMAN_REVIEW");
  assert.equal(result.modelInference, false);
});

test("rejects a mismatched acoustic posterior frame count", () => {
  assert.throws(() => runDh72GapAwareSingingAlignment(input({
    frameProbabilities: [phoneRow(0)]
  })), /ACOUSTIC_POSTERIOR_FRAME_COUNT_MISMATCH/);
});

test("rejects a mismatched frame hop", () => {
  assert.throws(() => runDh72GapAwareSingingAlignment(input({ hopMs: 20 })),
    /FRAME_HOP_MISMATCH/);
});

test("rejects missing source hash and invalid spectrum", () => {
  assert.throws(() => runDh72GapAwareSingingAlignment(input({ sourceAudioSha256: "bad" })),
    /SOURCE_AUDIO_SHA256_REQUIRED/);
  assert.throws(() => runDh72GapAwareSingingAlignment(input({ spectrum: {} })),
    /DH42_SPECTRUM_REQUIRED/);
});

test("preserves source hash and does not mutate caller input", () => {
  const args = input();
  const original = JSON.stringify(args);
  const result = runDh72GapAwareSingingAlignment(args);
  assert.equal(result.sourceAudioSha256, hash);
  assert.equal(JSON.stringify(args), original);
  assert.equal(result.sourceTimelineMutated, false);
});

test("does not silently accept incompatible duration models", () => {
  assert.throws(() => runDh72GapAwareSingingAlignment(input({
    durationModel: { architecture: "wrong" }
  })), /DH51_DURATION_MODEL_REQUIRED/);
});
