import test from "node:test";
import assert from "node:assert/strict";
import { inferDH67LongAudioFile } from "./dh67-long-audio-inference.mjs";

function cryptoProvider() {
  return {
    subtle: {
      async digest(_algorithm, bytes) {
        const source = new Uint8Array(bytes);
        const output = new Uint8Array(32);
        output[0] = source.length & 255;
        output[1] = (source.length >> 8) & 255;
        output[2] = source[0] ?? 0;
        return output.buffer;
      }
    }
  };
}

function makeAudioBuffer({ durationMs = 20_500, sampleRate = 8_000, channels = 2 } = {}) {
  const length = Math.round(durationMs * sampleRate / 1000);
  const data = Array.from({ length: channels }, (_, channel) =>
    Float32Array.from({ length }, (_, index) =>
      0.2 * Math.sin(2 * Math.PI * (180 + channel * 30) * index / sampleRate)));
  return {
    numberOfChannels: channels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData(index) { return data[index]; }
  };
}

function audioContextFactory(audioBuffer) {
  return () => ({
    state: "running",
    async decodeAudioData() { return audioBuffer; },
    async close() { this.state = "closed"; }
  });
}

function predictedInference(wav, phone = "ma") {
  return wav.arrayBuffer().then(bytes => {
    const view = new DataView(bytes);
    assert.equal(String.fromCharCode(...new Uint8Array(bytes, 0, 4)), "RIFF");
    assert.equal(view.getUint16(22, true), 1);
    const sampleRate = view.getUint32(24, true);
    const sampleCount = (bytes.byteLength - 44) / 2;
    const durationMs = sampleCount / sampleRate * 1000;
    const frameCount = Math.max(1, Math.floor((durationMs - 25) / 10) + 1);
    return {
      schema: "aivault.dh52.audio-file-inference.v1",
      sourceAudioSha256: (sampleCount % 16).toString(16).padStart(2, "0").repeat(32),
      durationMs,
      frameCount,
      frames: Array.from({ length: frameCount }, (_, index) => ({
        index,
        timestampMs: 12.5 + index * 10,
        confidence: 0.92,
        status: "predicted",
        phone,
        tone: 2,
        candidate: { phone, tone: 2 }
      })),
      unresolvedFrames: 0,
      modelVersion: "fixture",
      trainedWeightsVerified: false
    };
  });
}

function unresolvedInference(wav) {
  return wav.arrayBuffer().then(bytes => {
    const sampleRate = new DataView(bytes).getUint32(24, true);
    const sampleCount = (bytes.byteLength - 44) / 2;
    const durationMs = sampleCount / sampleRate * 1000;
    const frameCount = Math.max(1, Math.floor((durationMs - 25) / 10) + 1);
    return {
      schema: "aivault.dh52.audio-file-inference.v1",
      sourceAudioSha256: "b".repeat(64),
      durationMs,
      frameCount,
      frames: Array.from({ length: frameCount }, (_, index) => ({
        index,
        timestampMs: 12.5 + index * 10,
        confidence: 0.2,
        status: "unresolved",
        phone: null,
        tone: null,
        candidate: null
      })),
      unresolvedFrames: 4
    };
  });
}

function makeOptions(audioBuffer, extra = {}) {
  return {
    cryptoProvider: cryptoProvider(),
    audioContextFactory: audioContextFactory(audioBuffer),
    inferChunk: async (_model, wav) => predictedInference(wav),
    ...extra
  };
}

test("runs local long audio through bounded sequential chunks and DH63/DH66", async () => {
  const audioBuffer = makeAudioBuffer({ durationMs: 20_500 });
  const calls = [];
  const result = await inferDH67LongAudioFile({}, new Blob([new Uint8Array([1, 2, 3, 4])]), {
    ...makeOptions(audioBuffer),
    inferChunk: async (_model, wav) => {
      calls.push(wav.size);
      return predictedInference(wav);
    }
  });
  assert.equal(result.schema, "aivault.dh67.long-audio-inference.v1");
  assert.equal(result.chunkPlan.length, 2);
  assert.equal(result.chunkReports.length, 2);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(size => size > 44));
  assert.equal(result.summary.chunkCount, 2);
  assert.equal(result.summary.candidateOnly, true);
  assert.equal(result.summary.reviewRequired, true);
  assert.equal(result.automaticAlignment, false);
  assert.equal(result.transcriptGenerated, false);
  assert.equal(result.uploaded, false);
  assert.equal(result.persisted, false);
  assert.equal(result.segments.length, 1);
  assert.equal(result.segments[0].candidatePhone, "ma");
  assert.equal(result.segments[0].status, "candidate");
  assert.equal(result.segments[0].reviewRequired, true);
  assert.equal(result.summary.mergedAcrossChunks, 1);
});

