/**
 * DH-56 — singing corpus coverage audit.
 * Audits reviewed recording metadata; it does not inspect audio or infer vocal traits.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const TECHNIQUES = new Set(["vibrato", "melisma", "portamento", "ornamentation", "legato", "staccato"]);
const ACCOMPANIMENT = new Set(["none", "low", "medium", "high"]);
const RANGES = new Set(["low", "mid", "high", "unknown"]);
const ENVIRONMENTS = new Set(["studio", "live", "home", "other"]);
const fail = code => { const error = new Error(code); error.code = code; throw error; };
const eligible = sample => sample.annotation.status === "approved" &&
  sample.rights.consentConfirmed === true &&
  /(^|[,;\s])evaluation($|[,;\s])/i.test(sample.rights.usageScope) &&
  ["singing", "mixed"].includes(sample.recording.mode);
const validDate = value => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z"));

function validateSplit(split, samples) {
  if (!split || split.method !== "SPEAKER_DISJOINT_HOLDOUT" ||
      !Array.isArray(split.trainSampleIds) || !Array.isArray(split.testSampleIds) ||
      !Array.isArray(split.trainSpeakerIds) || !Array.isArray(split.testSpeakerIds)) {
    fail("DH56_SPEAKER_DISJOINT_SPLIT_REQUIRED");
  }
  const train = new Set(split.trainSampleIds), test = new Set(split.testSampleIds);
  const trainSpeakers = new Set(split.trainSpeakerIds), testSpeakers = new Set(split.testSpeakerIds);
  if (train.size !== split.trainSampleIds.length || test.size !== split.testSampleIds.length ||
      [...train].some(id => test.has(id)) ||
      [...trainSpeakers].some(id => testSpeakers.has(id))) fail("DH56_SPLIT_LEAKAGE_OR_DUPLICATE");
  if (train.size + test.size !== samples.length ||
      samples.some(sample => train.has(sample.sampleId) === test.has(sample.sampleId))) {
    fail("DH56_SPLIT_SAMPLE_COVERAGE_INVALID");
  }
  const byId = new Map(samples.map(sample => [sample.sampleId, sample]));
  const actualTrain = [...new Set([...train].map(id => byId.get(id)?.recording.speakerId).filter(Boolean))].sort();
  const actualTest = [...new Set([...test].map(id => byId.get(id)?.recording.speakerId).filter(Boolean))].sort();
  if (JSON.stringify(actualTrain) !== JSON.stringify([...trainSpeakers].sort()) ||
      JSON.stringify(actualTest) !== JSON.stringify([...testSpeakers].sort())) fail("DH56_SPLIT_SPEAKER_MAPPING_INVALID");
  return { train, test };
}
function bucketCounts(profiles, selector, categories) {
  return Object.fromEntries(categories.map(category => {
    const matching = profiles.filter(profile => selector(profile).includes(category));
    return [category, {
      sampleCount: matching.length,
      speakerCount: new Set(matching.map(profile => profile.speakerId)).size
    }];
  }));
}
function summarize(profiles) {
  return {
    profileCount: profiles.length,
    uniqueSpeakerCount: new Set(profiles.map(profile => profile.speakerId)).size,
    accompaniment: bucketCounts(profiles, profile => [profile.accompaniment], [...ACCOMPANIMENT]),
    vocalRange: bucketCounts(profiles, profile => [profile.vocalRange], [...RANGES]),
    environment: bucketCounts(profiles, profile => [profile.environment], [...ENVIRONMENTS]),
    techniques: bucketCounts(profiles, profile => profile.techniques, [...TECHNIQUES])
  };
}

/**
 * profiles: [{sampleId, sourceAudioSha256, recordingKind, accompaniment,
 *   techniques, vocalRange, environment, reviewerId, reviewedOn}]
 */
