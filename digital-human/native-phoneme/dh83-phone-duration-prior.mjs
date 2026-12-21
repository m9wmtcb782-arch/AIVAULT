/**
 * DH-83 — Human-reviewed phoneme duration prior compiler.
 *
 * Estimates per-phone log-normal duration statistics from approved DH-39
 * phoneme annotation boundaries. This is a transparent statistical prior,
 * not a neural model and not an automatic singing-duration recognizer.
 */
import { validateCorpusManifest, authorizeDh39SingingTrainingScope } from "./dh39-corpus-schema.mjs";

const finite = Number.isFinite;
const ARCHITECTURE = "AIVAULT_DH83_LOGNORMAL_PHONE_DURATION_V1";
function assert(ok, code, Type = TypeError) { if (!ok) throw new Type(code); }
function approved(sample) {
  return sample?.annotation?.status === "approved" &&
    sample?.rights?.consentConfirmed === true;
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
  const speakerIds = options.speakerIds;
  let speakerAllowlist = null;
  if (speakerIds !== undefined) {
    assert(Array.isArray(speakerIds) && speakerIds.length > 0 &&
      speakerIds.length <= 50 &&
      speakerIds.every(id => typeof id === "string" && id.trim()) &&
      new Set(speakerIds).size === speakerIds.length,
    "DH83_SPEAKER_ALLOWLIST_INVALID", RangeError);
    speakerAllowlist = new Set(speakerIds);
  }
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
    const scope = authorizeDh39SingingTrainingScope(sample, { includeMixed: options.includeMixed === true });
    assert(scope.ok, "DH83_" + scope.reason);
    const speakerId = sample.recording?.speakerId;
    assert(typeof speakerId === "string" && speakerId.trim(),
      "DH83_SPEAKER_ID_REQUIRED");
    if (speakerAllowlist && !speakerAllowlist.has(speakerId)) {
      rejectedSamples.push({ sampleId: sample.sampleId, reason: "SPEAKER_NOT_IN_TRAINING_SPLIT" });
      continue;
    }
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
      speakerCount: new Set(acceptedSamples.flatMap(id => {
        const sample = manifest.samples.find(item => item.sampleId === id);
        return sample ? [sample.recording.speakerId] : [];
      })).size,
      trainingSpeakerIds: [...new Set(manifest.samples
        .filter(sample => acceptedSamples.includes(sample.sampleId))
        .map(sample => sample.recording.speakerId))].sort(),
      speakerScope: speakerAllowlist
        ? "EXPLICIT_DH78_TRAINING_SPEAKER_ALLOWLIST"
        : "UNSCOPED_ALL_APPROVED_SINGING_SPEAKERS",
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


/**
 * Compile duration priors using only the training speakers recorded by DH-78.
 * Validation/test speakers are excluded to prevent their reviewed duration
 * annotations from leaking into the alignment prior used for evaluation.
 */
export function compileDh83PhoneDurationPriorForTrainingSplit(
  manifest, splitManifest, options = {}
) {
  assert(splitManifest?.leakageChecked === true &&
    splitManifest.speakers && typeof splitManifest.speakers === "object",
  "DH83_DH78_SPLIT_MANIFEST_REQUIRED");
  assert(options && typeof options === "object" &&
    options.speakerIds === undefined,
  "DH83_SPEAKER_ALLOWLIST_MUST_COME_FROM_DH78", TypeError);
  const { train, validation, test } = splitManifest.speakers;
  const partitions = { train, validation, test };
  for (const [name, ids] of Object.entries(partitions)) {
    assert(Array.isArray(ids) && ids.length > 0 &&
      ids.every(id => typeof id === "string" && id.trim()) &&
      new Set(ids).size === ids.length,
    "DH83_DH78_SPLIT_PARTITION_INVALID:" + name);
  }
  const seenSpeakers = new Set();
  for (const ids of Object.values(partitions)) {
    for (const id of ids) {
      assert(!seenSpeakers.has(id), "DH83_DH78_SPLIT_SPEAKER_LEAKAGE");
      seenSpeakers.add(id);
    }
  }

  // Bind the split to the exact DH-80 records used by DH-78. A bare
  // { leakageChecked: true } flag is not sufficient provenance.
  assert(splitManifest.samples && typeof splitManifest.samples === "object",
    "DH83_DH78_SPLIT_SAMPLE_PROVENANCE_REQUIRED");
  const manifestById = new Map(manifest.samples.map(sample => [sample.sampleId, sample]));
  const seenSampleIds = new Set();
  const seenAudioHashes = new Set();
  for (const [partition, speakerIds] of Object.entries(partitions)) {
    const refs = splitManifest.samples[partition];
    assert(Array.isArray(refs) && refs.length > 0,
      "DH83_DH78_SPLIT_SAMPLE_PARTITION_INVALID:" + partition);
    const expectedSpeakers = new Set(speakerIds);
    const representedSpeakers = new Set();
    for (const ref of refs) {
      assert(ref && typeof ref.sampleId === "string" &&
        typeof ref.speakerId === "string" &&
        /^[a-f0-9]{64}$/i.test(ref.sourceAudioSha256 || ""),
      "DH83_DH78_SPLIT_SAMPLE_REF_INVALID:" + partition);
      assert(!seenSampleIds.has(ref.sampleId),
        "DH83_DH78_SPLIT_SAMPLE_ID_LEAKAGE");
      seenSampleIds.add(ref.sampleId);
      const hash = ref.sourceAudioSha256.toLowerCase();
      assert(!seenAudioHashes.has(hash),
        "DH83_DH78_SPLIT_AUDIO_HASH_LEAKAGE");
      seenAudioHashes.add(hash);
      assert(expectedSpeakers.has(ref.speakerId),
        "DH83_DH78_SPLIT_SAMPLE_SPEAKER_MISMATCH");
      const source = manifestById.get(ref.sampleId);
      assert(source &&
        source.recording?.speakerId === ref.speakerId &&
        source.audio?.sha256?.toLowerCase() === hash,
      "DH83_DH78_SPLIT_SAMPLE_SOURCE_MISMATCH");
      representedSpeakers.add(ref.speakerId);
    }
    assert(speakerIds.every(id => representedSpeakers.has(id)),
      "DH83_DH78_SPLIT_SPEAKER_WITHOUT_SOURCE_SAMPLE");
  }

  const result = compileDh83PhoneDurationPrior(manifest, {
    ...options, speakerIds: train
  });
  const included = new Set(result.source.trainingSpeakerIds);
  assert(train.every(id => included.has(id)),
    "DH83_DH78_TRAINING_SPEAKER_MISSING_FROM_PRIOR");
  return Object.freeze({
    ...result,
    source: Object.freeze({
      ...result.source,
      splitBinding: Object.freeze({
        method: "DH78_SPEAKER_AND_SAMPLE_PROVENANCE",
        trainingSpeakerIds: train.slice(),
        trainingSampleIds: splitManifest.samples.train.map(x => x.sampleId),
        validationSpeakerCount: validation.length,
        validationSampleCount: splitManifest.samples.validation.length,
        testSpeakerCount: test.length,
        testSampleCount: splitManifest.samples.test.length
      })
    })
  });
}
