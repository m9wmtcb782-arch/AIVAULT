import test from "node:test";
import assert from "node:assert/strict";
import { trainPhoneTransitionModel, decodePhoneSequence } from "./dh50-phoneme-sequence-decoder.mjs";

function corpus() {
  return Array.from({ length: 6 }, (_, i) => ({
    sampleId: "dh50-sample-" + i,
    speakerId: "speaker-" + i,
    phoneInventory: ["sil", "n", "i"],
    frames: Array.from({ length: 5 }, (_, j) => ({
      target: { phoneId: [0, 1, 1, 2, 0][(j + (i % 2)) % 5] }
    }))
  }));
}
const splitManifest = {
  leakageChecked: true,
  speakers: { train: ["speaker-0", "speaker-1", "speaker-2", "speaker-3"] }
};

test("estimates transition probabilities only from training speakers", () => {
  const model = trainPhoneTransitionModel(corpus(), { splitManifest });
  assert.equal(model.sequenceCount, 4);
  assert.equal(model.trainingSampleIds.length, 4);
  assert.equal(model.transitionObservations, 16);
  assert.equal(model.provenance.speakerDisjoint, true);
  for (const row of model.transitionProbabilities) {
    assert.ok(Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  }
});

test("Viterbi selects a globally coherent path rather than greedy frame labels", () => {
  const model = {
    architecture: "AIVAULT_DH50_FIRST_ORDER_MARKOV_VITERBI_V1",
    phoneInventory: ["A", "B"],
    initialProbabilities: [0.99, 0.01],
    transitionProbabilities: [[0.8, 0.2], [0.2, 0.8]]
  };
  const emissions = [[0.9, 0.1], [0.45, 0.55], [0.1, 0.9]];
  const result = decodePhoneSequence(emissions, model);
  assert.deepEqual(result.phones, ["A", "A", "B"]);
  assert.equal(result.frameCount, 3);
  assert.equal(result.decoder, "VITERBI_FIRST_ORDER_MARKOV");
});

test("rejects validation/test speaker leakage in transition training manifest", () => {
  const invalid = { leakageChecked: false, speakers: { train: ["speaker-0"] } };
  assert.throws(() => trainPhoneTransitionModel(corpus(), { splitManifest: invalid }),
    /VERIFIED_TRAIN_SPEAKER_SPLIT_REQUIRED/);
});

test("rejects invalid emission dimensions and zero probability mass", () => {
  const model = {
    architecture: "AIVAULT_DH50_FIRST_ORDER_MARKOV_VITERBI_V1",
    phoneInventory: ["A", "B"],
    initialProbabilities: [0.5, 0.5],
    transitionProbabilities: [[0.5, 0.5], [0.5, 0.5]]
  };
  assert.throws(() => decodePhoneSequence([[0, 0]], model), /EMISSION_ROW_ZERO_MASS/);
  assert.throws(() => decodePhoneSequence([[1]], model), /EMISSION_ROW_INVALID/);
});

test("rejects malformed phone labels and mismatched inventories", () => {
  const data = corpus();
  data[0].frames[0].target.phoneId = 9;
  assert.throws(() => trainPhoneTransitionModel(data, { splitManifest }), /PHONE_TARGET_INVALID/);
  const other = corpus();
  other[1].phoneInventory = ["sil", "n"];
  assert.throws(() => trainPhoneTransitionModel(other, { splitManifest }), /PHONE_INVENTORY_MISMATCH/);
});
