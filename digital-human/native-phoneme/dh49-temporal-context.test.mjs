import test from "node:test";
import assert from "node:assert/strict";
import { buildTemporalContextSamples } from "./dh49-temporal-context.mjs";
import { trainCpuPhonemeModel } from "./dh48-cpu-phoneme-trainer.mjs";

function samples(count = 3, frameCount = 5) {
  return Array.from({ length: count }, (_, s) => ({
    schemaVersion: "1.0.0",
    modelTraining: false,
    audioUploaded: false,
    rightsGate: "PASSED_DECLARATIONS_ONLY",
    annotationGate: "APPROVED_HUMAN_ANNOTATION",
    sampleId: "sample-" + s,
    speakerId: "speaker-" + s,
    sourceAudioSha256: String(s).padStart(1, "0") + "a".repeat(63),
    featureSpec: { type: "LOG_MEL", dimension: 8, melBins: 8, frameMs: 25, hopMs: 10, sampleRate: 16000 },
    phoneInventory: ["sil", "n", "i"],
    frames: Array.from({ length: frameCount }, (_, i) => ({
      timeMs: i * 10,
      features: Array.from({ length: 8 }, (_, j) => s * 100 + i * 10 + j),
      target: { phoneId: i % 3, phone: ["sil", "n", "i"][i % 3], tone: i % 5 + 1 }
    }))
  }));
}

test("builds fixed-width context windows and retains center-frame targets", () => {
  const out = buildTemporalContextSamples(samples(), { radius: 2 });
  assert.equal(out[0].featureSpec.dimension, 40);
  assert.equal(out[0].featureSpec.contextFrameCount, 5);
  assert.equal(out[0].frames[2].features.length, 40);
  assert.deepEqual(out[0].frames[2].target, samples()[0].frames[2].target);
  assert.equal(out[0].frames[2].features[16], 20);
});

test("replicate edge mode pads from the same recording", () => {
  const out = buildTemporalContextSamples(samples(3, 2), { radius: 1 });
  assert.deepEqual(out[0].frames[0].features.slice(0, 8), out[0].frames[0].features.slice(8, 16));
  assert.equal(out[0].temporalContext.crossesRecordingBoundary, false);
});

test("zero edge mode pads with zeros", () => {
  const out = buildTemporalContextSamples(samples(3, 2), { radius: 1, edgeMode: "zero" });
  assert.deepEqual(out[0].frames[0].features.slice(0, 8), new Array(8).fill(0));
});

test("rejects invalid radius, timestamps, and feature vectors", () => {
  assert.throws(() => buildTemporalContextSamples(samples(), { radius: 0 }), /CONTEXT_RADIUS_INVALID/);
  const badTime = samples(); badTime[0].frames[1].timeMs = 0;
  assert.throws(() => buildTemporalContextSamples(badTime), /FRAME_TIMESTAMPS_NOT_STRICTLY_INCREASING/);
  const badFeature = samples(); badFeature[0].frames[0].features.pop();
  assert.throws(() => buildTemporalContextSamples(badFeature), /FEATURE_VECTOR_INVALID/);
});

test("rejects duplicate sample IDs and invalid training gates", () => {
  const duplicate = samples(); duplicate[1].sampleId = duplicate[0].sampleId;
  assert.throws(() => buildTemporalContextSamples(duplicate), /DUPLICATE_SAMPLE_ID/);
  const denied = samples(); denied[0].rightsGate = "BLOCKED";
  assert.throws(() => buildTemporalContextSamples(denied), /TRAINING_GATES_NOT_PASSED/);
});

test("never combines frames across two different recordings", () => {
  const input = samples(3, 2);
  const out = buildTemporalContextSamples(input, { radius: 1 });
  assert.ok(out[0].frames.every(frame => frame.features.every(value => value < 100)));
  assert.ok(out[1].frames.every(frame => frame.features.every(value => value >= 100 && value < 200)));
});

test("DH-49 context output is accepted by the DH-48 CPU trainer", () => {
  const contextual = buildTemporalContextSamples(samples(3, 4), { radius: 1 });
  const result = trainCpuPhonemeModel(contextual, { epochs: 1, hiddenSize: 4, seed: 49 });
  assert.equal(result.model.inputDim, 24);
  assert.equal(contextual[0].featureSpec.melBins, 24);
  assert.equal(contextual[0].featureSpec.baseMelBins, 8);
  assert.equal(contextual[0].featureSpec.hopMs, 10);
  assert.equal(result.model.architecture, "AIVAULT_DH48_FRAME_MLP_V1");
  assert.equal(result.modelTraining, true);
});
