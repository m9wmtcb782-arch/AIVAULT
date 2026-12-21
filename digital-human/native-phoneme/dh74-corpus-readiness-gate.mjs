/**
 * DH-74 speaker-diverse corpus readiness gate for DH-65 experiments.
 * It does not certify rights or guarantee generalization; it enforces declared minimums.
 */
import { auditDh73SpeakerPartitions } from "./dh73-ctc-reference-validation.mjs";

function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}

export function evaluateDh74CorpusReadiness({
  samples,
  splitManifest,
  minSpeakersPerPartition = 2,
  minSamplesPerSpeaker = 2
} = {}) {
  assert(Number.isInteger(minSpeakersPerPartition) &&
    minSpeakersPerPartition >= 1 && minSpeakersPerPartition <= 1000,
  "MIN_SPEAKERS_POLICY_INVALID");
  assert(Number.isInteger(minSamplesPerSpeaker) &&
    minSamplesPerSpeaker >= 1 && minSamplesPerSpeaker <= 10000,
  "MIN_SAMPLES_PER_SPEAKER_POLICY_INVALID");

  const audit = auditDh73SpeakerPartitions({ samples, splitManifest });
  const assigned = [
    ...splitManifest.sampleIds.train,
    ...splitManifest.sampleIds.validation,
    ...splitManifest.sampleIds.test
  ];
  assert(new Set(assigned).size === assigned.length,
    "SAMPLE_ASSIGNED_TO_MULTIPLE_PARTITIONS");
  assert(assigned.length === samples.length &&
    samples.every(sample => assigned.includes(sample.sampleId)),
  "CORPUS_SAMPLE_ASSIGNMENT_INCOMPLETE");

  const byId = new Map(samples.map(sample => [sample.sampleId, sample]));
  const partitions = {};
  const failures = [];
  const sourceHashOwners = new Map();
  for (const sample of samples) {
    const hash = typeof sample.sourceAudioSha256 === "string"
      ? sample.sourceAudioSha256.toLowerCase() : "";
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      failures.push({ code: "SOURCE_AUDIO_HASH_INVALID", sampleId: sample.sampleId });
      continue;
    }
    const owner = sourceHashOwners.get(hash);
    if (owner !== undefined && owner !== sample.speakerId) {
      failures.push({
        code: "SOURCE_AUDIO_CROSSES_SPEAKERS",
        sampleIds: samples.filter(item =>
          typeof item.sourceAudioSha256 === "string" &&
          item.sourceAudioSha256.toLowerCase() === hash
        ).map(item => item.sampleId)
      });
    } else {
      sourceHashOwners.set(hash, sample.speakerId);
    }
  }
  for (const name of ["train", "validation", "test"]) {
    const recordingsBySpeaker = new Map();
    const samplesBySpeaker = new Map();
    for (const id of splitManifest.sampleIds[name]) {
      const sample = byId.get(id);
      samplesBySpeaker.set(sample.speakerId,
        (samplesBySpeaker.get(sample.speakerId) || 0) + 1);
      if (!recordingsBySpeaker.has(sample.speakerId)) {
        recordingsBySpeaker.set(sample.speakerId, new Set());
      }
      if (typeof sample.sourceAudioSha256 === "string" &&
          /^[a-f0-9]{64}$/i.test(sample.sourceAudioSha256)) {
        recordingsBySpeaker.get(sample.speakerId).add(sample.sourceAudioSha256.toLowerCase());
      }
    }
    const speakerCounts = [...recordingsBySpeaker.entries()]
      .map(([speakerId, hashes]) => ({
        speakerId,
        sampleCount: samplesBySpeaker.get(speakerId),
        uniqueRecordingCount: hashes.size
      }))
      .sort((a, b) => a.speakerId.localeCompare(b.speakerId));
    const underSampled = speakerCounts.filter(item =>
      item.uniqueRecordingCount < minSamplesPerSpeaker
    );
    partitions[name] = {
      speakerCount: speakerCounts.length,
      sampleCount: splitManifest.sampleIds[name].length,
      speakerCounts,
      underSampledSpeakers: underSampled.map(item => item.speakerId)
    };
    if (speakerCounts.length < minSpeakersPerPartition) {
      failures.push({
        code: "INSUFFICIENT_SPEAKERS",
        partition: name,
        actual: speakerCounts.length,
        required: minSpeakersPerPartition
      });
    }
    if (underSampled.length) {
      failures.push({
        code: "INSUFFICIENT_RECORDINGS_PER_SPEAKER",
        partition: name,
        speakers: underSampled.map(item => item.speakerId),
        required: minSamplesPerSpeaker
      });
    }
  }
  const rightsFailures = samples.filter(sample =>
    sample.rightsGate !== "PASSED_DECLARATIONS_ONLY" ||
    sample.annotationGate !== "APPROVED_HUMAN_ANNOTATION"
  ).map(sample => sample.sampleId);
  if (rightsFailures.length) {
    failures.push({ code: "TRAINING_DECLARATION_OR_ANNOTATION_GATE_FAILED", sampleIds: rightsFailures });
  }

  return Object.freeze({
    method: "DH74_SPEAKER_DIVERSE_CORPUS_READINESS_GATE",
    status: failures.length ? "BLOCKED" : "READY_FOR_EXPERIMENTAL_TRAINING_ONLY",
    policy: { minSpeakersPerPartition, minSamplesPerSpeaker },
    partitions,
    speakerDisjoint: audit.speakerDisjoint,
    allSamplesAssignedExactlyOnce: true,
    rightsEvidence: "PASSED_DECLARATIONS_ONLY_IS_NOT_INDEPENDENT_LEGAL_VERIFICATION",
    failures,
    warnings: [
      "Distinct SHA-256 values establish byte-distinct source files only; re-encoded copies of the same performance may have different hashes and require perceptual/audio-level duplicate detection.",
      "Passing this gate does not establish corpus representativeness, consent validity, singing recognition accuracy, or production readiness.",
      "The test partition must remain untouched during model selection and hyperparameter tuning."
    ],
    modelTraining: false,
    modelInference: false,
    sourceAudioUploaded: false
  });
}
