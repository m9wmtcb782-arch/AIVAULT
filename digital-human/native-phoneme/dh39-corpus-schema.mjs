/**
 * DH-39 AIVAULT-native speech corpus manifest and annotation validator.
 * Metadata/annotation infrastructure only; it does not record, upload, or transcribe audio.
 */
const SHA256 = /^[a-f0-9]{64}$/i;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{2,127}$/;
const ALLOWED_RIGHTS = new Set(["original_recording", "explicit_consent", "public_domain", "licensed"]);
const ALLOWED_REVIEW = new Set(["draft", "needs_review", "approved", "rejected"]);

function issue(path, code, detail) {
  return { path, code, ...(detail ? { detail } : {}) };
}

function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value + "T00:00:00Z"));
}

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

export function validateCorpusSample(sample) {
  const errors = [];
  if (!sample || typeof sample !== "object" || Array.isArray(sample)) {
    return { ok: false, errors: [issue("$", "SAMPLE_OBJECT_REQUIRED")] };
  }
  if (sample.schemaVersion !== "1.0.0") errors.push(issue("$.schemaVersion", "UNSUPPORTED_SCHEMA_VERSION"));
  if (!validId(sample.sampleId)) errors.push(issue("$.sampleId", "SAMPLE_ID_INVALID"));
  if (!sample.audio || typeof sample.audio !== "object") {
    errors.push(issue("$.audio", "AUDIO_METADATA_REQUIRED"));
  } else {
    if (!SHA256.test(sample.audio.sha256 ?? "")) errors.push(issue("$.audio.sha256", "SHA256_REQUIRED"));
    if (!Number.isInteger(sample.audio.durationMs) || sample.audio.durationMs <= 0) errors.push(issue("$.audio.durationMs", "POSITIVE_DURATION_REQUIRED"));
    if (![8000, 16000, 22050, 24000, 44100, 48000].includes(sample.audio.sampleRateHz)) errors.push(issue("$.audio.sampleRateHz", "UNSUPPORTED_SAMPLE_RATE"));
    if (![1, 2].includes(sample.audio.channels)) errors.push(issue("$.audio.channels", "CHANNEL_COUNT_INVALID"));
    if (!["wav", "flac", "ogg", "mp3", "m4a", "webm"].includes(sample.audio.container)) errors.push(issue("$.audio.container", "AUDIO_CONTAINER_INVALID"));
  }
  if (!sample.rights || typeof sample.rights !== "object") {
    errors.push(issue("$.rights", "RIGHTS_DECLARATION_REQUIRED"));
  } else {
    if (!ALLOWED_RIGHTS.has(sample.rights.basis)) errors.push(issue("$.rights.basis", "RIGHTS_BASIS_INVALID"));
    if (typeof sample.rights.evidenceRef !== "string" || !sample.rights.evidenceRef.trim()) errors.push(issue("$.rights.evidenceRef", "RIGHTS_EVIDENCE_REFERENCE_REQUIRED"));
    if (typeof sample.rights.usageScope !== "string" || !sample.rights.usageScope.trim()) errors.push(issue("$.rights.usageScope", "USAGE_SCOPE_REQUIRED"));
    if (sample.rights.consentConfirmed !== true) errors.push(issue("$.rights.consent_not_confirmed", "CONSENT_NOT_CONFIRMED"));
  }
  if (!sample.recording || typeof sample.recording !== "object") {
    errors.push(issue("$.recording", "RECORDING_METADATA_REQUIRED"));
  } else {
    if (typeof sample.recording.language !== "string" || !sample.recording.language.trim()) errors.push(issue("$.recording.language", "LANGUAGE_REQUIRED"));
    if (typeof sample.recording.speakerId !== "string" || !sample.recording.speakerId.trim()) errors.push(issue("$.recording.speakerId", "PSEUDONYMOUS_SPEAKER_ID_REQUIRED"));
    if (sample.recording.speakerId && /(^|[._:-])(name|email|phone|address)([._:-]|$)/i.test(sample.recording.speakerId)) {
      errors.push(issue("$.recording.speakerId", "POTENTIAL_DIRECT_IDENTIFIER"));
    }
    if (!["speech", "singing", "mixed"].includes(sample.recording.mode)) errors.push(issue("$.recording.mode", "RECORDING_MODE_INVALID"));
    if (!validDate(sample.recording.recordedOn)) errors.push(issue("$.recording.recordedOn", "RECORDING_DATE_INVALID"));
  }
  if (!sample.transcript || typeof sample.transcript.text !== "string" || !sample.transcript.text.trim()) {
    errors.push(issue("$.transcript.text", "TRANSCRIPT_REQUIRED"));
  }
  if (!sample.annotation || typeof sample.annotation !== "object") {
    errors.push(issue("$.annotation", "ANNOTATION_REQUIRED"));
  } else {
    if (!ALLOWED_REVIEW.has(sample.annotation.status)) errors.push(issue("$.annotation.status", "ANNOTATION_STATUS_INVALID"));
    if (!Array.isArray(sample.annotation.units)) errors.push(issue("$.annotation.units", "ANNOTATION_UNITS_ARRAY_REQUIRED"));
    else {
      let previousEnd = 0;
      sample.annotation.units.forEach((unit, index) => {
        const path = "$.annotation.units[" + index + "]";
        if (!unit || typeof unit !== "object") {
          errors.push(issue(path, "ANNOTATION_UNIT_OBJECT_REQUIRED"));
          return;
        }
        if (!Number.isFinite(unit.startMs) || !Number.isFinite(unit.endMs) ||
            unit.startMs < 0 || unit.endMs <= unit.startMs ||
            unit.endMs > (sample.audio?.durationMs ?? 0)) {
          errors.push(issue(path, "TIME_RANGE_INVALID"));
        }
        if (index > 0 && Number.isFinite(unit.startMs) && unit.startMs < previousEnd) {
          errors.push(issue(path, "OVERLAPPING_OR_UNSORTED_UNIT"));
        }
        if (Number.isFinite(unit.endMs)) previousEnd = unit.endMs;
        if (typeof unit.text !== "string" || !unit.text.trim()) errors.push(issue(path + ".text", "UNIT_TEXT_REQUIRED"));
        if (typeof unit.phone !== "string" || !unit.phone.trim()) errors.push(issue(path + ".phone", "PHONE_LABEL_REQUIRED"));
        if (!Number.isInteger(unit.tone) || unit.tone < 1 || unit.tone > 5) errors.push(issue(path + ".tone", "TONE_1_TO_5_REQUIRED"));
        if (typeof unit.confidence !== "number" || unit.confidence < 0 || unit.confidence > 1) errors.push(issue(path + ".confidence", "CONFIDENCE_0_TO_1_REQUIRED"));
      });
    }
    if (!sample.annotation.provenance || typeof sample.annotation.provenance.annotatorId !== "string" ||
        !sample.annotation.provenance.annotatorId.trim()) {
      errors.push(issue("$.annotation.provenance.annotatorId", "ANNOTATOR_ID_REQUIRED"));
    }
    if (!validDate(sample.annotation.provenance?.annotatedOn)) {
      errors.push(issue("$.annotation.provenance.annotatedOn", "ANNOTATION_DATE_INVALID"));
    }
    if (sample.annotation.status === "approved" &&
        (!sample.annotation.provenance?.reviewerId || !validDate(sample.annotation.provenance?.reviewedOn))) {
      errors.push(issue("$.annotation.provenance", "APPROVAL_REQUIRES_REVIEWER_AND_DATE"));
    }
  }
  return { ok: errors.length === 0, errors, sampleId: sample.sampleId ?? null };
}

