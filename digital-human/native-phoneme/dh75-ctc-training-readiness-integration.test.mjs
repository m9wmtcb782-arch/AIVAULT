import test from "node:test";
import assert from "node:assert/strict";
import {
  createDh75ExpectedSplitManifest,
  trainDh75ReadyCtcModel
} from "./dh75-ctc-training-readiness-integration.mjs";

function corpus({ speakers = 14, recordingsPerSpeaker = 2 } = {}) {
  const samples = [];
  for (let speaker = 0; speaker < speakers; speaker++) {
    for (let recording = 0; recording < recordingsPerSpeaker; recording++) {
      const id = "s" + speaker + "-r" + recording;
      samples.push({
        schemaVersion: "1.0.0",
        sampleId: id,
        speakerId: "s" + speaker,
        sourceAudioSha256: (speaker * 100 + recording + 1).toString(16).padStart(64, "0"),
        rightsGate: "PASSED_DECLARATIONS_ONLY",
        annotationGate: "APPROVED_HUMAN_ANNOTATION",
        modelTraining: false,
        audioUploaded: false,
        featureSpec: { type: "LOG_MEL", dimension: 8, melBins: 8 },
        phoneInventory: ["a", "m"],
        targetPhones: ["a"],
        frames: Array.from({ length: 4 }, (_, frame) => ({
          features: Array.from({ length: 8 }, (_, index) =>
            speaker * 0.1 + recording * 0.01 + frame * 0.001 + index * 0.0001)
        }))
      });
    }
  }
  return samples;
}

test("DH-75 blocks before training when speaker diversity is insufficient", () => {
  const result = trainDh75ReadyCtcModel({
    samples: corpus({ speakers: 3, recordingsPerSpeaker: 2 }),
    readinessPolicy: { minSpeakersPerPartition: 2, minSamplesPerSpeaker: 2 }
  });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.modelTraining, false);
  assert.equal(result.readiness.status, "BLOCKED");
  assert.equal(result.readiness.failures.some(item =>
    item.code === "INSUFFICIENT_SPEAKERS"), true);
});

test("DH-75 runs DH-65 only after the exact deterministic split passes DH-74", () => {
  const samples = corpus();
  const expected = createDh75ExpectedSplitManifest(samples);
  const result = trainDh75ReadyCtcModel({
    samples,
    options: { epochs: 1, hiddenSize: 4 },
    readinessPolicy: { minSpeakersPerPartition: 2, minSamplesPerSpeaker: 2 }
  });
  assert.equal(result.status, "EXPERIMENTAL_TRAINING_COMPLETED");
  assert.equal(result.modelTraining, true);
  assert.deepEqual(result.splitManifest.speakers, expected.speakers);
  assert.deepEqual(result.splitManifest.sampleIds, expected.sampleIds);
  assert.equal(result.provenance.readinessStatus,
    "READY_FOR_EXPERIMENTAL_TRAINING_ONLY");
  assert.equal(result.provenance.realCorpusVerified, false);
  assert.equal(result.deployment, false);
});

test("DH-75 preserves sample IDs and source audio hashes in split provenance", () => {
  const samples = corpus();
  const result = trainDh75ReadyCtcModel({
    samples,
    options: { epochs: 1, hiddenSize: 4 },
    readinessPolicy: { minSpeakersPerPartition: 2, minSamplesPerSpeaker: 2 }
  });
  const allIds = Object.values(result.splitManifest.sampleIds).flat().sort();
  assert.deepEqual(allIds, samples.map(item => item.sampleId).sort());
  assert.deepEqual(
    result.provenance.sourceAudioHashes.sort(),
    samples.map(item => item.sourceAudioSha256).sort()
  );
});

test("DH-75 blocks declaration or annotation failures", () => {
  const samples = corpus();
  samples[0].rightsGate = "NOT_VERIFIED";
  const result = trainDh75ReadyCtcModel({
    samples,
    readinessPolicy: { minSpeakersPerPartition: 2, minSamplesPerSpeaker: 2 }
  });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.modelTraining, false);
});

