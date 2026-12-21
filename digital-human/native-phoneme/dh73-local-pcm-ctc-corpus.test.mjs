import test from "node:test";
import assert from "node:assert/strict";
import { compileDh73CtcSamples, trainDh73CtcFromManifest } from "./dh73-local-pcm-ctc-corpus.mjs";
import { serializeDh72Checkpoint, loadDh72Checkpoint, decodeDh72Ctc } from "./dh72-checkpoint-integrity.mjs";

function makeManifest() {
  const samples = [];
  for (let s = 0; s < 3; s++) for (let n = 0; n < 2; n++) {
    const sampleId = "sample-" + s + "-" + n;
    const sha = (s * 2 + n + 1).toString(16).padStart(64, "0");
    samples.push({
      schemaVersion: "1.0.0", sampleId,
      audio: { sha256: sha, durationMs: 250, sampleRateHz: 16000, channels: 1, container: "wav" },
      rights: { basis: "explicit_consent", evidenceRef: "consent-ref-" + s, usageScope: "speech model training", consentConfirmed: true },
      recording: { language: "zh-TW", speakerId: "speaker-" + s, mode: "singing", recordedOn: "2026-12-20" },
      transcript: { text: "測試歌詞" },
      annotation: {
        status: "approved",
        provenance: { annotatorId: "annotator-1", annotatedOn: "2026-12-20", reviewerId: "reviewer-1", reviewedOn: "2026-12-20" },
        units: [
          { startMs: 0, endMs: 110, text: "a", phone: "a", tone: 1, confidence: 1, kind: "phoneme" },
          { startMs: 110, endMs: 250, text: "b", phone: "b", tone: 2, confidence: 1, kind: "phoneme" }
        ]
      }
    });
  }
  return { schemaVersion: "1.0.0", datasetId: "dh73-test-corpus", samples };
}
function makePcm(manifest) {
  const map = {};
  for (const sample of manifest.samples) {
    const pcm = new Float32Array(4000);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.2 * Math.sin(2 * Math.PI * (180 + i / 40) * i / 16000);
    }
    map[sample.sampleId] = {
      pcm, sampleRate: 16000, sourceAudioSha256: sample.audio.sha256
    };
  }
  return map;
}

test("compiles local PCM and approved human phoneme units into DH67-ready 46D samples", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  const result = compileDh73CtcSamples(manifest, pcm);
  assert.equal(result.summary.acceptedSamples, 6);
  assert.equal(result.summary.speakerCount, 3);
  assert.equal(result.summary.uploaded, false);
  assert.equal(result.provenance.realCorpusVerified, false);
  assert.equal(result.samples[0].frames[0].length, 46);
  assert.deepEqual(result.samples[0].phoneInventory, ["a", "b"]);
  assert.equal(result.samples[0].trainingExecution, "LOCAL_IN_MEMORY");
});

test("end-to-end local CTC training consumes compiled DH49 feature vectors", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  const result = trainDh73CtcFromManifest(manifest, pcm, { epochs: 1, hiddenSize: 8, seed: 9 });
  assert.equal(result.modelTraining, true);
  assert.equal(result.realCorpusVerified, false);
  assert.equal(result.audioUploaded, false);
  assert.equal(result.training.model.inputDim, 46);
  assert.equal(result.training.model.featureSpec.type, "DH49_DH42_DH45_CPU_46D");
});

test("does not return speaker, sample, or source-audio identifiers from trained output", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  const result = trainDh73CtcFromManifest(manifest, pcm, { epochs: 1, hiddenSize: 8, seed: 9 });
  assert.deepEqual(result.privacy, {
    speakerIdentifiersReturned: false,
    sampleIdentifiersReturned: false,
    sourceAudioHashesReturned: false
  });
  assert.deepEqual(result.training.splitManifest.speakerCounts, { train: 1, validation: 1, test: 1 });
  assert.equal("speakers" in result.training.splitManifest, false);
  assert.equal("sampleIds" in result.training.provenance, false);
  assert.equal("sourceAudioHashes" in result.training.provenance, false);
});
test("rejects source hash attestation mismatch", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  pcm[manifest.samples[0].sampleId].sourceAudioSha256 = "f".repeat(64);
  assert.throws(() => compileDh73CtcSamples(manifest, pcm), /DH73_AUDIO_HASH_ATTESTATION_MISMATCH/);
});

test("rejects missing training rights and excludes non-approved annotations", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  manifest.samples[0].annotation.status = "needs_review";
  const result = compileDh73CtcSamples(manifest, pcm);
  assert.equal(result.summary.acceptedSamples, 5);
  assert.equal(result.rejectedSamples[0].reason, "ANNOTATION_OR_TRAINING_RIGHTS_NOT_APPROVED");
});

test("rejects unsupported annotation kinds and invalid PCM", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  manifest.samples[0].annotation.units[0].kind = "syllable";
  assert.throws(() => compileDh73CtcSamples(manifest, pcm), /DH73_ONLY_PHONEME_UNITS_SUPPORTED/);
  const second = makeManifest(), pcm2 = makePcm(second);
  pcm2[second.samples[0].sampleId].pcm[0] = 1.5;
  assert.throws(() => compileDh73CtcSamples(second, pcm2), /DH73_PCM_SAMPLE_INVALID/);
});

test("rejects stereo manifest metadata for mono PCM input", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  manifest.samples[0].audio.channels = 2;
  assert.throws(() => compileDh73CtcSamples(manifest, pcm), /DH73_MONO_SOURCE_AUDIO_REQUIRED/);
});

test("rejects too few distinct speakers before training", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  for (const sample of manifest.samples) sample.recording.speakerId = "speaker-only";
  assert.throws(() => compileDh73CtcSamples(manifest, pcm), /DH73_AT_LEAST_THREE_SPEAKERS_REQUIRED/);
});

test("full DH73 training output serializes, verifies, and reaches DH65 decoder", async () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  const trained = trainDh73CtcFromManifest(manifest, pcm, { epochs: 1, hiddenSize: 8, seed: 11 });
  const pkg = await serializeDh72Checkpoint(trained.training, { modelVersion: "dh73-integration-test" });
  const loaded = await loadDh72Checkpoint(pkg, { modelVersion: "dh73-integration-test" });
  const decoded = decodeDh72Ctc(
    compileDh73CtcSamples(manifest, pcm).samples[0].frames,
    loaded,
    manifest.samples[0].audio.sha256,
    { beamWidth: 4, hopMs: 10 }
  );
  assert.equal(loaded.integrityVerified, true);
  assert.equal(decoded.modelSha256, loaded.modelSha256);
  assert.equal(decoded.sourceAudioSha256, manifest.samples[0].audio.sha256);
  assert.equal(decoded.timestampsAreForcedAlignment, false);
});
