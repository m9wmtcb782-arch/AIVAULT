import test from "node:test";
import assert from "node:assert/strict";
import { trainDh78CtcModel } from "./dh78-ctc-sequence-trainer.mjs";
import { serializeDh79Checkpoint, loadDh79Checkpoint, predictDh79CtcPosteriors, decodeDh79Ctc } from "./dh79-checkpoint-integrity.mjs";

function fixture() {
  const inventory = ["a", "b"], out = [];
  for (let s = 0; s < 3; s++) for (let n = 0; n < 2; n++) {
    const frames = [];
    for (let t = 0; t < 8; t++) {
      const v = new Array(46).fill(0);
      v[0] = (t < 3 ? 1 : 0) + s * .001;
      v[1] = t >= 4 ? 1 : 0;
      frames.push(v);
    }
    out.push({
      schemaVersion: "1.0.0", sampleId: "s" + s + "-" + n, speakerId: "speaker" + s,
      sourceAudioSha256: String(s * 2 + n + 1).padStart(64, "0"),
      rightsGate: "PASSED_DECLARATIONS_ONLY", annotationGate: "APPROVED_HUMAN_SEQUENCE_ANNOTATION",
      audioUploaded: false, trainingExecution: "LOCAL_IN_MEMORY", featureSpec: { type: "DH49_DH42_DH45_CPU_46D", dimension: 46, melBins: 40, sampleRate: 16000, frameMs: 25, hopMs: 10, nfft: 512, minF0Hz: 65, maxF0Hz: 800, minMelHz: 40, maxMelHz: 8000, vectorVersion: "DH49_FEATURE_VECTOR_V1", algorithm: "DH42_HANN_STFT_TRIANGULAR_MEL_LOG1P" },
      phoneInventory: inventory, frames, targetPhoneIds: [0, 1]
    });
  }
  return out;
}
async function trainedPackage() {
  const trained = trainDh78CtcModel(fixture(), {
    epochs: 2, hiddenSize: 8, seed: 3,
    readinessPolicy: { minSpeakersPerPartition: 1, minSamplesPerSpeaker: 1 }
  });
  return serializeDh79Checkpoint(trained, {
    modelVersion: "test-1",
    featureSpec: { type: "DH49_DH42_DH45_CPU_46D", dimension: 46, melBins: 40, sampleRate: 16000, frameMs: 25, hopMs: 10, nfft: 512, minF0Hz: 65, maxF0Hz: 800, minMelHz: 40, maxMelHz: 8000, vectorVersion: "DH49_FEATURE_VECTOR_V1", algorithm: "DH42_HANN_STFT_TRIANGULAR_MEL_LOG1P" }
  });
}

test("checkpoint serialization is deterministic and binds metadata", async () => {
  const a = await trainedPackage(), b = await trainedPackage();
  assert.equal(a.payloadSha256, b.payloadSha256);
  assert.equal(a.manifest.modelVersion, "test-1");
  assert.equal(a.manifest.blankIndex, 2);
  assert.equal(a.manifest.phoneInventory.length, 2);
  assert.equal(a.trainingEvidenceIntegrityVerified, true);
  assert.match(a.trainingEvidenceSha256, /^[a-f0-9]{64}$/);
  assert.equal(a.trainingEvidence.metrics.test.recordings, 2);
  assert.equal(a.trainingEvidence.selection.metric, "VALIDATION_MEAN_CTC_LOSS");
  assert.ok(a.trainingEvidence.selection.bestEpoch >= 1);
  assert.equal(a.trainingEvidence.trainingConfig.modelSeed, 3);
  assert.match(a.trainingEvidence.datasetIdentitySha256, /^[a-f0-9]{64}$/);
  assert.equal(a.trainingEvidence.metrics.test.perSpeaker, undefined);
  assert.equal(a.trainingEvidence.splitManifest.samples, undefined);
  assert.equal(a.trainingEvidence.splitManifest.speakers, undefined);
  assert.equal(a.trainingEvidence.readiness.partitions.test.speakerCounts, undefined);
});

