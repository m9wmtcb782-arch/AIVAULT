/**
 * DH-52 singing-aware duration adapter.
 * Learns human-reviewed, beat-normalized sustain/melisma durations without changing vibrato into mouth motion.
 */
import { splitBySpeaker } from "./dh48-cpu-phoneme-trainer.mjs";
const finite = Number.isFinite;
const EVENT_TYPES = new Set(["sustain", "melisma", "vibrato", "breath"]);
function assert(condition, code) { if (!condition) throw new TypeError(code); }
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function trainSingingDurationAdapter(compiledSamples, performanceAnnotations, {
  split = {},
  minConfidence = 0.8,
  varianceFloor = 0.05
} = {}) {
  assert(Array.isArray(performanceAnnotations), "PERFORMANCE_ANNOTATIONS_REQUIRED");
  assert(finite(minConfidence) && minConfidence >= 0 && minConfidence <= 1, "MIN_CONFIDENCE_INVALID");
  assert(finite(varianceFloor) && varianceFloor > 0 && varianceFloor <= 2, "VARIANCE_FLOOR_INVALID");
  const partition = splitBySpeaker(compiledSamples, split);
  const trainingSpeakers = new Set(partition.speakers.train);
  const trainingSamples = compiledSamples.filter(sample => trainingSpeakers.has(sample.speakerId));
  const sampleById = new Map(trainingSamples.map(sample => [sample.sampleId, sample]));
  const inventory = compiledSamples[0].phoneInventory;
  const observations = new Map();
  const expressionEvents = { vibrato: [], breath: [] };
  const seen = new Set();
  let accepted = 0, rejectedLowConfidence = 0;
  for (const annotation of performanceAnnotations) {
    assert(annotation && typeof annotation.sampleId === "string", "ANNOTATION_SAMPLE_ID_REQUIRED");
    const sample = sampleById.get(annotation.sampleId);
    if (!sample) continue;
    assert(sample.recordingMode === "singing" || sample.recordingMode === "mixed",
      "SINGING_RECORDING_REQUIRED");
    assert(annotation.speakerId === sample.speakerId, "ANNOTATION_SPEAKER_MISMATCH");
    assert(annotation.status === "approved", "PERFORMANCE_ANNOTATION_NOT_APPROVED");
    assert(annotation.rightsGate === "PASSED_DECLARATIONS_ONLY", "RIGHTS_GATE_NOT_PASSED");
    assert(typeof annotation.annotatorId === "string" && annotation.annotatorId.trim(), "ANNOTATOR_REQUIRED");
    assert(typeof annotation.reviewerId === "string" && annotation.reviewerId.trim(), "REVIEWER_REQUIRED");
    assert(validDate(annotation.reviewedOn), "REVIEW_DATE_INVALID");
    assert(EVENT_TYPES.has(annotation.eventType), "PERFORMANCE_EVENT_TYPE_INVALID");
    assert(finite(annotation.startMs) && finite(annotation.endMs) &&
      annotation.startMs >= 0 && annotation.endMs > annotation.startMs, "EVENT_INTERVAL_INVALID");
    assert(finite(annotation.confidence) && annotation.confidence >= 0 && annotation.confidence <= 1,
      "EVENT_CONFIDENCE_INVALID");
    if (annotation.confidence < minConfidence) { rejectedLowConfidence++; continue; }
    const key = annotation.sampleId + ":" + annotation.startMs + ":" + annotation.endMs + ":" + annotation.eventType;
    assert(!seen.has(key), "DUPLICATE_PERFORMANCE_EVENT");
    seen.add(key);
    const durationSeconds = (annotation.endMs - annotation.startMs) / 1000;
    if (annotation.eventType === "sustain" || annotation.eventType === "melisma") {
      assert(Number.isInteger(annotation.phoneId) && annotation.phoneId >= 0 &&
        annotation.phoneId < inventory.length, "EVENT_PHONE_ID_INVALID");
      assert(finite(annotation.beatIntervalMs) && annotation.beatIntervalMs > 0,
        "BEAT_INTERVAL_REQUIRED");
      const durationBeats = (annotation.endMs - annotation.startMs) / annotation.beatIntervalMs;
      assert(durationBeats >= 0.125 && durationBeats <= 64, "DURATION_BEATS_OUT_OF_RANGE");
      const bucket = annotation.eventType + ":" + annotation.phoneId;
      if (!observations.has(bucket)) observations.set(bucket, []);
      observations.get(bucket).push({ durationSeconds, durationBeats, confidence: annotation.confidence });
    } else {
      expressionEvents[annotation.eventType].push({
        sampleId: annotation.sampleId,
        phoneId: Number.isInteger(annotation.phoneId) ? annotation.phoneId : null,
        startMs: annotation.startMs,
        endMs: annotation.endMs,
        durationSeconds,
        confidence: annotation.confidence
      });
    }
    accepted++;
  }
  const durationStats = {};
  for (const [key, values] of observations) {
    const beats = values.map(x => Math.log(x.durationBeats));
    const seconds = values.map(x => Math.log(x.durationSeconds));
    const mean = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
    const variance = (arr, m) => arr.length > 1
      ? arr.reduce((sum, value) => sum + (value - m) ** 2, 0) / (arr.length - 1)
      : varianceFloor;
    const meanLogBeats = mean(beats), meanLogSeconds = mean(seconds);
    durationStats[key] = {
      observations: values.length,
      meanLogBeats,
      varianceLogBeats: Math.max(varianceFloor, variance(beats, meanLogBeats)),
      meanLogSeconds,
      varianceLogSeconds: Math.max(varianceFloor, variance(seconds, meanLogSeconds))
    };
  }
  assert(accepted > 0, "NO_APPROVED_SINGING_EVENTS");
  return {
    schemaVersion: "1.0.0",
    architecture: "AIVAULT_DH52_SINGING_DURATION_ADAPTER_V1",
    phoneInventory: inventory.slice(),
    durationStats,
    expressionEvents,
    training: {
      speakers: [...trainingSpeakers],
      sampleIds: trainingSamples.map(sample => sample.sampleId),
      acceptedEvents: accepted,
      rejectedLowConfidence,
      usesTrainingPartitionOnly: true,
      speakerDisjoint: true
    },
    modelTraining: true,
    modelInference: false,
    limitations: [
      "Requires human-reviewed performance annotations and beat interval estimates.",
      "Beat-relative duration statistics are corpus-dependent and not universal singing rules.",
      "Vibrato is retained as an expression event and does not change phoneme or mouth-shape timing.",
      "Breath events are metadata; this adapter does not synthesize breath audio.",
      "Rights and consent flags are declarations, not independent legal verification."
    ]
  };
}

