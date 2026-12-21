import test from "node:test";
import assert from "node:assert/strict";
import { trainPhoneDurationModel, decodePhoneSegments } from "./dh51-phone-duration-model.mjs";
import { trainPhoneTransitionModel } from "./dh50-phone-sequence-decoder.mjs";

function corpus() {
  return Array.from({ length: 6 }, (_, s) => ({
    schemaVersion: "1.0.0", modelTraining: false, audioUploaded: false,
    rightsGate: "PASSED_DECLARATIONS_ONLY", annotationGate: "APPROVED_HUMAN_ANNOTATION",
    sampleId: "sample-" + s, speakerId: "speaker-" + s,
    sourceAudioSha256: s.toString(16) + "c".repeat(63),
    featureSpec: { type: "LOG_MEL", dimension: 8, melBins: 8, hopMs: 10 },
    phoneInventory: ["sil", "n", "i"],
    frames: Array.from({ length: 12 }, (_, i) => ({
      timeMs: i * 10,
      features: Array.from({ length: 8 }, (_, j) => s + i + j / 10),
      target: { phoneId: i < 3 ? 0 : i < 7 ? 1 : 2, phone: i < 3 ? "sil" : i < 7 ? "n" : "i", tone: 3 }
    }))
  }));
}
test("trains duration statistics from speaker training partition only", () => {
  const model = trainPhoneDurationModel(corpus(), { split: { seed: 5 } });
  assert.equal(model.architecture, "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1");
  assert.equal(model.training.usesTrainingPartitionOnly, true);
  assert.equal(model.training.speakers.length, 4);
  assert.ok(model.statistics[0].observedRuns > 0);
});
test("semi-Markov decoder returns contiguous non-overlapping phone segments", () => {
  const data = corpus();
  const transitions = trainPhoneTransitionModel(data, { split: { seed: 5 } });
  const durations = trainPhoneDurationModel(data, { split: { seed: 5 } });
  const emissions = Array.from({ length: 12 }, (_, i) =>
    i < 3 ? [0.9, 0.05, 0.05] : i < 7 ? [0.05, 0.9, 0.05] : [0.05, 0.05, 0.9]);
  const decoded = decodePhoneSegments(emissions, transitions, durations, { hopMs: 10, maxDurationFrames: 12 });
  assert.ok(decoded.segments.length >= 1);
  assert.equal(decoded.segments[0].startFrame, 0);
  assert.equal(decoded.segments.at(-1).endFrame, 12);
  for (let i = 1; i < decoded.segments.length; i++) {
    assert.equal(decoded.segments[i - 1].endFrame, decoded.segments[i].startFrame);
    assert.notEqual(decoded.segments[i - 1].phoneId, decoded.segments[i].phoneId);
  }
});
test("splits runs at timestamp gaps instead of joining unlabeled intervals", () => {
  const data = corpus(); data[0].frames.slice(5).forEach((frame, index) => { frame.timeMs = (index + 5) * 10 + 50; });
  const model = trainPhoneDurationModel(data);
  assert.ok(model.training.observedRuns >= 2);
});
test("rejects invalid frame hop, inventory, and emission probabilities", () => {
  const data = corpus(), transitions = trainPhoneTransitionModel(data), durations = trainPhoneDurationModel(data);
  assert.throws(() => decodePhoneSegments([[1, 0, 0]], transitions, durations, { hopMs: 0 }), /FRAME_HOP_INVALID/);
  const mismatch = { ...durations, phoneInventory: ["x", "y", "z"] };
  assert.throws(() => decodePhoneSegments([[1, 0, 0]], transitions, mismatch), /PHONE_INVENTORY_MISMATCH/);
  assert.throws(() => decodePhoneSegments([[1, -1, 0]], transitions, durations), /EMISSION_ROW_INVALID/);
});
test("rejects missing duration evidence and invalid training annotations", () => {
  assert.throws(() => trainPhoneDurationModel(corpus(), { maxDurationFrames: 0 }), /MAX_DURATION_INVALID/);
  const data = corpus(); data[0].featureSpec.hopMs = undefined;
  assert.throws(() => trainPhoneDurationModel(data), /FRAME_HOP_REQUIRED/);
});
