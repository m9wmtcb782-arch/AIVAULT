import test from "node:test";
import assert from "node:assert/strict";
import { trainPhoneTransitionModel, decodePhoneSequence } from "./dh50-phone-sequence-decoder.mjs";

function corpus() {
  return Array.from({ length: 6 }, (_, s) => ({
    schemaVersion: "1.0.0", modelTraining: false, audioUploaded: false,
    rightsGate: "PASSED_DECLARATIONS_ONLY", annotationGate: "APPROVED_HUMAN_ANNOTATION",
    sampleId: "sample-" + s, speakerId: "speaker-" + s,
    sourceAudioSha256: s.toString(16) + "b".repeat(63),
    featureSpec: { type: "LOG_MEL", dimension: 8 },
    phoneInventory: ["sil", "n", "i"],
    frames: Array.from({ length: 6 }, (_, i) => ({
      timeMs: i * 10, features: Array.from({ length: 8 }, (_, j) => s + i + j / 10),
      target: { phoneId: i < 3 ? 1 : 2, phone: i < 3 ? "n" : "i", tone: 3 }
    }))
  }));
}

test("fits transition probabilities from training speakers only", () => {
  const model = trainPhoneTransitionModel(corpus(), { split: { seed: 5 } });
  assert.equal(model.architecture, "AIVAULT_DH50_PHONE_BIGRAM_VITERBI_V1");
  assert.equal(model.training.usesTrainingPartitionOnly, true);
  assert.equal(model.training.speakers.length, 4);
  assert.equal(model.transitionProbabilities.length, 3);
  for (const row of model.transitionProbabilities) {
    assert.ok(Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  }
});

test("Viterbi decodes a sequence using acoustic emissions and transition priors", () => {
  const model = trainPhoneTransitionModel(corpus(), { split: { seed: 5 } });
  const decoded = decodePhoneSequence([
    [0.05, 0.90, 0.05],
    [0.10, 0.55, 0.35],
    [0.05, 0.10, 0.85],
    [0.05, 0.10, 0.85]
  ], model);
  assert.equal(decoded.frameCount, 4);
  assert.equal(decoded.phones.length, 4);
  assert.ok(decoded.phones.every(phone => model.phoneInventory.includes(phone)));
  assert.equal(decoded.modelInference, true);
});

test("rejects invalid emissions and malformed transition model", () => {
  const model = trainPhoneTransitionModel(corpus());
  assert.throws(() => decodePhoneSequence([], model), /EMISSION_SEQUENCE_REQUIRED/);
  assert.throws(() => decodePhoneSequence([[0.2, -0.1, 0.9]], model), /EMISSION_ROW_INVALID/);
  assert.throws(() => decodePhoneSequence([[0, 0, 0]], model), /EMISSION_ROW_ZERO/);
  assert.throws(() => decodePhoneSequence([[1, 0, 0]], {}), /DH50_TRANSITION_MODEL_REQUIRED/);
});

test("rejects invalid smoothing and malformed training labels", () => {
  assert.throws(() => trainPhoneTransitionModel(corpus(), { smoothing: 0 }), /SMOOTHING_INVALID/);
  const bad = corpus(); bad[0].frames[0].target.phoneId = 99;
  assert.throws(() => trainPhoneTransitionModel(bad), /PHONE_TARGET_INVALID/);
});

test("transition model is deterministic for the same corpus and split seed", () => {
  const data = corpus();
  const a = trainPhoneTransitionModel(data, { split: { seed: 44 } });
  const b = trainPhoneTransitionModel(data, { split: { seed: 44 } });
  assert.deepEqual(a, b);
});