export function adaptDurationModelForSinging(baseDurationModel, singingAdapter, {
  beatIntervalMs,
  eventType = "sustain",
  phoneIds = null
} = {}) {
  assert(baseDurationModel?.architecture === "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
    "DH51_DURATION_MODEL_REQUIRED");
  assert(singingAdapter?.architecture === "AIVAULT_DH52_SINGING_DURATION_ADAPTER_V1",
    "DH52_SINGING_ADAPTER_REQUIRED");
  assert(["sustain", "melisma"].includes(eventType), "DURATION_EVENT_TYPE_INVALID");
  assert(finite(beatIntervalMs) && beatIntervalMs > 0, "BEAT_INTERVAL_INVALID");
  const selected = phoneIds === null
    ? baseDurationModel.phoneInventory.map((_, i) => i)
    : phoneIds;
  assert(Array.isArray(selected) && selected.every(id =>
    Number.isInteger(id) && id >= 0 && id < baseDurationModel.phoneInventory.length),
    "PHONE_SELECTION_INVALID");
  const statistics = baseDurationModel.statistics.map(stat => ({ ...stat }));
  const applied = [];
  for (const phoneId of selected) {
    const eventStats = singingAdapter.durationStats[eventType + ":" + phoneId];
    if (!eventStats) continue;
    statistics[phoneId] = {
      ...statistics[phoneId],
      meanLogSeconds: Math.log(beatIntervalMs / 1000) + eventStats.meanLogBeats,
      varianceLogSeconds: Math.max(statistics[phoneId].varianceLogSeconds, eventStats.varianceLogBeats),
      singingAdapted: true,
      adaptationEvent: eventType,
      observedPerformanceEvents: eventStats.observations
    };
    applied.push(phoneId);
  }
  return {
    ...baseDurationModel,
    statistics,
    singingAdaptation: {
      method: "DH52_BEAT_NORMALIZED_HUMAN_REVIEWED_DURATION",
      eventType,
      beatIntervalMs,
      appliedPhoneIds: applied,
      modelInference: false
    },
    modelTraining: false,
    modelInference: false,
    limitations: [
      ...(baseDurationModel.limitations || []),
      "Singing adaptation applies only to explicitly annotated phone/event pairs.",
      "No annotation means the original DH-51 duration prior remains unchanged."
    ]
  };
}
