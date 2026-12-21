import { verifyDh80SourceAudioBytes } from "./dh80-source-audio-verification.mjs";
import { serializeDh79Checkpoint } from "./dh79-checkpoint-integrity.mjs";

const TARGET_RATE = 16000;
const MAX_PCM_SAMPLES = TARGET_RATE * 20;
const sourceSnapshotsByResult = new WeakMap();

function assert(ok, code, Type = TypeError) {
  if (!ok) throw new Type(code);
}
function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError("DH80_SOURCE_AUDIO_BYTES_REQUIRED");
}
function getEntry(map, id) {
  return map instanceof Map ? map.get(id) : map?.[id];
}
function resampleLinear(input, sourceRate) {
  assert(input && input.length > 0 && Number.isFinite(sourceRate) && sourceRate > 0,
    "DH80_DECODED_PCM_INVALID");
  const outputLength = Math.round(input.length * TARGET_RATE / sourceRate);
  assert(outputLength > 0 && outputLength <= MAX_PCM_SAMPLES,
    "DH80_DECODED_PCM_DURATION_INVALID", RangeError);
  if (sourceRate === TARGET_RATE) return new Float32Array(input);
  const output = new Float32Array(outputLength);
  const ratio = sourceRate / TARGET_RATE;
  for (let i = 0; i < outputLength; i++) {
    const position = i * ratio;
    const left = Math.min(input.length - 1, Math.floor(position));
    const right = Math.min(input.length - 1, left + 1);
    const fraction = Math.min(1, position - left);
    output[i] = input[left] * (1 - fraction) + input[right] * fraction;
  }
  return output;
}
function makeAudioContext(factory) {
  if (factory) return factory();
  const AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
  assert(typeof AudioContextCtor === "function", "DH80_AUDIO_CONTEXT_UNAVAILABLE");
  return new AudioContextCtor();
}

/**
 * Hashes each original byte stream, then decodes that exact byte stream through
 * the browser's native codec path. Only mono PCM at 16 kHz is emitted.
 * The decoded PCM is therefore bound to the bytes hashed in this same call.
 */
export async function decodeDh80VerifiedSourceAudioToPcm(
  manifest, sourceAudioBytesBySampleId,
  { includeMixed = false, cryptoProvider = globalThis.crypto,
    audioContextFactory, maxAudioBytes = 32 * 1024 * 1024,
    maxTotalAudioBytes = 256 * 1024 * 1024 } = {}
) {
  // Snapshot caller-owned bytes before the first asynchronous digest. The
  // exact private copies are used for both hashing and decode, closing the
  // mutation window between verification and AudioContext.decodeAudioData.
  const sourceSnapshots = Object.create(null);
  for (const sample of manifest.samples) {
    const entry = getEntry(sourceAudioBytesBySampleId, sample.sampleId);
    if (entry !== undefined && entry !== null) sourceSnapshots[sample.sampleId] = asBytes(entry).slice();
  }
  const sourceAudioVerification = await verifyDh80SourceAudioBytes(
    manifest, sourceSnapshots,
    { includeMixed, cryptoProvider, maxAudioBytes, maxTotalAudioBytes }
  );
  const context = makeAudioContext(audioContextFactory);
  const pcmBySampleId = {};
  try {
    for (const sample of manifest.samples) {
      const digest = sourceAudioVerification.hashesBySampleId[sample.sampleId];
      if (!digest) continue;
      assert(sample.audio.channels === 1, "DH80_MONO_SOURCE_AUDIO_REQUIRED", RangeError);
      const bytes = sourceSnapshots[sample.sampleId];
      // decodeAudioData may detach its input; give it an isolated copy.
      const buffer = bytes.slice().buffer;
      const decoded = await context.decodeAudioData(buffer);
      assert(decoded && decoded.numberOfChannels === 1,
        "DH80_DECODED_AUDIO_MUST_BE_MONO", RangeError);
      assert(Number.isFinite(decoded.sampleRate) && decoded.sampleRate > 0 &&
        typeof decoded.getChannelData === "function", "DH80_DECODED_AUDIO_BUFFER_INVALID");
      const sourcePcm = decoded.getChannelData(0);
      const durationMs = sourcePcm.length / decoded.sampleRate * 1000;
      assert(Math.abs(durationMs - sample.audio.durationMs) <= 100,
        "DH80_DECODED_AUDIO_DURATION_MISMATCH", RangeError);
      const pcm = resampleLinear(sourcePcm, decoded.sampleRate);
      for (let i = 0; i < pcm.length; i++) {
        assert(Number.isFinite(pcm[i]) && pcm[i] >= -1 && pcm[i] <= 1,
          "DH80_DECODED_PCM_SAMPLE_INVALID:" + i, RangeError);
      }
      pcmBySampleId[sample.sampleId] = Object.freeze({
        pcm, sampleRate: TARGET_RATE, sourceAudioSha256: digest
      });
    }
  } finally {
    if (typeof context.close === "function") await context.close();
  }
  const result = Object.freeze({
    pcmBySampleId: Object.freeze(pcmBySampleId),
    sourceAudioVerification,
    pcmDecodeBinding: "SAME_VERIFIED_SOURCE_BYTES_DECODED_IN_PROCESS",
    decodedSampleCount: Object.keys(pcmBySampleId).length,
    targetSampleRate: TARGET_RATE,
    channelPolicy: "MONO_ONLY",
    resampling: "LINEAR_INTERPOLATION",
    audioUploaded: false,
    rawAudioReturned: false
  });
  sourceSnapshotsByResult.set(result, sourceSnapshots);
  return result;
}

/** Complete local path: verify bytes, decode those bytes, compile, then train. */
export async function trainDh80CtcFromBrowserSourceBytes(
  manifest, sourceAudioBytesBySampleId, options = {}
) {
  const { trainDh80CtcFromVerifiedAudio } = await import("./dh80-source-audio-verification.mjs");
  const decoded = await decodeDh80VerifiedSourceAudioToPcm(
    manifest, sourceAudioBytesBySampleId, options
  );
  const trainingOptions = { ...options };
  delete trainingOptions.audioContextFactory;
  delete trainingOptions.cryptoProvider;
  delete trainingOptions.maxAudioBytes;
  delete trainingOptions.maxTotalAudioBytes;
  const trained = await trainDh80CtcFromVerifiedAudio(
    manifest, decoded.pcmBySampleId, sourceSnapshotsByResult.get(decoded), trainingOptions
  );
  const training = trained.training?.model ? Object.freeze({
    ...trained.training,
    provenance: Object.freeze({
      ...trained.training.provenance,
      sourceAudioIndependentlyHashed: true,
      sourceAudioHashAlgorithm: "SHA-256",
      pcmDecodeBinding: decoded.pcmDecodeBinding,
      sourceAudioVerification: decoded.sourceAudioVerification
    })
  }) : trained.training;
  // Persist only model parameters and auditable training metadata. Original
  // audio, decoded PCM, and annotation payloads are never embedded.
  const checkpoint = training?.model
    ? await serializeDh79Checkpoint(training, {
        sourceAudioVerification: decoded.sourceAudioVerification
      })
    : null;
  return Object.freeze({
    ...trained,
    training,
    checkpoint,
    sourceAudioVerification: decoded.sourceAudioVerification,
    pcmDecodeBinding: decoded.pcmDecodeBinding,
    decodedSampleCount: decoded.decodedSampleCount,
    audioUploaded: false,
    realCorpusVerified: false
  });
}
