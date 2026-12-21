import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { DH46_MODEL_SCHEMA } from "./dh46-bidirectional-gru-runtime.mjs";
import { inferDH67ChunkedAudioFile } from "./dh67-local-chunked-inference.mjs";

function makeModel({ hiddenSize = 1, labels = ['["a",1]', '["i",2]'] } = {}) {
  const inputSize = 46;
  const gates = hiddenSize * 3;
  return {
    schema: DH46_MODEL_SCHEMA,
    version: "synthetic-fixture-only",
    inputSize,
    hiddenSize,
    labels,
    normalization: {
      mean: new Array(inputSize).fill(0),
      scale: new Array(inputSize).fill(1)
    },
    forward: {
      inputKernel: new Array(gates * inputSize).fill(0),
      recurrentKernel: new Array(gates * hiddenSize).fill(0),
      inputBias: new Array(gates).fill(0),
      recurrentBias: new Array(gates).fill(0)
    },
    backward: {
      inputKernel: new Array(gates * inputSize).fill(0),
      recurrentKernel: new Array(gates * hiddenSize).fill(0),
      inputBias: new Array(gates).fill(0),
      recurrentBias: new Array(gates).fill(0)
    },
    outputKernel: new Array(labels.length * hiddenSize * 2).fill(0),
    outputBias: [2, 0],
    trainedWeightsVerified: false
  };
}

function makeAudioContext({ sampleRate = 16_000, durationMs = 5_000, channels = 1 } = {}) {
  const length = Math.round(sampleRate * durationMs / 1000);
  const data = Array.from({ length: channels }, (_, channel) => {
    const pcm = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      pcm[i] = Math.sin((i + channel * 13) * 2 * Math.PI * 220 / sampleRate) * 0.2;
    }
    return pcm;
  });
  let closed = false;
  return {
    state: "running",
    async decodeAudioData() {
      return {
        sampleRate,
        duration: length / sampleRate,
        length,
        numberOfChannels: channels,
        getChannelData(index) { return data[index]; }
      };
    },
    async close() { closed = true; this.state = "closed"; },
    get closed() { return closed; }
  };
}

function makeFile(bytes = new Uint8Array([1, 2, 3, 4])) {
  return {
    size: bytes.byteLength,
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }
  };
}

test("runs local CPU inference across overlapping chunks and merges candidate segments", async () => {
  const context = makeAudioContext();
  const progress = [];
  const file = makeFile();
  const result = await inferDH67ChunkedAudioFile(makeModel(), file, {
    cryptoProvider: webcrypto,
    audioContextFactory: () => context,
    chunkDurationMs: 2_000,
    overlapMs: 100,
    onProgress: event => progress.push(event)
  });

  assert.equal(result.schema, "aivault.dh67.chunked-audio-candidates.v1");
  assert.equal(result.durationMs, 5_000);
  assert.equal(result.chunkPlan.chunkCount, 3);
  assert.equal(result.summary.chunkCount, 3);
  assert.equal(result.totalFrameCount > 0, true);
  assert.equal(result.modelInferencePerformed, true);
  assert.equal(result.modelWeightsVerified, false);
  assert.equal(result.automaticAlignment, false);
  assert.equal(result.approvalStatus, "CANDIDATE_ONLY");
  assert.equal(result.uploaded, false);
  assert.equal(result.persisted, false);
  assert.equal(result.segments.length, 1);
  assert.equal(result.segments[0].candidatePhone, "a");
  assert.equal(result.segments[0].candidateTone, 1);
  assert.equal(result.segments[0].startMs, 0);
  assert.equal(result.segments[0].endMs, 5_000);
  assert.equal(result.segments[0].status, "candidate");
  assert.equal(result.segments[0].reviewRequired, true);
  assert.equal(Object.hasOwn(result.segments[0], "phone"), false);
  assert.equal(Object.hasOwn(result.segments[0], "tone"), false);
  assert.deepEqual(progress.map(item => item.completedChunks), [1, 2, 3]);
  assert.equal(context.closed, true);

  const expectedSourceHash = await webcrypto.subtle.digest("SHA-256", new Uint8Array([1, 2, 3, 4]));
  assert.equal(
    result.sourceAudioSha256,
    Array.from(new Uint8Array(expectedSourceHash), value => value.toString(16).padStart(2, "0")).join("")
  );
});

test("rejects oversized decoded PCM before acoustic inference and closes AudioContext", async () => {
  const context = makeAudioContext({ durationMs: 2_000 });
  await assert.rejects(
    inferDH67ChunkedAudioFile(makeModel(), makeFile(), {
      cryptoProvider: webcrypto,
      audioContextFactory: () => context,
      maxPcmSamples: 16_000
    }),
    /PCM_SAMPLE_LIMIT_EXCEEDED/
  );
  assert.equal(context.closed, true);
});

test("rejects a model that exceeds the configured CPU compute budget", async () => {
  const context = makeAudioContext({ durationMs: 5_000 });
  await assert.rejects(
    inferDH67ChunkedAudioFile(makeModel({ hiddenSize: 8 }), makeFile(), {
      cryptoProvider: webcrypto,
      audioContextFactory: () => context,
      maxTotalInferenceMacs: 1_000_000
    }),
    /INFERENCE_COMPUTE_BUDGET_EXCEEDED/
  );
  assert.equal(context.closed, true);
});

test("rejects unsupported channel counts and closes AudioContext", async () => {
  const context = makeAudioContext({ channels: 3 });
  await assert.rejects(
    inferDH67ChunkedAudioFile(makeModel(), makeFile(), {
      cryptoProvider: webcrypto,
      audioContextFactory: () => context
    }),
    /CHANNEL_COUNT_UNSUPPORTED/
  );
  assert.equal(context.closed, true);
});

test("rejects aborted work before reading the source file", async () => {
  const controller = new AbortController();
  controller.abort();
  let read = false;
  const file = {
    size: 4,
    async arrayBuffer() { read = true; return new Uint8Array([1, 2, 3, 4]).buffer; }
  };
  await assert.rejects(
    inferDH67ChunkedAudioFile(makeModel(), file, {
      cryptoProvider: webcrypto,
      audioContextFactory: () => makeAudioContext(),
      signal: controller.signal
    }),
    error => error.name === "AbortError" && /DH67_ABORTED/.test(error.message)
  );
  assert.equal(read, false);
});
