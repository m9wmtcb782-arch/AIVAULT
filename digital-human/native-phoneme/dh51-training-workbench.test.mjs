import test from "node:test";
import assert from "node:assert/strict";
import { mapDH51AudioFiles, summarizeDH51TrainingResult } from "./dh51-training-workbench.mjs";

const manifest = { samples: [
  { sampleId: "sample-001" }, { sampleId: "sample-002" }, { sampleId: "sample-003" }, { sampleId: "sample-004" }
] };
const file = name => ({ name });

test("maps files by exact sample ID and reports missing files", () => {
  const result = mapDH51AudioFiles(manifest, [
    file("sample-001.wav"), file("sample-003.m4a"), file("sample-004.mp3"), file("extra.wav")
  ]);
  assert.equal(result.ready, true);
  assert.deepEqual(Object.keys(result.filesBySampleId).sort(), ["sample-001", "sample-003", "sample-004"]);
  assert.deepEqual(result.missingSampleIds, ["sample-002"]);
  assert.deepEqual(result.unknownFiles, [{ name: "extra.wav", reason: "FILENAME_MUST_MATCH_SAMPLE_ID" }]);
});

test("rejects duplicate sample IDs in the selected file list", () => {
  const result = mapDH51AudioFiles(manifest, [
    file("sample-001.wav"), file("sample-001.m4a"), file("sample-002.wav"), file("sample-003.wav")
  ]);
  assert.equal(result.ready, false);
  assert.deepEqual(result.duplicateSampleIds, ["sample-001"]);
});

test("does not claim readiness with fewer than three matched files", () => {
  const result = mapDH51AudioFiles(manifest, [file("sample-001.wav"), file("sample-002.wav")]);
  assert.equal(result.ready, false);
});

test("summarizes speaker-disjoint training metrics without rewriting them", () => {
  const metrics = { frames: 10, accuracy: 0.7, macroF1: 0.6 };
  const result = summarizeDH51TrainingResult({
    status: "CPU_TRAINED_IN_MEMORY_REQUIRES_REAL_CORPUS_EVALUATION",
    model: { labels: ["a", "i"], training: { trainingStatus: "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW" } },
    history: [{ epoch: 1 }],
    split: {
      trainSampleIds: ["a"], validationSampleIds: ["b"], testSampleIds: ["c"],
      speakerIds: { train: ["s1"], validation: ["s2"], test: ["s3"] }
    },
    validationMetrics: metrics, testMetrics: metrics
  });
  assert.equal(result.sampleCount, 3);
  assert.equal(result.testMetrics, metrics);
  assert.equal(result.checkpointReady, true);
});
