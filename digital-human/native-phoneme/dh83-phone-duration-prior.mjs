/**
 * DH-83 — Human-reviewed phoneme duration prior compiler.
 *
 * Estimates per-phone log-normal duration statistics from approved DH-39
 * phoneme annotation boundaries. This is a transparent statistical prior,
 * not a neural model and not an automatic singing-duration recognizer.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";

const finite = Number.isFinite;
const ARCHITECTURE = "AIVAULT_DH83_LOGNORMAL_PHONE_DURATION_V1";
function assert(ok, code, Type = TypeError) { if (!ok) throw new Type(code); }
function approved(sample) {
  return sample?.annotation?.status === "approved" &&
    sample?.rights?.consentConfirmed === true &&
    /(^|[^a-z])training([^a-z]|$)/i.test(String(sample.rights?.usageScope || ""));
}
function allowedRecordingMode(sample, includeMixed) {
  return sample?.recording?.mode === "singing" ||
    (includeMixed === true && sample?.recording?.mode === "mixed");
}

/**
 * Compile phone-duration priors from reviewed DH-39 annotation units.
 * Requires at least two observations from at least two speakers for every
 * phone. No fallback distribution is fabricated for under-observed phones.
 */
export function compileDh83PhoneDurationPrior(manifest, options = {}) {
  const validation = validateCorpusManifest(manifest);
  assert(validation.ok, "DH83_CORPUS_MANIFEST_INVALID");
  assert(Array.isArray(manifest.samples) && manifest.samples.length > 0 &&
    manifest.samples.length <= 10000, "DH83_CORPUS_SAMPLE_LIMIT", RangeError);
  const minObservations = options.minObservationsPerPhone ?? 2;
  const minSpeakers = options.minSpeakersPerPhone ?? 2;
  const varianceFloor = options.varianceFloor ?? 0.04;
  const hopMs = options.hopMs ?? 10;
  assert(Number.isInteger(minObservations) && minObservations >= 2 &&
    minObservations <= 100, "DH83_MIN_OBSERVATIONS_INVALID", RangeError);
  assert(Number.isInteger(minSpeakers) && minSpeakers >= 2 &&
    minSpeakers <= 50, "DH83_MIN_SPEAKERS_INVALID", RangeError);
  assert(finite(varianceFloor) && varianceFloor > 0 && varianceFloor <= 2,
    "DH83_VARIANCE_FLOOR_INVALID", RangeError);
  assert(finite(hopMs) && hopMs > 0 && hopMs <= 100,
    "DH83_HOP_MS_INVALID", RangeError);

  const byPhone = new Map();
  const acceptedSamples = [];
  const rejectedSamples = [];
  for (const sample of manifest.samples) {
    if (!approved(sample)) {
      rejectedSamples.push({ sampleId: sample.sampleId, reason: "RIGHTS_OR_ANNOTATION_NOT_APPROVED" });
      continue;
    }
    if (!allowedRecordingMode(sample, options.includeMixed === true)) {
      rejectedSamples.push({ sampleId: sample.sampleId, reason: "RECORDING_MODE_NOT_ALLOWED_FOR_SINGING_DURATION_PRIOR" });
      continue;
    }
    const speakerId = sample.recording?.speakerId;
    assert(typeof speakerId === "string" && speakerId.trim(),
      "DH83_SPEAKER_ID_REQUIRED");
    const units = sample.annotation?.units;
    assert(Array.isArray(units) && units.length > 0,
      "DH83_ANNOTATION_UNITS_REQUIRED");
    let validUnits = 0;
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      assert(unit && (unit.kind === undefined || unit.kind === "phoneme"),
        "DH83_ONLY_PHONEME_UNITS_SUPPORTED:" + sample.sampleId + ":" + i);
      assert(typeof unit.phone === "string" && unit.phone.trim() &&
        finite(unit.startMs) && finite(unit.endMs) &&
        unit.startMs >= 0 && unit.endMs > unit.startMs &&
        unit.endMs <= sample.audio.durationMs + 1,
      "DH83_ANNOTATION_BOUNDARY_INVALID:" + sample.sampleId + ":" + i);
      const durationSeconds = (unit.endMs - unit.startMs) / 1000;
      assert(durationSeconds >= 0.005 && durationSeconds <= 10,
        "DH83_PHONE_DURATION_OUT_OF_RANGE:" + sample.sampleId + ":" + i);
      if (!byPhone.has(unit.phone)) byPhone.set(unit.phone, []);
      byPhone.get(unit.phone).push({
        sampleId: sample.sampleId,
        speakerId,
        durationSeconds,
        logSeconds: Math.log(durationSeconds)
      });
      validUnits++;
    }
    if (validUnits) acceptedSamples.push(sample.sampleId);
  }
  assert(byPhone.size >= 2, "DH83_PHONE_INVENTORY_TOO_SMALL");
  const phoneInventory = [...byPhone.keys()].sort();
  const statistics = phoneInventory.map(phone => {
    const observations = byPhone.get(phone);
    const speakers = [...new Set(observations.map(x => x.speakerId))];
    assert(observations.length >= minObservations,
      "DH83_INSUFFICIENT_PHONE_OBSERVATIONS:" + phone);
    assert(speakers.length >= minSpeakers,
      "DH83_INSUFFICIENT_PHONE_SPEAKERS:" + phone);
    const mean = observations.reduce((sum, x) => sum + x.logSeconds, 0) /
      observations.length;
    const sampleVariance = observations.reduce((sum, x) =>
      sum + (x.logSeconds - mean) ** 2, 0) /
      Math.max(1, observations.length - 1);
    return Object.freeze({
      phone,
      phoneId: phoneInventory.indexOf(phone),
      meanLogSeconds: mean,
      varianceLogSeconds: Math.max(varianceFloor, sampleVariance),
      observationCount: observations.length,
      speakerCount: speakers.length,
      unseen: false
    });
  });
  return Object.freeze({
    schemaVersion: "1.0.0",
    architecture: ARCHITECTURE,
    method: "DH83_DH39_REVIEWED_LOGNORMAL_PHONE_DURATION_PRIORS",
    phoneInventory,
    statistics,
    hopMs,
    source: {
      corpusDatasetId: String(manifest.datasetId || "UNSPECIFIED"),
      acceptedSampleIds: acceptedSamples,
      rejectedSamples,
      observationCount: statistics.reduce((sum, x) => sum + x.observationCount, 0),
      speakerCount: new Set(manifest.samples
        .filter(sample => approved(sample) && allowedRecordingMode(sample, options.includeMixed === true))
        .map(sample => sample.recording.speakerId)).size,
      rightsGate: "DECLARATIONS_ONLY",
      annotationsHumanReviewedByManifest: true,
      realCorpusIndependentlyVerified: false,
      recordingModes: [...new Set(manifest.samples.filter(sample =>
        approved(sample) && allowedRecordingMode(sample, options.includeMixed === true)
      ).map(sample => sample.recording.mode))],
      mixedModeIncluded: options.includeMixed === true
    },
    estimation: {
      distribution: "LOGNORMAL",
      varianceFloor,
      minObservationsPerPhone: minObservations,
      minSpeakersPerPhone: minSpeakers
    },
    modelTraining: false,
    modelEstimation: true,
    requiresHumanReview: true,
    limitations: [
      "Duration priors are estimated from caller-supplied, approved DH-39 annotation boundaries.",
      "The compiler checks manifest declarations but does not independently verify annotator identity, consent evidence, or recording rights.",
      "Log-normal statistics are priors for alignment, not a learned acoustic model or singing-specific duration predictor.",
      "Representative singing, tempo, phonetic context, sustained vowels, melisma, and accompaniment coverage are NOT VERIFIED."
    ]
  });
}
