/**
 * DH-48 — SHA-256 integrity envelope for DH-47-trained DH-46-compatible weights.
 * Browser/Node WebCrypto only; no network, filesystem, persistence, or signing.
 */
import { DH46_MODEL_SCHEMA, inferDH46Sequence } from "./dh46-bidirectional-gru-runtime.mjs";
import { DH47_TRAINING_SCHEMA } from "./dh47-cpu-gru-trainer.mjs";

export const DH48_CHECKPOINT_SCHEMA = "aivault.dh48.model-checkpoint.v1";
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;

function canonicalize(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("DH48_NON_FINITE_NUMBER");
    return value;
  }
  if (typeof value !== "object") throw new TypeError("DH48_UNSUPPORTED_VALUE");
  if (seen.has(value)) throw new TypeError("DH48_CIRCULAR_VALUE");
  seen.add(value);
  let result;
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    result = Array.from(value, item => canonicalize(item, seen));
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError("DH48_PLAIN_OBJECT_REQUIRED");
    result = {};
    for (const key of Object.keys(value).sort()) {
      if (key === "__proto__" || key === "prototype" || key === "constructor") {
        throw new TypeError("DH48_UNSAFE_OBJECT_KEY");
      }
      result[key] = canonicalize(value[key], seen);
    }
  }
  seen.delete(value);
  return result;
}
function resolveCrypto(options) {
  const provider = options.cryptoProvider ?? globalThis.crypto;
  if (!provider?.subtle?.digest) throw new Error("DH48_WEBCRYPTO_SHA256_UNAVAILABLE");
  return provider;
}
function validateTrainedModel(model) {
  if (!model || model.schema !== DH46_MODEL_SCHEMA) throw new TypeError("DH48_DH46_MODEL_REQUIRED");
  if (!model.training || model.training.schema !== DH47_TRAINING_SCHEMA ||
      model.training.trainingStatus !== "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW") {
    throw new Error("DH48_DH47_TRAINING_PROVENANCE_REQUIRED");
  }
  if (model.training.weightsPersisted !== false) throw new Error("DH48_UNEXPECTED_PERSISTENCE_STATE");
  const split = model.training.speakerIds;
  if (!split || !Array.isArray(split.train) || !Array.isArray(split.validation) || !Array.isArray(split.test)) {
    throw new Error("DH48_SPEAKER_SPLIT_PROVENANCE_REQUIRED");
  }
  const groups = [split.train, split.validation, split.test];
  const flattened = groups.flat();
  if (flattened.length < 3 || new Set(flattened).size !== flattened.length ||
      groups.some(group => group.length === 0)) {
    throw new Error("DH48_SPEAKER_SPLIT_OVERLAP_OR_EMPTY");
  }
  if (!Array.isArray(model.training.sourceSampleIds) || model.training.sourceSampleIds.length < 1 ||
      !Array.isArray(model.training.sourceAudioSha256) ||
      model.training.sourceSampleIds.length !== model.training.sourceAudioSha256.length ||
      model.training.sourceAudioSha256.some(hash => !SHA256.test(String(hash).toLowerCase()))) {
    throw new Error("DH48_TRAINING_AUDIO_PROVENANCE_INVALID");
  }
  if (!Array.isArray(model.training.speakerIds.train) || model.training.speakerIds.train.length < 1) {
    throw new Error("DH48_TRAINING_SPEAKERS_REQUIRED");
  }
  // Reuse DH-46's tensor, normalization, label, and finite-value validation.
  inferDH46Sequence(model, [new Array(model.inputSize).fill(0)], { abstainThreshold: 0 });
  return true;
}
async function digestHex(cryptoProvider, text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await cryptoProvider.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}
function maxBytes(options) {
  const value = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (!Number.isSafeInteger(value) || value < 1024 || value > 64 * 1024 * 1024) {
    throw new RangeError("DH48_MAX_BYTES_INVALID");
  }
  return value;
}

/** Export a DH-47 trained model as a deterministic SHA-256 checksummed JSON string. */
export async function exportDH48Checkpoint(model, options = {}) {
  validateTrainedModel(model);
  const cryptoProvider = resolveCrypto(options);
  const limit = maxBytes(options);
  const payload = canonicalize({
    model,
    provenance: {
      trainingSchema: DH47_TRAINING_SCHEMA,
      modelSchema: DH46_MODEL_SCHEMA,
      sourceSampleIds: model.training.sourceSampleIds,
      sourceAudioSha256: model.training.sourceAudioSha256,
      speakerIds: model.training.speakerIds,
      weightsVerified: false
    }
  });
  const payloadText = JSON.stringify(payload);
  const sha256 = await digestHex(cryptoProvider, payloadText);
  const envelope = canonicalize({
    schema: DH48_CHECKPOINT_SCHEMA,
    digestAlgorithm: "SHA-256",
    digest: sha256,
    payload
  });
  const checkpoint = JSON.stringify(envelope);
  const bytes = new TextEncoder().encode(checkpoint).byteLength;
  if (bytes > limit) throw new RangeError("DH48_CHECKPOINT_SIZE_LIMIT_EXCEEDED");
  return {
    checkpoint,
    sha256,
    bytes,
    modelVersion: String(model.version ?? "unversioned"),
    integrity: "SHA256_CHECKSUMMED_NOT_SIGNED",
    weightsVerified: false,
    persisted: false
  };
}

/** Import only after size, schema, digest, provenance, and tensor checks succeed. */
export async function importDH48Checkpoint(checkpoint, options = {}) {
  if (typeof checkpoint !== "string" || !checkpoint.trim()) throw new TypeError("DH48_CHECKPOINT_STRING_REQUIRED");
  const limit = maxBytes(options);
  const byteLength = new TextEncoder().encode(checkpoint).byteLength;
  if (byteLength > limit) throw new RangeError("DH48_CHECKPOINT_SIZE_LIMIT_EXCEEDED");
  let envelope;
  try { envelope = JSON.parse(checkpoint); }
  catch { throw new SyntaxError("DH48_CHECKPOINT_JSON_INVALID"); }
  if (!envelope || envelope.schema !== DH48_CHECKPOINT_SCHEMA ||
      envelope.digestAlgorithm !== "SHA-256" || !SHA256.test(envelope.digest ?? "")) {
    throw new TypeError("DH48_CHECKPOINT_ENVELOPE_INVALID");
  }
  const cryptoProvider = resolveCrypto(options);
  const payload = canonicalize(envelope.payload);
  const actual = await digestHex(cryptoProvider, JSON.stringify(payload));
  if (actual !== envelope.digest) throw new Error("DH48_CHECKPOINT_DIGEST_MISMATCH");
  if (!payload.provenance || payload.provenance.trainingSchema !== DH47_TRAINING_SCHEMA ||
      payload.provenance.modelSchema !== DH46_MODEL_SCHEMA) {
    throw new Error("DH48_CHECKPOINT_PROVENANCE_INVALID");
  }
  validateTrainedModel(payload.model);
  if (JSON.stringify(payload.provenance.sourceSampleIds) !== JSON.stringify(payload.model.training.sourceSampleIds) ||
      JSON.stringify(payload.provenance.sourceAudioSha256) !== JSON.stringify(payload.model.training.sourceAudioSha256)) {
    throw new Error("DH48_CHECKPOINT_PROVENANCE_MISMATCH");
  }
  return {
    model: payload.model,
    sha256: actual,
    bytes: byteLength,
    integrity: {
      checksumVerified: true,
      signatureVerified: false,
      weightsVerified: false,
      persisted: false
    }
  };
}