test("DH-75 uses speaker-disjoint train, validation, and test partitions", () => {
  const samples = corpus();
  const split = createDh75ExpectedSplitManifest(samples);
  for (const left of ["train", "validation", "test"]) {
    for (const right of ["train", "validation", "test"]) {
      if (left >= right) continue;
      assert.equal(split.speakers[left].some(id =>
        split.speakers[right].includes(id)), false);
    }
  }
  assert.equal(split.leakageChecked, true);
});

test("DH-75 keeps the DH-65 default speaker split seed separate from model RNG seed", () => {
  const samples = corpus();
  const expected = createDh75ExpectedSplitManifest(samples);
  const result = trainDh75ReadyCtcModel({
    samples,
    options: { seed: 12345, epochs: 1, hiddenSize: 4 },
    readinessPolicy: { minSpeakersPerPartition: 2, minSamplesPerSpeaker: 2 }
  });
  assert.equal(result.status, "EXPERIMENTAL_TRAINING_COMPLETED");
  assert.deepEqual(result.splitManifest.speakers, expected.speakers);
  assert.deepEqual(result.splitManifest.sampleIds, expected.sampleIds);
});

test("DH-75 rejects null options with a stable input error", () => {
  assert.throws(() => trainDh75ReadyCtcModel({
    samples: corpus(), options: null
  }), { name: "TypeError", message: "OPTIONS_INVALID" });
});

test("DH-75 rejects a null readiness policy with a stable input error", () => {
  assert.throws(() => trainDh75ReadyCtcModel({
    samples: corpus(), readinessPolicy: null
  }), { name: "TypeError", message: "READINESS_POLICY_INVALID" });
});

test("DH-75 rejects null split options before destructuring", () => {
  assert.throws(() => createDh75ExpectedSplitManifest(corpus(), null), {
    name: "TypeError", message: "SPLIT_OPTIONS_INVALID"
  });
});

test("DH-75 reproduces DH-65 partitioning with custom split seed and ratios", () => {
  const samples = corpus();
  const result = trainDh75ReadyCtcModel({
    samples,
    options: {
      seed: 9876,
      split: { seed: 77, trainRatio: 0.6, validationRatio: 0.2 },
      epochs: 1,
      hiddenSize: 4
    },
    readinessPolicy: { minSpeakersPerPartition: 2, minSamplesPerSpeaker: 2 }
  });
  assert.equal(result.status, "EXPERIMENTAL_TRAINING_COMPLETED");
  assert.equal(result.splitManifest.seed, 77);
  assert.deepEqual(
    result.splitManifest,
    createDh75ExpectedSplitManifest(samples, {
      seed: 77, trainRatio: 0.6, validationRatio: 0.2
    })
  );
});

test("DH-75 does not count duplicated audio hashes as separate recordings", () => {
  const samples = corpus();
  samples[1].sourceAudioSha256 = samples[0].sourceAudioSha256;
  const result = trainDh75ReadyCtcModel({ samples });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.readiness.failures.some(item =>
    item.code === "INSUFFICIENT_RECORDINGS_PER_SPEAKER"
  ), true);
});

test("DH-75 blocks one source recording hash assigned to different singers", () => {
  const samples = corpus();
  samples[2].sourceAudioSha256 = samples[0].sourceAudioSha256;
  const result = trainDh75ReadyCtcModel({ samples });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.readiness.failures.some(item =>
    item.code === "SOURCE_AUDIO_CROSSES_SPEAKERS"
  ), true);
});

test("DH-75 readiness report exposes unique recording counts per singer", () => {
  const samples = corpus();
  const result = trainDh75ReadyCtcModel({ samples });
  assert.equal(result.status, "EXPERIMENTAL_TRAINING_COMPLETED");
  for (const partition of Object.values(result.readiness.partitions)) {
    assert.equal(partition.speakerCounts.every(item =>
      item.uniqueRecordingCount === 2
    ), true);
  }
});
