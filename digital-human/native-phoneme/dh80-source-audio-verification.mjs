import { validateCorpusManifest, authorizeDh39SingingTrainingScope } from "./dh39-corpus-schema.mjs";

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
function isTrainingCandidate(sample, includeMixed) {
  const approved = sample.annotation?.status === "approved" &&
    sample.rights?.consentConfirmed === true;
  const modeAllowed = sample.recording?.mode === "singing" ||
    (includeMixed === true && sample.recording?.mode === "mixed");
  return approved && modeAllowed;
}
async function sha256(bytes, cryptoProvider) {
  const digest = await cryptoProvider.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}

/** Independently hashes original compressed bytes; returns hashes only. */
export async function verifyDh80SourceAudioBytes(
  manifest, sourceAudioBytesBySampleId,
  { includeMixed = false, cryptoProvider = globalThis.crypto,
    maxAudioBytes = 32 * 1024 * 1024, maxTotalAudioBytes = 256 * 1024 * 1024 } = {}
) {
  const validation = validateCorpusManifest(manifest);
  assert(validation.ok, "DH80_CORPUS_MANIFEST_INVALID");
  assert(sourceAudioBytesBySampleId && typeof sourceAudioBytesBySampleId === "object",
    "DH80_SOURCE_AUDIO_MAP_REQUIRED");
  assert(cryptoProvider?.subtle?.digest, "DH80_WEBCRYPTO_SHA256_UNAVAILABLE");
  assert(Number.isInteger(maxAudioBytes) && maxAudioBytes > 0 &&
    Number.isInteger(maxTotalAudioBytes) && maxTotalAudioBytes >= maxAudioBytes,
    "DH80_AUDIO_HASH_LIMIT_INVALID", RangeError);
  const verified = {}, contentOwners = new Map();
  let totalBytes = 0, verifiedBytes = 0;
  for (const sample of manifest.samples) {
    if (!isTrainingCandidate(sample, includeMixed)) continue;
    const scope = authorizeDh39SingingTrainingScope(sample, { includeMixed });
    assert(scope.ok, "DH80_" + scope.reason);
    const raw = getEntry(sourceAudioBytesBySampleId, sample.sampleId);
    assert(raw !== undefined, "DH80_SOURCE_AUDIO_BYTES_MISSING:" + sample.sampleId);
    const bytes = asBytes(raw);
    assert(bytes.byteLength > 0 && bytes.byteLength <= maxAudioBytes,
      "DH80_SOURCE_AUDIO_SIZE_INVALID:" + sample.sampleId, RangeError);
    totalBytes += bytes.byteLength;
    assert(totalBytes <= maxTotalAudioBytes, "DH80_TOTAL_SOURCE_AUDIO_LIMIT_EXCEEDED", RangeError);
    const digest = await sha256(bytes, cryptoProvider);
    const previous = contentOwners.get(digest);
    assert(previous === undefined,
      "DH80_DUPLICATE_SOURCE_AUDIO_CONTENT:" + previous + ":" + sample.sampleId);
    contentOwners.set(digest, sample.sampleId);
    assert(digest === String(sample.audio.sha256 || "").toLowerCase(),
      "DH80_SOURCE_AUDIO_SHA256_MISMATCH:" + sample.sampleId);
    verified[sample.sampleId] = digest;
    verifiedBytes += bytes.byteLength;
  }
  return Object.freeze({
    algorithm: "SHA-256", independentlyHashed: true, duplicateContentRejected: true,
    verifiedSampleCount: Object.keys(verified).length, verifiedBytes,
    hashesBySampleId: Object.freeze(verified), rawAudioReturned: false, audioUploaded: false,
    pcmDecodeBinding: "NOT_INDEPENDENTLY_VERIFIED"
  });
}

/**
 * Strict entry point. Original source bytes are independently hashed before
 * caller-supplied PCM is compiled. This does not prove the PCM was decoded
 * from those exact source bytes.
 */
export async function compileDh80CtcSamplesWithVerifiedAudio(
  manifest, pcmBySampleId, sourceAudioBytesBySampleId, options = {}
) {
  const { compileDh80CtcSamples } = await import("./dh80-local-pcm-ctc-corpus.mjs");
  const verification = await verifyDh80SourceAudioBytes(
    manifest, sourceAudioBytesBySampleId, options
  );
  const boundPcm = {};
  for (const [sampleId, digest] of Object.entries(verification.hashesBySampleId)) {
    const entry = getEntry(pcmBySampleId, sampleId);
    assert(entry, "DH80_LOCAL_PCM_NOT_PROVIDED:" + sampleId);
    boundPcm[sampleId] = { ...entry, sourceAudioSha256: digest };
  }
  const compiled = compileDh80CtcSamples(manifest, boundPcm, options);
  return Object.freeze({
    ...compiled, sourceAudioVerification: verification,
    provenance: Object.freeze({
      ...compiled.provenance, sourceAudioIndependentlyHashed: true,
      sourceAudioHashAlgorithm: "SHA-256",
      pcmDecodeBinding: "NOT_INDEPENDENTLY_VERIFIED"
    })
  });
}

/** Strict local end-to-end entry point: hash original bytes, compile PCM, then
 * enforce DH-78 corpus readiness before any model weights are initialized. */
export async function trainDh80CtcFromVerifiedAudio(
  manifest, pcmBySampleId, sourceAudioBytesBySampleId, options = {}
) {
  const { trainDh78CtcModel } = await import("./dh78-ctc-sequence-trainer.mjs");
  const compiled = await compileDh80CtcSamplesWithVerifiedAudio(
    manifest, pcmBySampleId, sourceAudioBytesBySampleId, options
  );
  const trainingOptions = { ...options };
  delete trainingOptions.includeMixed;
  delete trainingOptions.cryptoProvider;
  delete trainingOptions.maxAudioBytes;
  delete trainingOptions.maxTotalAudioBytes;
  const training = trainDh78CtcModel(compiled.samples, trainingOptions);
  return Object.freeze({
    status: training.status ?? "EXPERIMENTAL_TRAINING_COMPLETED",
    compiledSummary: compiled.summary,
    sourceAudioVerification: compiled.sourceAudioVerification,
    readiness: training.readiness,
    training,
    modelTraining: training.modelTraining === true,
    audioUploaded: false,
    deployment: false,
    realCorpusVerified: false
  });
}
