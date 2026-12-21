import test from "node:test";
import assert from "node:assert/strict";
import { trainSingingDurationAdapter, adaptDurationModelForSinging } from "./dh52-singing-duration-adapter.mjs";

function corpus() {
  return Array.from({ length: 6 }, (_, s) => ({
    schemaVersion: "1.0.0", modelTraining: false, audioUploaded: false,
    rightsGate: "PASSED_DECLARATIONS_ONLY", annotationGate: "APPROVED_HUMAN_ANNOTATION",
    sampleId: "sing-" + s, speakerId: "speaker-" + s, recordingMode: "singing",
    sourceAudioSha256: s.toString(16) + "d".repeat(63),
    featureSpec: { type: "LOG_MEL", dimension: 8, melBins: 8, hopMs: 10 },
    phoneInventory: ["sil", "n", "a"],
    frames: Array.from({ length: 8 }, (_, i) => ({
      timeMs: i * 10, features: Array.from({ length: 8 }, (_, j) => s + i + j / 10),
      target: { phoneId: i < 2 ? 0 : i < 4 ? 1 : 2, phone: i < 2 ? "sil" : i < 4 ? "n" : "a", tone: 3 }
    }))
  }));
}
function annotations(data) {
  return data.map((sample, i) => ({
    sampleId: sample.sampleId, speakerId: sample.speakerId, status: "approved",
    rightsGate: "PASSED_DECLARATIONS_ONLY", annotatorId: "annotator-" + i,
    reviewerId: "reviewer-" + i, reviewedOn: "2026-12-20",
    eventType: "sustain", phoneId: 2, startMs: 40, endMs: 1040,
    beatIntervalMs: 500, confidence: 0.95
  }));
}
test("trains beat-normalized sustain duration only from training speakers", () => {
  const data = corpus();
  const model = trainSingingDurationAdapter(data, annotations(data), { split: { seed: 5 } });
  assert.equal(model.architecture, "AIVAULT_DH52_SINGING_DURATION_ADAPTER_V1");
  assert.equal(model.training.speakers.length, 4);
  assert.equal(model.training.usesTrainingPartitionOnly, true);
  assert.equal(model.durationStats["sustain:2"].observations, 4);
});
test("adapts only explicitly annotated phones and keeps unannotated priors", () => {
  const data = corpus(), adapter = trainSingingDurationAdapter(data, annotations(data), { split: { seed: 5 } });
  const base = {
    architecture: "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
    phoneInventory: ["sil", "n", "a"],
    statistics: [0, 1, 2].map(phoneId => ({ phoneId, meanLogSeconds: -2, varianceLogSeconds: 0.1 }))
  };
  const adapted = adaptDurationModelForSinging(base, adapter, { beatIntervalMs: 500, eventType: "sustain" });
  assert.equal(adapted.statistics[2].singingAdapted, true);
  assert.equal(adapted.statistics[0].meanLogSeconds, base.statistics[0].meanLogSeconds);
  assert.equal(adapted.singingAdaptation.appliedPhoneIds.length, 1);
});
test("keeps vibrato and breath as expression metadata, not duration changes", () => {
  const data = corpus(), events = annotations(data).slice(0, 4);
  events.push({ ...events[0], startMs: 20, endMs: 60, eventType: "vibrato", phoneId: 2 });
  events.push({ ...events[1], startMs: 0, endMs: 100, eventType: "breath", phoneId: null });
  const model = trainSingingDurationAdapter(data, events, { split: { seed: 5 } });
  assert.equal(model.expressionEvents.vibrato.length, 1);
  assert.equal(model.expressionEvents.breath.length, 1);
});
test("rejects unapproved, mismatched, and invalid beat annotations", () => {
  const data = corpus(), events = annotations(data);
  const unapproved = events.map(x => ({ ...x, status: "pending" }));
  assert.throws(() => trainSingingDurationAdapter(data, unapproved), /PERFORMANCE_ANNOTATION_NOT_APPROVED/);
  const wrongSpeaker = events.map(x => ({ ...x, speakerId: "other" }));
  assert.throws(() => trainSingingDurationAdapter(data, wrongSpeaker), /ANNOTATION_SPEAKER_MISMATCH/);
  const noBeat = events.map(x => ({ ...x, beatIntervalMs: 0 }));
  assert.throws(() => trainSingingDurationAdapter(data, noBeat), /BEAT_INTERVAL_REQUIRED/);
});
test("rejects adaptation for unsupported event types and invalid tempo", () => {
  const data = corpus(), adapter = trainSingingDurationAdapter(data, annotations(data));
  const base = { architecture: "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
    phoneInventory: ["sil", "n", "a"], statistics: [0, 1, 2].map(phoneId => ({ phoneId, meanLogSeconds: -2, varianceLogSeconds: 0.1 })) };
  assert.throws(() => adaptDurationModelForSinging(base, adapter, { beatIntervalMs: 0 }), /BEAT_INTERVAL_INVALID/);
  assert.throws(() => adaptDurationModelForSinging(base, adapter, { beatIntervalMs: 500, eventType: "vibrato" }), /DURATION_EVENT_TYPE_INVALID/);
});
