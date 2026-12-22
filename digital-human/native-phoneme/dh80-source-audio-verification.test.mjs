import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  verifyDh80SourceAudioBytes,
  compileDh80CtcSamplesWithVerifiedAudio,
  trainDh80CtcFromVerifiedAudio
} from "./dh80-source-audio-verification.mjs";

function makeManifest() {
  const samples = [];
  for (let speaker = 0; speaker < 3; speaker++) for (let take = 0; take < 2; take++) {
    const sampleId = "source-" + speaker + "-" + take;
    samples.push({
      schemaVersion: "1.0.0", sampleId,
      audio: { sha256: "0".repeat(64), durationMs: 250, sampleRateHz: 16000, channels: 1, container: "wav" },
      rights: { basis: "explicit_consent", evidenceRef: "consent-" + speaker, usageScope: "singing_model_training", consentConfirmed: true },
      recording: { language: "zh-TW", speakerId: "speaker-" + speaker, mode: "singing", recordedOn: "2026-12-20" },
      transcript: { text: "測試" },
      annotation: {
        status: "approved",
        provenance: { annotatorId: "a1", annotatedOn: "2026-12-20", reviewerId: "r1", reviewedOn: "2026-12-20" },
        units: [
          { startMs: 0, endMs: 100, text: "a", phone: "a", tone: 1, confidence: 1, kind: "phoneme" },
          { startMs: 100, endMs: 250, text: "b", phone: "b", tone: 2, confidence: 1, kind: "phoneme" }
        ]
      }
    });
  }
  return { schemaVersion: "1.0.0", datasetId: "dh80-source-hash-test", samples };
}
async function digest(bytes) {
  const hash = await webcrypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function fixture() {
  const manifest = makeManifest(), source = {}, pcm = {};
  for (let i = 0; i < manifest.samples.length; i++) {
    const sample = manifest.samples[i];
    const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, i, i + 1, 0x57, 0x41, 0x56, 0x45]);
    sample.audio.sha256 = await digest(bytes);
    source[sample.sampleId] = bytes;
    const audio = new Float32Array(4000);
    for (let j = 0; j < audio.length; j++) audio[j] = 0.1 * Math.sin(2 * Math.PI * (150 + i) * j / 16000);
    pcm[sample.sampleId] = { pcm: audio, sampleRate: 16000, sourceAudioSha256: "caller-value-ignored" };
  }
  return { manifest, source, pcm };
}
test("independently hashes original audio bytes and returns hash-only evidence", async () => {
  const { manifest, source } = await fixture();
  const result = await verifyDh80SourceAudioBytes(manifest, source, { cryptoProvider: webcrypto });
  assert.equal(result.independentlyHashed, true);
  assert.equal(result.verifiedSampleCount, 6);
  assert.equal(result.rawAudioReturned, false);
  assert.equal(result.audioUploaded, false);
  assert.equal(Object.keys(result.hashesBySampleId).length, 6);
});
test("rejects bytes that do not match the manifest SHA-256", async () => {
  const { manifest, source } = await fixture();
  source[manifest.samples[0].sampleId] = new Uint8Array([1, 2, 3]);
  await assert.rejects(verifyDh80SourceAudioBytes(manifest, source, { cryptoProvider: webcrypto }),
    /DH80_SOURCE_AUDIO_SHA256_MISMATCH/);
});
test("rejects duplicate original audio content even when sample IDs differ", async () => {
  const { manifest, source } = await fixture();
  const first = manifest.samples[0].sampleId, second = manifest.samples[1].sampleId;
  source[second] = source[first].slice();
  manifest.samples[1].audio.sha256 = manifest.samples[0].audio.sha256;
  await assert.rejects(verifyDh80SourceAudioBytes(manifest, source, { cryptoProvider: webcrypto }),
    /DH80_DUPLICATE_SOURCE_AUDIO_CONTENT/);
});
test("verified compiler replaces caller hash attestation but does not claim PCM decode binding", async () => {
  const { manifest, source, pcm } = await fixture();
  const result = await compileDh80CtcSamplesWithVerifiedAudio(manifest, pcm, source, { cryptoProvider: webcrypto });
  assert.equal(result.summary.acceptedSamples, 6);
  assert.equal(result.provenance.sourceAudioIndependentlyHashed, true);
  assert.equal(result.provenance.pcmDecodeBinding, "NOT_INDEPENDENTLY_VERIFIED");
  assert.equal(result.samples[0].sourceAudioSha256, manifest.samples[0].audio.sha256);
});
test("rejects missing original source bytes for an approved training recording", async () => {
  const { manifest, source } = await fixture();
  delete source[manifest.samples[0].sampleId];
  await assert.rejects(verifyDh80SourceAudioBytes(manifest, source, { cryptoProvider: webcrypto }),
    /DH80_SOURCE_AUDIO_BYTES_MISSING/);
});

test("verified local bytes can reach DH78 only with an explicit smoke-fixture policy", async () => {
  const { manifest, source, pcm } = await fixture();
  const result = await trainDh80CtcFromVerifiedAudio(
    manifest, pcm, source,
    { cryptoProvider: webcrypto, epochs: 1, hiddenSize: 8, seed: 17,
      readinessPolicy: { minSpeakersPerPartition: 1, minSamplesPerSpeaker: 1 } }
  );
  assert.equal(result.status, "EXPERIMENTAL_TRAINING_COMPLETED");
  assert.equal(result.sourceAudioVerification.independentlyHashed, true);
  assert.equal(result.modelTraining, true);
  assert.equal(result.realCorpusVerified, false);
});

test("verified local training blocks three-speaker corpora under the default readiness policy", async () => {
  const { manifest, source, pcm } = await fixture();
  const result = await trainDh80CtcFromVerifiedAudio(
    manifest, pcm, source, { cryptoProvider: webcrypto, epochs: 1, hiddenSize: 8 }
  );
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.modelTraining, false);
  assert.equal(result.training.model, undefined);
});

test("rejects speech-only authorization before hashing singing training audio", async () => {
  const { manifest, source } = await fixture();
  manifest.samples[0].rights.usageScope = "speech model training";
  await assert.rejects(
    verifyDh80SourceAudioBytes(manifest, source, { cryptoProvider: webcrypto }),
    /DH80_SINGING_TRAINING_SCOPE_REQUIRED/
  );
});