test("encodes mono PCM16 WAV chunks with correct RIFF metadata", async () => {
  const audioBuffer = makeAudioBuffer({ durationMs: 1_000, sampleRate: 16_000, channels: 2 });
  let inspected = false;
  await inferDH67LongAudioFile({}, new Blob([new Uint8Array([9, 8, 7])]), {
    ...makeOptions(audioBuffer),
    inferChunk: async (_model, wav) => {
      const bytes = await wav.arrayBuffer();
      const view = new DataView(bytes);
      assert.equal(String.fromCharCode(...new Uint8Array(bytes, 0, 4)), "RIFF");
      assert.equal(String.fromCharCode(...new Uint8Array(bytes, 8, 4)), "WAVE");
      assert.equal(view.getUint16(20, true), 1);
      assert.equal(view.getUint16(22, true), 1);
      assert.equal(view.getUint32(24, true), 16_000);
      assert.equal(view.getUint16(34, true), 16);
      inspected = true;
      return predictedInference(wav);
    }
  });
  assert.equal(inspected, true);
});

test("preserves unresolved phone regions without inventing a label", async () => {
  const result = await inferDH67LongAudioFile({}, new Blob([new Uint8Array([1, 2, 3])]), {
    ...makeOptions(makeAudioBuffer({ durationMs: 1_000 })),
    inferChunk: async (_model, wav) => unresolvedInference(wav)
  });
  assert.equal(result.segments.length, 0);
  assert.equal(result.unresolvedCandidates.length, 1);
  assert.equal(result.unresolvedCandidates[0].candidatePhone, null);
  assert.equal(result.unresolvedCandidates[0].reviewRequired, true);
  assert.equal(result.summary.totalUnresolvedFrames, 4);
});

test("reports progress in decode and sequential inference phases", async () => {
  const events = [];
  await inferDH67LongAudioFile({}, new Blob([new Uint8Array([1, 2, 3])]), {
    ...makeOptions(makeAudioBuffer({ durationMs: 1_000 })),
    onProgress: event => events.push(event)
  });
  assert.equal(events[0].phase, "decode");
  assert.ok(events.some(event => event.phase === "inference" && event.status === "started"));
  assert.equal(events.at(-1).phase, "complete");
  assert.equal(events.at(-1).percent, 1);
});

test("honors cancellation between sequential chunks", async () => {
  const signal = { aborted: false };
  let calls = 0;
  await assert.rejects(
    inferDH67LongAudioFile({}, new Blob([new Uint8Array([1, 2, 3])]), {
      ...makeOptions(makeAudioBuffer({ durationMs: 20_500 })),
      signal,
      inferChunk: async (_model, wav) => {
        calls++;
        return predictedInference(wav);
      },
      onProgress: event => {
        if (event.phase === "inference" && event.status === "completed" && event.chunkIndex === 0) {
          signal.aborted = true;
        }
      }
    }),
    error => error.code === "DH67_ABORTED"
  );
  assert.equal(calls, 1);
});

test("rejects invalid files, options, model and oversized decoded audio", async () => {
  const baseFile = new Blob([new Uint8Array([1, 2, 3])]);
  await assert.rejects(inferDH67LongAudioFile(null, baseFile, makeOptions(makeAudioBuffer())),
    error => error.code === "DH67_TRAINED_MODEL_REQUIRED");
  await assert.rejects(inferDH67LongAudioFile({}, baseFile, {
    ...makeOptions(makeAudioBuffer()), maxDurationMs: 700_000
  }), error => error.code === "DH67_MAX_DURATION_INVALID");
  await assert.rejects(inferDH67LongAudioFile({}, new Blob([new Uint8Array(2_000)]), {
    ...makeOptions(makeAudioBuffer()), maxFileBytes: 1_024
  }), error => error.code === "DH67_FILE_SIZE_LIMIT_EXCEEDED");
  const oversized = {
    numberOfChannels: 2,
    length: 15_000_001,
    sampleRate: 8_000,
    duration: 1_875.000125,
    getChannelData() { return new Float32Array(1); }
  };
  await assert.rejects(inferDH67LongAudioFile({}, baseFile, makeOptions(oversized)),
    error => error.code === "DH67_DECODED_MEMORY_BUDGET_EXCEEDED");
});

test("rejects malformed DH52 chunk inference results", async () => {
  await assert.rejects(
    inferDH67LongAudioFile({}, new Blob([new Uint8Array([1, 2, 3])]), {
      ...makeOptions(makeAudioBuffer({ durationMs: 1_000 })),
      inferChunk: async () => ({ schema: "wrong", frames: [], durationMs: 1_000, frameCount: 0 })
    }),
    error => error.code === "DH67_DH52_INFERENCE_RESULT_INVALID"
  );
});

test("rejects unsupported decoded channel counts", async () => {
  await assert.rejects(
    inferDH67LongAudioFile({}, new Blob([new Uint8Array([1, 2, 3])]), {
      ...makeOptions(makeAudioBuffer({ durationMs: 1_000, channels: 3 }))
    }),
    error => error.code === "DH67_DECODED_AUDIO_FORMAT_UNSUPPORTED"
  );
});