test("loader verifies hash and expected feature/phone contract", async () => {
  const pkg = await trainedPackage();
  const loaded = await loadDh79Checkpoint(JSON.stringify(pkg), {
    modelVersion: "test-1",
    featureSpec: { type: "DH49_DH42_DH45_CPU_46D", dimension: 46, melBins: 40, sampleRate: 16000, frameMs: 25, hopMs: 10, nfft: 512, minF0Hz: 65, maxF0Hz: 800, minMelHz: 40, maxMelHz: 8000, vectorVersion: "DH49_FEATURE_VECTOR_V1", algorithm: "DH42_HANN_STFT_TRIANGULAR_MEL_LOG1P" },
    phoneInventory: ["a", "b"]
  });
  assert.equal(loaded.integrityVerified, true);
  assert.match(loaded.modelSha256, /^[a-f0-9]{64}$/);
});

test("loaded checkpoint detaches and freezes verified model tensors", async () => {
  const pkg = await trainedPackage();
  const loaded = await loadDh79Checkpoint(pkg);
  const original = loaded.model.w1[0][0];
  pkg.model.w1[0][0] += 1;
  assert.equal(loaded.model.w1[0][0], original);
  assert.throws(() => { loaded.model.w1[0][0] = original + 1; }, TypeError);
  assert.throws(() => { loaded.manifest.phoneInventory[0] = "tampered"; }, TypeError);
  assert.equal(loaded.trainingProvenanceVerified, false);
  assert.equal(loaded.trainingEvidenceIntegrityVerified, true);
  assert.equal(loaded.evaluationVerified, false);
  assert.equal(loaded.corpusVerified, false);
  assert.equal(loaded.trainingEvidence.metrics.test.recordings, 2);
});

test("tampered parameters fail integrity verification", async () => {
  const pkg = await trainedPackage();
  pkg.model.bOut[0] += 0.25;
  await assert.rejects(() => loadDh79Checkpoint(pkg), /DH79_CHECKPOINT_HASH_MISMATCH/);
});

test("rejects mismatched phone inventory and feature dimensions", async () => {
  const pkg = await trainedPackage();
  await assert.rejects(() => loadDh79Checkpoint(pkg, { phoneInventory: ["x", "y"] }),
    /DH79_EXPECTED_PHONE_INVENTORY_MISMATCH/);
  await assert.rejects(() => loadDh79Checkpoint(pkg, {
    featureSpec: { type: "DH49_DH42_DH45_CPU_46D", dimension: 46, melBins: 40, sampleRate: 16000, frameMs: 25, hopMs: 10, nfft: 512, minF0Hz: 65, maxF0Hz: 800, minMelHz: 40, maxMelHz: 8000, vectorVersion: "DH49_FEATURE_VECTOR_V1", algorithm: "WRONG_VERSION" }
  }), /DH79_FEATURE_ALGORITHM_INVALID/);
});

test("posterior adapter carries verified model and source audio hashes", async () => {
  const pkg = await trainedPackage(), loaded = await loadDh79Checkpoint(pkg);
  const frames = fixture()[0].frames;
  const result = predictDh79CtcPosteriors(frames, loaded, "a".repeat(64));
  assert.equal(result.frameProbabilities.length, 8);
  assert.equal(result.labels.length, 2);
  assert.equal(result.blankIndex, 2);
  assert.equal(result.modelSha256, loaded.modelSha256);
});

