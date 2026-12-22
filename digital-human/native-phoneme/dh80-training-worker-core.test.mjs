import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { runDh80TrainingWorkerTask, DH80_WORKER_PCM_BINDING } from "./dh80-training-worker-core.mjs";
import { loadDh79Checkpoint } from "./dh79-checkpoint-integrity.mjs";

async function sha(bytes) {
  const digest = await webcrypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function fixture() {
  const samples = [], pcmBySampleId = {}, sourceAudioBytesBySampleId = {};
  for (let speaker = 0; speaker < 3; speaker++) for (let take = 0; take < 2; take++) {
    const sampleId = `worker-${speaker}-${take}`;
    const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, speaker, take, 0x57, 0x41, 0x56]);
    const sourceAudioSha256 = await sha(bytes);
    const pcm = new Float32Array(4000);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.12 * Math.sin(2 * Math.PI * (190 + speaker * 17 + take * 9) * i / 16000);
    }
    samples.push({
      schemaVersion: "1.0.0", sampleId,
      audio: { sha256: sourceAudioSha256, durationMs: 250, sampleRateHz: 16000, channels: 1, container: "wav" },
      rights: { basis: "explicit_consent", evidenceRef: "consent-ref-" + speaker,
        usageScope: "singing_model_training", consentConfirmed: true },
      recording: { language: "zh-TW", speakerId: "singer-" + speaker, mode: "singing", recordedOn: "2026-12-20" },
      transcript: { text: "測試" },
      annotation: { status: "approved", provenance: { annotatorId: "annotator", annotatedOn: "2026-12-20",
        reviewerId: "reviewer", reviewedOn: "2026-12-20" },
        units: [
          { startMs: 0, endMs: 100, text: "a", phone: "a", tone: 1, confidence: 1, kind: "phoneme" },
          { startMs: 100, endMs: 250, text: "b", phone: "b", tone: 2, confidence: 1, kind: "phoneme" }
        ] }
    });
    pcmBySampleId[sampleId] = { pcm, sampleRate: 16000, sourceAudioSha256 };
    sourceAudioBytesBySampleId[sampleId] = bytes;
  }
  return { manifest: { schemaVersion: "1.0.0", datasetId: "dh80-worker-test", samples },
    pcmBySampleId, sourceAudioBytesBySampleId };
}

test("worker trains locally and emits a verified checkpoint without carrying audio", async () => {
  const data = await fixture();
  const result = await runDh80TrainingWorkerTask({
    ...data,
    trainingOptions: {
      cryptoProvider: webcrypto, epochs: 1, hiddenSize: 8, seed: 23,
      readinessPolicy: { minSpeakersPerPartition: 1, minSamplesPerSpeaker: 1 }
    }
  });
  assert.equal(result.status, "EXPERIMENTAL_TRAINING_COMPLETED");
  assert.equal(result.modelTraining, true);
  assert.equal(result.pcmDecodeBinding, DH80_WORKER_PCM_BINDING);
  assert.equal(result.sourceAudioVerification.verifiedSampleCount, 6);
  assert.equal(result.trainingMetrics.test.recordings, 2);
  assert.ok(result.checkpoint);
  assert.equal(result.checkpoint.trainingEvidence.provenance.pcmDecodeBinding, DH80_WORKER_PCM_BINDING);
  const loaded = await loadDh79Checkpoint(result.checkpoint);
  assert.equal(loaded.integrityVerified, true);
  assert.equal(loaded.trainingEvidenceIntegrityVerified, true);
  assert.equal(loaded.evaluationVerified, false);
  assert.equal(loaded.corpusVerified, false);
  assert.equal(JSON.stringify(result).includes("sourceAudioBytesBySampleId"), false);
  assert.equal(JSON.stringify(result).includes("pcmBySampleId"), false);
});

test("worker refuses to emit a checkpoint when the default speaker-diversity gate blocks training", async () => {
  const data = await fixture();
  const result = await runDh80TrainingWorkerTask({
    ...data,
    trainingOptions: { cryptoProvider: webcrypto, epochs: 1, hiddenSize: 8, seed: 29 }
  });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.modelTraining, false);
  assert.equal(result.checkpoint, null);
  assert.equal(result.readiness.status, "BLOCKED");
});