export function validateCorpusManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { ok: false, errors: [issue("$", "MANIFEST_OBJECT_REQUIRED")] };
  }
  if (manifest.schemaVersion !== "1.0.0") errors.push(issue("$.schemaVersion", "UNSUPPORTED_SCHEMA_VERSION"));
  if (!Array.isArray(manifest.samples)) errors.push(issue("$.samples", "SAMPLES_ARRAY_REQUIRED"));
  else {
    const ids = new Set();
    manifest.samples.forEach((sample, index) => {
      const result = validateCorpusSample(sample);
      result.errors.forEach(item => errors.push(issue("$.samples[" + index + "]" + item.path.slice(1), item.code)));
      if (sample?.sampleId && ids.has(sample.sampleId)) errors.push(issue("$.samples[" + index + "].sampleId", "DUPLICATE_SAMPLE_ID"));
      if (sample?.sampleId) ids.add(sample.sampleId);
    });
  }
  return { ok: errors.length === 0, errors, sampleCount: manifest.samples?.length ?? 0 };
}

export function createEmptyCorpusManifest() {
  return {
    schemaVersion: "1.0.0",
    datasetId: "aivault-native-speech-corpus",
    createdAt: new Date().toISOString(),
    samples: []
  };
}


/** Exact domain-specific rights vocabulary; generic training scope is insufficient. */
export const DH39_SINGING_TRAINING_SCOPE = Object.freeze({
  SINGING: "singing_model_training",
  MIXED: "mixed_speech_singing_model_training"
});
export function authorizeDh39SingingTrainingScope(sample, { includeMixed = false } = {}) {
  const scopes = typeof sample?.rights?.usageScope === "string"
    ? sample.rights.usageScope.split(/[;,|]/).map(x => x.trim().toLowerCase().replace(/[\\s-]+/g, "_"))
    : [];
  if (sample?.recording?.mode === "singing") {
    return scopes.includes(DH39_SINGING_TRAINING_SCOPE.SINGING)
      ? { ok: true, scope: DH39_SINGING_TRAINING_SCOPE.SINGING }
      : { ok: false, reason: "SINGING_TRAINING_SCOPE_REQUIRED" };
  }
  if (sample?.recording?.mode === "mixed") {
    if (!includeMixed) return { ok: false, reason: "MIXED_RECORDING_OPT_IN_REQUIRED" };
    return scopes.includes(DH39_SINGING_TRAINING_SCOPE.MIXED)
      ? { ok: true, scope: DH39_SINGING_TRAINING_SCOPE.MIXED }
      : { ok: false, reason: "MIXED_SPEECH_SINGING_TRAINING_SCOPE_REQUIRED" };
  }
  return { ok: false, reason: "SINGING_OR_MIXED_RECORDING_REQUIRED" };
}