test("DH76 decoder receives verified posterior identity from DH79", async () => {
  const pkg = await trainedPackage(), loaded = await loadDh79Checkpoint(pkg);
  const result = decodeDh79Ctc(fixture()[0].frames, loaded, "b".repeat(64), {
    beamWidth: 4, hopMs: 10
  });
  assert.equal(result.modelSha256, loaded.modelSha256);
  assert.equal(result.sourceAudioSha256, "b".repeat(64));
  assert.equal(result.timestampsAreForcedAlignment, false);
});
test("decoder options cannot replace verified model or audio identity", async () => {
  const pkg = await trainedPackage(), loaded = await loadDh79Checkpoint(pkg);
  assert.throws(() => decodeDh79Ctc(fixture()[0].frames, loaded, "b".repeat(64), {
    modelSha256: "c".repeat(64)
  }), /DH79_DECODER_OPTIONS_OVERRIDE_FORBIDDEN/);
});

test("checkpoint rejects tampered training evidence even when model tensors are unchanged", async () => {
  const pkg = await trainedPackage();
  pkg.trainingEvidence.status = "TAMPERED_AFTER_SERIALIZATION";
  await assert.rejects(() => loadDh79Checkpoint(pkg), /DH79_TRAINING_EVIDENCE_HASH_MISMATCH/);
});

test("refuses to serialize a blocked or untrained corpus result", async () => {
  const blocked = trainDh78CtcModel(fixture(), { epochs: 1, hiddenSize: 8, seed: 3 });
  assert.equal(blocked.status, "BLOCKED");
  await assert.rejects(() => serializeDh79Checkpoint(blocked),
    /DH79_EXPERIMENTAL_TRAINING_RESULT_REQUIRED/);
});

test("refuses checkpoint creation when held-out evaluation evidence is missing", async () => {
  const trained = trainDh78CtcModel(fixture(), {
    epochs: 2, hiddenSize: 8, seed: 3,
    readinessPolicy: { minSpeakersPerPartition: 1, minSamplesPerSpeaker: 1 }
  });
  delete trained.metrics.test;
  await assert.rejects(() => serializeDh79Checkpoint(trained),
    /DH79_EVALUATION_METRICS_REQUIRED:test/);
});


test("portable checkpoint evidence never exposes raw speaker or sample identifiers", async () => {
  const trained = trainDh78CtcModel(fixture(), {
    epochs: 2, hiddenSize: 8, seed: 3,
    readinessPolicy: { minSpeakersPerPartition: 1, minSamplesPerSpeaker: 1 }
  });
  trained.provenance.sampleAudioHashes = trained.provenance.sampleAudioHashes.map((item, index) => ({
    ...item,
    sampleId: "PRIVATE_SAMPLE_IDENTIFIER_" + index,
    speakerId: "PRIVATE_SPEAKER_IDENTIFIER_" + index
  }));
  trained.splitManifest.samples.train[0].sampleId = "PRIVATE_SAMPLE_IDENTIFIER_SPLIT";
  trained.splitManifest.speakers.train[0] = "PRIVATE_SPEAKER_IDENTIFIER_SPLIT";
  trained.metrics.test.perSpeaker.PRIVATE_SPEAKER_IDENTIFIER_METRIC =
    trained.metrics.test.perSpeaker[Object.keys(trained.metrics.test.perSpeaker)[0]];
  const pkg = await serializeDh79Checkpoint(trained);
  const exported = JSON.stringify(pkg);
  for (const literal of [
    "PRIVATE_SAMPLE_IDENTIFIER_0",
    "PRIVATE_SAMPLE_IDENTIFIER_SPLIT",
    "PRIVATE_SPEAKER_IDENTIFIER_0",
    "PRIVATE_SPEAKER_IDENTIFIER_SPLIT",
    "PRIVATE_SPEAKER_IDENTIFIER_METRIC"
  ]) assert.equal(exported.includes(literal), false, literal);
  assert.equal(pkg.trainingEvidence.metrics.test.recordings, 2);
  assert.equal(pkg.trainingEvidence.metrics.test.perSpeaker, undefined);
  assert.equal(pkg.trainingEvidence.splitManifest.samples, undefined);
  assert.equal(pkg.trainingEvidence.readiness.partitions.train.speakerCounts, undefined);
});
