import test from "node:test";
import assert from "node:assert/strict";
import { alignSingingPhonemes } from "./dh74-singing-forced-aligner.mjs";

const inventory = ["sil", "m", "a", "n"];
const hash = "a".repeat(64);
function durationModel() {
  return {
    architecture: "AIVAULT_DH83_LOGNORMAL_PHONE_DURATION_V1",
    phoneInventory: inventory.slice(),
    statistics: inventory.map((phoneId, i) => ({
      phoneId: i,
      phone: inventory[i],
      meanLogSeconds: Math.log(0.04),
      varianceLogSeconds: 0.15,
      unseen: false
    }))
  };
}
function emissions(path) {
  return path.map(expected => inventory.map((_, i) => i === expected ? 0.94 : 0.02));
}
function input(overrides = {}) {
  const path = [0,0,0,0, 1,1,1,1, 2,2,2,2, 3,3,3,3];
  return {
    phonemes: [
      { symbol: "sil", syllableId: "s0" },
      { symbol: "m", syllableId: "s1", text: "媽", tone: 1 },
      { symbol: "a", syllableId: "s1", text: "媽", tone: 1 },
      { symbol: "n", syllableId: "s2", text: "難", tone: 2 }
    ],
    frameProbabilities: emissions(path),
    phoneInventory: inventory,
    durationModel: durationModel(),
    hopMs: 10,
    sourceAudioSha256: hash,
    maxDurationFrames: 8,
    ...overrides
  };
}

test("aligns a known phoneme sequence monotonically over frame posteriors", () => {
  const result = alignSingingPhonemes(input());
  assert.equal(result.method, "DH74_MONOTONIC_DURATION_CONSTRAINED_SINGING_ALIGNMENT");
  assert.equal(result.alignmentStatus, "candidate_requires_human_review");
  assert.equal(result.phonemes.length, 4);
  assert.equal(result.phonemes[0].startFrame, 0);
  assert.equal(result.phonemes.at(-1).endFrame, 16);
  for (let i = 1; i < result.phonemes.length; i++) {
    assert.equal(result.phonemes[i - 1].endFrame, result.phonemes[i].startFrame);
  }
  assert.equal(result.phonemes[1].symbol, "m");
  assert.equal(result.phonemes[1].text, "媽");
  assert.equal(result.sourceTimelineMutated, false);
});

test("preserves repeated phoneme symbols as distinct ordered occurrences", () => {
  const args = input({
    phonemes: [
      { symbol: "a", syllableId: "s1" },
      { symbol: "a", syllableId: "s2" }
    ],
    frameProbabilities: emissions([2,2,2,2,2,2,2,2]),
    maxDurationFrames: 6
  });
  const result = alignSingingPhonemes(args);
  assert.equal(result.phonemes.length, 2);
  assert.equal(result.phonemes[0].symbol, "a");
  assert.equal(result.phonemes[1].symbol, "a");
  assert.ok(result.phonemes[0].endFrame <= result.phonemes[1].startFrame);
});

test("marks unseen phone duration priors for review", () => {
  const model = durationModel();
  model.statistics[2].unseen = true;
  const result = alignSingingPhonemes(input({ durationModel: model }));
  assert.ok(result.warnings.includes("ONE_OR_MORE_PHONES_HAVE_UNSEEN_DURATION_STATISTICS"));
  assert.equal(result.phonemes[2].durationEvidence, "UNSEEN_PHONE_FALLBACK");
});

test("rejects inventory, source hash, posterior, and duration contract mismatches", () => {
  assert.throws(() => alignSingingPhonemes(input({ sourceAudioSha256: "bad" })),
    /SOURCE_AUDIO_SHA256_REQUIRED/);
  assert.throws(() => alignSingingPhonemes(input({ phoneInventory: ["x", "y"] })),
    /PHONE_INVENTORY_MISMATCH/);
  assert.throws(() => alignSingingPhonemes(input({ frameProbabilities: [[0,0,0,0], ...emissions([0,1,2])] })),
    /FRAME_POSTERIOR_ROW_ZERO/);
  assert.throws(() => alignSingingPhonemes(input({ durationModel: { architecture: "wrong" } })),
    /DH83_DURATION_MODEL_REQUIRED/);
});

test("rejects a sequence that cannot cover the supplied frame count", () => {
  assert.throws(() => alignSingingPhonemes(input({
    phonemes: [{ symbol: "a" }],
    frameProbabilities: emissions([2,2,2,2,2,2,2,2,2,2]),
    maxDurationFrames: 2
  })), /NO_VALID_MONOTONIC_ALIGNMENT/);
});

test("enforces a bounded CPU search budget for mobile-sized workloads", () => {
  const longFrames = Array.from({ length: 1200 }, () => [0.25, 0.25, 0.25, 0.25]);
  const longSequence = Array.from({ length: 240 }, () => ({ symbol: "a" }));
  assert.throws(() => alignSingingPhonemes(input({
    phonemes: longSequence,
    frameProbabilities: longFrames,
    maxDurationFrames: 120
  })), /ALIGNMENT_COMPUTE_BUDGET_EXCEEDED/);
});
