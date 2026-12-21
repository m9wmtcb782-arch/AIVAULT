import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { trainDH50FromAudioFiles } from "./dh50-browser-audio-ingest.mjs";

async function hash(bytes) {
  const digest = await webcrypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}
function makeAudioBuffer(sampleRate, frequency = 220) {
  const length = 1600;
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) samples[i] = 0.4 * Math.sin(2 * Math.PI * frequency * i / sampleRate);
  return {
    sampleRate, length, numberOfChannels: 1, duration: length / sampleRate,
    getChannelData(channel) { if (channel !== 0) throw new Error("bad channel"); return samples; }
  };
}
function makeAudioContextFactory(sampleRateOverride) {
  return ({ sampleRate }) => ({
    state: "running",
    async decodeAudioData(bytes) {
      const rate = sampleRateOverride ?? sampleRate;
      return makeAudioBuffer(rate, 180 + new Uint8Array(bytes)[0]);
    },
    async close() { this.state = "closed"; }
  });
}
async function makeCorpus() {
  const samples = [], files = {};
  for (let n = 1; n <= 3; n++) {
    const sampleId = "sample-" + String(n).padStart(3, "0");
    const bytes = new Uint8Array(64).fill(n);
    const sha256 = await hash(bytes);
    samples.push({
      schemaVersion: "1.0.0", sampleId,
      audio: { sha256, durationMs: 100, sampleRateHz: 16000, channels: 1, container: "wav" },
      rights: { basis: "explicit_consent", evidenceRef: "consent-record-" + n, usageScope: "training,evaluation", consentConfirmed: true },
      recording: { language: "zh-TW", speakerId: "speaker-" + n, mode: "speech", recordedOn: "2026-01-02" },
      transcript: { text: "啊一" },
      annotation: {
        status: "approved",
        provenance: { annotatorId: "annotator-001", annotatedOn: "2026-01-03", reviewerId: "reviewer-001", reviewedOn: "2026-01-04" },
        units: [
          { startMs: 0, endMs: 50, text: "啊", phone: "a", tone: 1, confidence: 1 },
          { startMs: 50, endMs: 100, text: "一", phone: "i", tone: 2, confidence: 1 }
        ]
      }
    });
    files[sampleId] = new Blob([bytes], { type: "audio/wav" });
  }
  return { manifest: { schemaVersion: "1.0.0", datasetId: "dh50-test", samples }, files };
}

test("verifies original file SHA256, decodes locally, and trains through DH-49", async () => {
  const { manifest, files } = await makeCorpus();
  const result = await trainDH50FromAudioFiles(manifest, files, {
    cryptoProvider: webcrypto,
    audioContextFactory: makeAudioContextFactory(),
    trainingOptions: { seed: 50, hiddenSize: 4, epochs: 2, learningRate: 0.01 }
  });
  assert.equal(result.sourceIngestion.sourceFileSha256, "INDEPENDENTLY_COMPUTED_FROM_ORIGINAL_FILE_BYTES");
  assert.equal(result.sourceIngestion.uploaded, false);
  assert.equal(Object.keys(result.sourceIngestion.verifiedSourceHashes).length, 3);
  assert.equal(result.featureExtraction.featureDimensions, 46);
  assert.equal(result.model.training.trainingStatus, "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW");
});

test("rejects audio bytes that do not match the manifest SHA256", async () => {
  const { manifest, files } = await makeCorpus();
  files["sample-001"] = new Blob([new Uint8Array(64).fill(9)], { type: "audio/wav" });
  await assert.rejects(() => trainDH50FromAudioFiles(manifest, files, {
    cryptoProvider: webcrypto, audioContextFactory: makeAudioContextFactory()
  }), /SOURCE_AUDIO_SHA256_MISMATCH/);
});

test("rejects browser decoding that changes the manifest sample rate", async () => {
  const { manifest, files } = await makeCorpus();
  await assert.rejects(() => trainDH50FromAudioFiles(manifest, files, {
    cryptoProvider: webcrypto, audioContextFactory: makeAudioContextFactory(22050)
  }), /DECODED_SAMPLE_RATE_MISMATCH/);
});

test("rejects decoded duration mismatch and malformed channel count", async () => {
  const { manifest, files } = await makeCorpus();
  const shortFactory = () => ({
    state: "running",
    async decodeAudioData() {
      const buffer = makeAudioBuffer(16000);
      return { ...buffer, duration: 0.3 };
    },
    async close() { this.state = "closed"; }
  });
  await assert.rejects(() => trainDH50FromAudioFiles(manifest, files, {
    cryptoProvider: webcrypto, audioContextFactory: shortFactory
  }), /DECODED_DURATION_MISMATCH/);
  const channelsFactory = () => ({
    state: "running",
    async decodeAudioData() {
      const buffer = makeAudioBuffer(16000);
      return { ...buffer, numberOfChannels: 2 };
    },
    async close() { this.state = "closed"; }
  });
  await assert.rejects(() => trainDH50FromAudioFiles(manifest, files, {
    cryptoProvider: webcrypto, audioContextFactory: channelsFactory
  }), /CHANNEL_COUNT_MISMATCH/);
});

test("rejects absent local files and missing WebCrypto", async () => {
  const { manifest, files } = await makeCorpus();
  await assert.rejects(() => trainDH50FromAudioFiles(manifest, {}, {
    cryptoProvider: webcrypto, audioContextFactory: makeAudioContextFactory()
  }), /THREE_OR_MORE_APPROVED_RECORDINGS/);
  await assert.rejects(() => trainDH50FromAudioFiles(manifest, files, {
    cryptoProvider: {}, audioContextFactory: makeAudioContextFactory()
  }), /WEBCRYPTO_SHA256_UNAVAILABLE/);
});

test("accepts model-training scope tokens and rejects substring-only scope", async () => {
  const valid = await makeCorpus();
  for (const sample of valid.manifest.samples) sample.rights.usageScope = "speech_model_training";
  const result = await trainDH50FromAudioFiles(valid.manifest, valid.files, {
    cryptoProvider: webcrypto,
    audioContextFactory: makeAudioContextFactory(),
    trainingOptions: { seed: 50, hiddenSize: 4, epochs: 1, learningRate: 0.01 }
  });
  assert.equal(result.model.training.trainingStatus, "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW");
  const invalid = await makeCorpus();
  for (const sample of invalid.manifest.samples) sample.rights.usageScope = "nottraining";
  await assert.rejects(() => trainDH50FromAudioFiles(invalid.manifest, invalid.files, {
    cryptoProvider: webcrypto, audioContextFactory: makeAudioContextFactory()
  }), /THREE_OR_MORE_APPROVED_RECORDINGS/);
});
test("rejects decoded PCM outside normalized float range", async () => {
  const { manifest, files } = await makeCorpus();
  const factory = ({ sampleRate }) => ({
    state: "running",
    async decodeAudioData() {
      const buffer = makeAudioBuffer(sampleRate);
      const original = buffer.getChannelData(0);
      original[0] = 1.2;
      return buffer;
    },
    async close() { this.state = "closed"; }
  });
  await assert.rejects(() => trainDH50FromAudioFiles(manifest, files, {
    cryptoProvider: webcrypto, audioContextFactory: factory
  }), /DECODED_PCM_OUT_OF_RANGE/);
});
