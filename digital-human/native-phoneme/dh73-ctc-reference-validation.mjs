/**
 * DH-73 independent reference checks for DH-65 CTC training.
 * No model weights, raw audio, or external services are used.
 */
import { evaluateDh65CtcSequence } from "./dh65-ctc-singing-recognizer.mjs";

function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}

/** Enumerates speaker/sample counts in a DH-65 split manifest without changing it. */
export function auditDh73SpeakerPartitions({ samples, splitManifest } = {}) {
  assert(Array.isArray(samples) && samples.length > 0, "SAMPLES_REQUIRED");
  assert(splitManifest?.speakers && splitManifest?.sampleIds,
    "DH65_SPLIT_MANIFEST_REQUIRED");
  const sampleById = new Map();
  for (const sample of samples) {
    assert(typeof sample?.sampleId === "string" && sample.sampleId &&
      typeof sample?.speakerId === "string" && sample.speakerId,
    "SAMPLE_ID_OR_SPEAKER_ID_INVALID");
    assert(!sampleById.has(sample.sampleId), "DUPLICATE_SAMPLE_ID");
    sampleById.set(sample.sampleId, sample);
  }
  const partitions = ["train", "validation", "test"];
  const speakerSets = {};
  const report = {};
  for (const partition of partitions) {
    const ids = splitManifest.sampleIds[partition];
    const declaredSpeakers = splitManifest.speakers[partition];
    assert(Array.isArray(ids) && Array.isArray(declaredSpeakers),
      "SPLIT_PARTITION_INVALID:" + partition);
    const actualSpeakers = new Set();
    for (const id of ids) {
      const sample = sampleById.get(id);
      assert(sample, "SPLIT_SAMPLE_NOT_FOUND:" + id);
      actualSpeakers.add(sample.speakerId);
    }
    const declared = new Set(declaredSpeakers);
    assert(declared.size === declaredSpeakers.length &&
      [...actualSpeakers].every(id => declared.has(id)) &&
      [...declared].every(id => actualSpeakers.has(id)),
    "DECLARED_SPEAKER_SET_MISMATCH:" + partition);
    speakerSets[partition] = actualSpeakers;
    report[partition] = {
      sampleCount: ids.length,
      speakerCount: actualSpeakers.size,
      speakers: [...actualSpeakers].sort()
    };
  }
  for (let i = 0; i < partitions.length; i++) {
    for (let j = i + 1; j < partitions.length; j++) {
      for (const speaker of speakerSets[partitions[i]]) {
        assert(!speakerSets[partitions[j]].has(speaker),
          "SPEAKER_LEAKAGE:" + speaker);
      }
    }
  }
  const singleSpeakerPartitions = partitions.filter(p => report[p].speakerCount === 1);
  return Object.freeze({
    method: "DH73_DH65_SPEAKER_PARTITION_AUDIT",
    partitions: report,
    totalSamples: samples.length,
    uniqueSpeakers: new Set(samples.map(sample => sample.speakerId)).size,
    speakerDisjoint: true,
    singleSpeakerPartitions,
    generalizationStatus: singleSpeakerPartitions.length
      ? "INSUFFICIENT_SPEAKER_DIVERSITY_FOR_STRONG_GENERALIZATION_CLAIM"
      : "SPEAKER_COUNTS_REPORTED_NO_ACCURACY_CLAIM",
    warnings: singleSpeakerPartitions.length
      ? ["One or more partitions contain only one singer; metrics are highly sensitive to that singer."]
      : ["Speaker disjointness does not itself establish dataset size, representativeness, or recognition accuracy."]
  });
}

/** Runs the DH-65 forward/backward sequence diagnostic on supplied probabilities. */
export function validateDh73CtcSequence(input) {
  const result = evaluateDh65CtcSequence(input);
  return Object.freeze({
    ...result,
    method: "DH73_DH65_CTC_FORWARD_BACKWARD_DIAGNOSTIC",
    posteriorRowsNormalized: result.posterior.every(row =>
      Math.abs(row.reduce((sum, value) => sum + value, 0) - 1) < 1e-8),
    gradientSemantics: "SOFTMAX_PROBABILITY_MINUS_CTC_POSTERIOR",
    modelTraining: false,
    modelInference: false
  });
}