export function auditDH56SingingCorpusCoverage({ manifest, split, profiles }) {
  const validation = validateCorpusManifest(manifest);
  if (!validation.ok) {
    const error = new Error("DH56_CORPUS_MANIFEST_INVALID");
    error.validation = validation;
    throw error;
  }
  if (!Array.isArray(profiles)) fail("DH56_PROFILES_ARRAY_REQUIRED");
  const eligibleSamples = manifest.samples.filter(eligible);
  if (!eligibleSamples.length) fail("DH56_NO_ELIGIBLE_SINGING_SAMPLES");
  const { train, test } = validateSplit(split, eligibleSamples);
  const byId = new Map(eligibleSamples.map(sample => [sample.sampleId, sample]));
  const seen = new Set(), accepted = [];
  for (const [index, profile] of profiles.entries()) {
    if (!profile || typeof profile.sampleId !== "string" || !byId.has(profile.sampleId)) fail("DH56_PROFILE_SAMPLE_UNKNOWN_" + index);
    if (seen.has(profile.sampleId)) fail("DH56_DUPLICATE_PROFILE_" + profile.sampleId);
    seen.add(profile.sampleId);
    const sample = byId.get(profile.sampleId);
    if (!SHA256.test(profile.sourceAudioSha256 ?? "") ||
        profile.sourceAudioSha256.toLowerCase() !== sample.audio.sha256.toLowerCase()) fail("DH56_SOURCE_AUDIO_HASH_MISMATCH_" + profile.sampleId);
    if (!["real_recording", "synthetic"].includes(profile.recordingKind)) fail("DH56_RECORDING_KIND_INVALID_" + profile.sampleId);
    if (!ACCOMPANIMENT.has(profile.accompaniment)) fail("DH56_ACCOMPANIMENT_INVALID_" + profile.sampleId);
    if (!RANGES.has(profile.vocalRange)) fail("DH56_VOCAL_RANGE_INVALID_" + profile.sampleId);
    if (!ENVIRONMENTS.has(profile.environment)) fail("DH56_ENVIRONMENT_INVALID_" + profile.sampleId);
    if (!Array.isArray(profile.techniques) ||
        profile.techniques.some(item => !TECHNIQUES.has(item)) ||
        new Set(profile.techniques).size !== profile.techniques.length) fail("DH56_TECHNIQUES_INVALID_" + profile.sampleId);
    if (typeof profile.reviewerId !== "string" || !profile.reviewerId.trim() ||
        !validDate(profile.reviewedOn)) fail("DH56_PROFILE_REVIEW_PROVENANCE_REQUIRED_" + profile.sampleId);
    accepted.push({
      sampleId: profile.sampleId,
      speakerId: sample.recording.speakerId,
      split: train.has(profile.sampleId) ? "train" : "test",
      recordingKind: profile.recordingKind,
      accompaniment: profile.accompaniment,
      techniques: [...profile.techniques].sort(),
      vocalRange: profile.vocalRange,
      environment: profile.environment
    });
  }
  const real = accepted.filter(profile => profile.recordingKind === "real_recording");
  const synthetic = accepted.filter(profile => profile.recordingKind === "synthetic");
  const missingProfileSampleIds = eligibleSamples.filter(sample => !seen.has(sample.sampleId)).map(sample => sample.sampleId).sort();
  const expected = {
    accompaniment: [...ACCOMPANIMENT],
    vocalRange: [...RANGES],
    environment: [...ENVIRONMENTS],
    techniques: [...TECHNIQUES]
  };
  const observed = {
    accompaniment: bucketCounts(real, profile => [profile.accompaniment], expected.accompaniment),
    vocalRange: bucketCounts(real, profile => [profile.vocalRange], expected.vocalRange),
    environment: bucketCounts(real, profile => [profile.environment], expected.environment),
    techniques: bucketCounts(real, profile => profile.techniques, expected.techniques)
  };
  const gaps = Object.fromEntries(Object.entries(observed).map(([dimension, buckets]) =>
    [dimension, Object.entries(buckets).filter(([, count]) => count.sampleCount === 0).map(([name]) => name)]));
  return {
    schema: "aivault.dh56.singing-corpus-coverage.v1",
    evaluator: "AIVAULT_DH56_REVIEWED_SINGING_CORPUS_COVERAGE_AUDIT",
    manifest: { datasetId: manifest.datasetId ?? null, eligibleSingingSampleCount: eligibleSamples.length },
    split: {
      method: split.method,
      trainSampleCount: train.size,
      testSampleCount: test.size,
      trainSpeakerCount: split.trainSpeakerIds.length,
      testSpeakerCount: split.testSpeakerIds.length,
      speakerOverlap: split.trainSpeakerIds.filter(id => split.testSpeakerIds.includes(id))
    },
    profileCoverage: {
      profiledSampleCount: accepted.length,
      missingProfileCount: missingProfileSampleIds.length,
      coverageRate: Number((accepted.length / eligibleSamples.length).toFixed(6)),
      missingProfileSampleIds
    },
    recordingKinds: {
      realRecording: summarize(real),
      synthetic: summarize(synthetic)
    },
    realRecordingCoverage: {
      accompaniment: observed.accompaniment,
      vocalRange: observed.vocalRange,
      environment: observed.environment,
      techniques: observed.techniques
    },
    unobservedRealRecordingCategories: gaps,
    claims: {
      audioAnalyzed: false,
      vocalTraitsInferred: false,
      realRecordingAccuracyEstablished: false,
      syntheticSamplesCountedAsReal: false,
      profileLabelsHumanReviewed: true
    },
    limitations: [
      "Coverage is based on human-reviewed metadata, not acoustic analysis.",
      "Declared accompaniment, vocal range, and technique labels are not independently verified by this module.",
      "Synthetic samples are reported separately and never included in real-recording coverage.",
      "An observed category is not evidence of adequate sample size, diversity, or model accuracy.",
      "Missing profiles and unobserved categories are reported; no sample data or target quotas are fabricated."
    ]
  };
}
