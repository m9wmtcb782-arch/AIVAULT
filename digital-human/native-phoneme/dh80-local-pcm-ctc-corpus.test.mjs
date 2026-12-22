import test from "node:test";
import assert from "node:assert/strict";
import { compileDh80CtcSamples, trainDh80CtcFromManifest } from "./dh80-local-pcm-ctc-corpus.mjs";
import { serializeDh79Checkpoint, loadDh79Checkpoint, decodeDh79Ctc } from "./dh79-checkpoint-integrity.mjs";
import { compileDh83PhoneDurationPrior } from "./dh83-phone-duration-prior.mjs";
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { runDh75SingingAlignment } from "./dh75-singing-alignment-pipeline.mjs";
const SYNTHETIC_POLICY={minSpeakersPerPartition:1,minSamplesPerSpeaker:1};

function makeManifest() {
  const samples = [];
  for (let s = 0; s < 3; s++) for (let n = 0; n < 2; n++) {
    const sampleId = "sample-" + s + "-" + n;
    const sha = (s * 2 + n + 1).toString(16).padStart(64, "0");
    samples.push({
      schemaVersion: "1.0.0", sampleId,
      audio: { sha256: sha, durationMs: 250, sampleRateHz: 16000, channels: 1, container: "wav" },
      rights: { basis: "explicit_consent", evidenceRef: "consent-ref-" + s, usageScope: "singing_model_training", consentConfirmed: true },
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
  return { schemaVersion: "1.0.0", datasetId: "dh80-test-corpus", samples };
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

test("compiles local PCM and approved human phoneme units into DH78-ready 46D samples", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  const result = compileDh80CtcSamples(manifest, pcm);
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
  const result = trainDh80CtcFromManifest(manifest, pcm, { epochs: 1, hiddenSize: 8, seed: 9, readinessPolicy: SYNTHETIC_POLICY });
  assert.equal(result.modelTraining, true);
  assert.equal(result.realCorpusVerified, false);
  assert.equal(result.audioUploaded, false);
  assert.equal(result.training.model.inputDim, 46);
  assert.equal(result.training.model.featureSpec.type, "DH49_DH42_DH45_CPU_46D");
});

test("rejects source hash attestation mismatch", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  pcm[manifest.samples[0].sampleId].sourceAudioSha256 = "f".repeat(64);
  assert.throws(() => compileDh80CtcSamples(manifest, pcm), /DH80_AUDIO_HASH_ATTESTATION_MISMATCH/);
});

test("rejects missing training rights and excludes non-approved annotations", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  manifest.samples[0].annotation.status = "needs_review";
  const result = compileDh80CtcSamples(manifest, pcm);
  assert.equal(result.summary.acceptedSamples, 5);
  assert.equal(result.rejectedSamples[0].reason, "ANNOTATION_OR_TRAINING_RIGHTS_NOT_APPROVED");
});

test("rejects unsupported annotation kinds and invalid PCM", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  manifest.samples[0].annotation.units[0].kind = "syllable";
  assert.throws(() => compileDh80CtcSamples(manifest, pcm), /DH80_ONLY_PHONEME_UNITS_SUPPORTED/);
  const second = makeManifest(), pcm2 = makePcm(second);
  pcm2[second.samples[0].sampleId].pcm[0] = 1.5;
  assert.throws(() => compileDh80CtcSamples(second, pcm2), /DH80_PCM_SAMPLE_INVALID/);
});

test("rejects stereo manifest metadata for mono PCM input", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  manifest.samples[0].audio.channels = 2;
  assert.throws(() => compileDh80CtcSamples(manifest, pcm), /DH80_MONO_SOURCE_AUDIO_REQUIRED/);
});

test("rejects too few distinct speakers before training", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  for (const sample of manifest.samples) sample.recording.speakerId = "speaker-only";
  assert.throws(() => compileDh80CtcSamples(manifest, pcm), /DH80_AT_LEAST_THREE_SPEAKERS_REQUIRED/);
});

