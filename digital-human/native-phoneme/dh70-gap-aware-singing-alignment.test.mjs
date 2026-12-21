import test from "node:test";
import assert from "node:assert/strict";
import { alignSingingPhonemesWithGaps } from "./dh70-gap-aware-singing-alignment.mjs";

const inventory = ["m", "a", "n"];
const hash = "b".repeat(64);
const durationModel = {
  architecture: "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
  phoneInventory: inventory.slice(),
  statistics: inventory.map((phone, phoneId) => ({
    phone, phoneId, meanLogSeconds: Math.log(0.04),
    varianceLogSeconds: 0.2, unseen: false
  }))
};
function row(phone) { return inventory.map((_, i) => i === phone ? 0.94 : 0.03); }
function input(overrides = {}) {
  return {
    phonemes: [{ symbol: "m", syllableId: "s1" }, { symbol: "a", syllableId: "s1" }, { symbol: "n", syllableId: "s2" }],
    frameProbabilities: [row(0), row(0), row(1), [0.34, 0.33, 0.33], [0.34, 0.33, 0.33], row(2), row(2), row(2)],
    gapPosterior: [0.02, 0.02, 0.02, 0.98, 0.98, 0.02, 0.02, 0.02],
    phoneInventory: inventory,
    durationModel,
    hopMs: 10,
    sourceAudioSha256: hash,
    maxPhoneDurationFrames: 5,
    maxGapFrames: 2,
    ...overrides
  };
}

test("permits an explicit high-scoring gap between known phones", () => {
  const result = alignSingingPhonemesWithGaps(input());
  assert.equal(result.method, "DH70_GAP_AWARE_SINGING_PHONEME_ALIGNMENT");
  assert.equal(result.alignmentStatus, "candidate_requires_human_review");
  assert.equal(result.phonemes.map(x => x.symbol).join(""), "man");
  assert.ok(result.gaps.some(g => g.startFrame >= 3 && g.endFrame <= 5));
  assert.equal(result.ctcBlankTreatedAsSilence, false);
  assert.equal(result.sourceTimelineMutated, false);
});

test("keeps leading and trailing gaps outside the phone sequence", () => {
  const args = input({
    phonemes: [{ symbol: "m" }],
    frameProbabilities: [row(0), row(0), row(0), row(0)],
    gapPosterior: [0.99, 0.99, 0.01, 0.99],
    maxGapFrames: 2,
    maxPhoneDurationFrames: 3
  });
  const result = alignSingingPhonemesWithGaps(args);
  assert.equal(result.phonemes.length, 1);
  assert.ok(result.gaps.length >= 1);
  assert.equal(result.phonemes[0].symbol, "m");
});

test("preserves repeated phones as distinct lyric occurrences", () => {
  const args = input({
    phonemes: [{ symbol: "a", syllableId: "one" }, { symbol: "a", syllableId: "two" }],
    frameProbabilities: Array.from({ length: 6 }, () => row(1)),
    gapPosterior: Array(6).fill(0.01),
    maxPhoneDurationFrames: 4,
    maxGapFrames: 0
  });
  const result = alignSingingPhonemesWithGaps(args);
  assert.deepEqual(result.phonemes.map(x => x.syllableId), ["one", "two"]);
  assert.ok(result.phonemes[0].endFrame <= result.phonemes[1].startFrame);
});

test("rejects invalid gap posterior length and values", () => {
  assert.throws(() => alignSingingPhonemesWithGaps(input({ gapPosterior: [0.1] })),
    /GAP_POSTERIOR_LENGTH_MISMATCH/);
  const bad = input(); bad.gapPosterior[2] = 2;
  assert.throws(() => alignSingingPhonemesWithGaps(bad), /GAP_POSTERIOR_INVALID/);
});

test("rejects source hash, inventory, and duration contract mismatch", () => {
  assert.throws(() => alignSingingPhonemesWithGaps(input({ sourceAudioSha256: "bad" })),
    /SOURCE_AUDIO_SHA256_REQUIRED/);
  assert.throws(() => alignSingingPhonemesWithGaps(input({ phoneInventory: ["x", "y"] })),
    /PHONE_INVENTORY_MISMATCH/);
  assert.throws(() => alignSingingPhonemesWithGaps(input({
    durationModel: { architecture: "wrong" }
  })), /DH51_DURATION_MODEL_REQUIRED/);
});

test("enforces bounded CPU work before dynamic programming", () => {
  assert.throws(() => alignSingingPhonemesWithGaps(input({
    phonemes: Array.from({ length: 240 }, () => ({ symbol: "a" })),
    frameProbabilities: Array.from({ length: 1200 }, () => row(1)),
    gapPosterior: Array(1200).fill(0.1),
    maxPhoneDurationFrames: 120,
    maxGapFrames: 120
  })), /ALIGNMENT_COMPUTE_BUDGET_EXCEEDED/);
});