test("full DH80 training output serializes, verifies, and reaches DH76 decoder", async () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  const trained = trainDh80CtcFromManifest(manifest, pcm, { epochs: 1, hiddenSize: 8, seed: 11, readinessPolicy: SYNTHETIC_POLICY });
  const pkg = await serializeDh79Checkpoint(trained.training, { modelVersion: "dh80-integration-test" });
  const loaded = await loadDh79Checkpoint(pkg, { modelVersion: "dh80-integration-test" });
  const decoded = decodeDh79Ctc(
    compileDh80CtcSamples(manifest, pcm).samples[0].frames,
    loaded,
    manifest.samples[0].audio.sha256,
    { beamWidth: 4, hopMs: 10 }
  );
  assert.equal(loaded.integrityVerified, true);
  assert.equal(decoded.modelSha256, loaded.modelSha256);
  assert.equal(decoded.sourceAudioSha256, manifest.samples[0].audio.sha256);
  assert.equal(decoded.timestampsAreForcedAlignment, false);
});

test("full DH80 to DH79 to DH75 to DH74 alignment path uses real trained synthetic checkpoint and DH83 priors", async () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  const trained = trainDh80CtcFromManifest(manifest, pcm, { epochs: 2, hiddenSize: 8, seed: 21, readinessPolicy: SYNTHETIC_POLICY });
  const pkg = await serializeDh79Checkpoint(trained.training, { modelVersion: "dh80-dh83-integration-test" });
  const loaded = await loadDh79Checkpoint(pkg, { modelVersion: "dh80-dh83-integration-test" });
  const durationModel = compileDh83PhoneDurationPrior(manifest);
  const sample = manifest.samples[0], localPcm = pcm[sample.sampleId].pcm;
  const spectrum = analyzeSpectrum(localPcm, {
    sampleRate: 16000, frameMs: 25, hopMs: 10, nfft: 512, melBins: 40,
    minF0Hz: 65, maxF0Hz: 800, minMelHz: 40, maxMelHz: 8000
  });
  const result = runDh75SingingAlignment({
    spectrum, loadedCheckpoint: loaded,
    sourceAudioSha256: sample.audio.sha256,
    phonemes: sample.annotation.units.map((unit, i) => ({
      symbol: unit.phone, syllableId: "syllable-" + i, text: unit.text, tone: unit.tone
    })),
    durationModel
  });
  assert.equal(result.status, "CANDIDATE_REQUIRES_HUMAN_REVIEW");
  assert.equal(result.automaticLyricRecognition, false);
  assert.equal(result.acoustic.modelArchitecture, "AIVAULT_DH78_CTC_MLP_V1");
  assert.equal(result.alignment.phonemes.length, 2);
  assert.ok(result.alignment.phonemes.every(p => Number.isFinite(p.startMs) && Number.isFinite(p.endMs)));
  assert.equal(result.sourceAudioSha256, sample.audio.sha256);
  assert.equal(result.uploaded, false);
  assert.equal(durationModel.source.realCorpusIndependentlyVerified, false);
});

test("excludes speech by default and requires explicit opt-in for mixed recordings", () => {
  const manifest = makeManifest(), pcm = makePcm(manifest);
  manifest.samples[0].recording.mode = "speech";
  manifest.samples[2].recording.mode = "mixed";
  const strict = compileDh80CtcSamples(manifest, pcm);
  assert.equal(strict.summary.acceptedSamples, 4);
  assert.equal(strict.rejectedSamples.filter(x => x.reason === "RECORDING_MODE_NOT_ALLOWED_FOR_SINGING_CTC").length, 2);
  assert.deepEqual(strict.summary.recordingModes, ["singing"]);
  manifest.samples[2].rights.usageScope = "mixed_speech_singing_model_training";
  const mixed = compileDh80CtcSamples(manifest, pcm, { includeMixed: true });
  assert.equal(mixed.summary.acceptedSamples, 5);
  assert.deepEqual(mixed.summary.recordingModes, ["singing", "mixed"]);
  assert.equal(mixed.provenance.mixedModeIncluded, true);
});

test("rejects speech-only authorization from the singing CTC compiler",()=>{
  const manifest=makeManifest(),pcm=makePcm(manifest);
  manifest.samples[0].rights.usageScope="speech model training";
  assert.throws(()=>compileDh80CtcSamples(manifest,pcm),/DH80_SINGING_TRAINING_SCOPE_REQUIRED/);
});
