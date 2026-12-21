/**
 * DH-54 — rights-gated, speaker-disjoint singing benchmark evaluator.
 * Scores supplied predictions against approved phone annotations and separately
 * reviewed singing-frame references. It does not train or infer a model.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";

const finite = Number.isFinite;
const SHA256 = /^[a-f0-9]{64}$/i;
const fail = code => { const error = new Error(code); error.code = code; throw error; };

function validateManifest(manifest) {
  const result = validateCorpusManifest(manifest);
  if (!result.ok) {
    const error = new Error("DH54_CORPUS_MANIFEST_INVALID");
    error.validation = result;
    throw error;
  }
}
function eligible(sample) {
  return sample.annotation.status === "approved" &&
    sample.rights.consentConfirmed === true &&
    /(^|[,;\s])evaluation($|[,;\s])/i.test(sample.rights.usageScope) &&
    ["singing", "mixed"].includes(sample.recording.mode);
}
function validateSplit(manifest, split, samples) {
  if (!split || split.method !== "SPEAKER_DISJOINT_HOLDOUT" ||
      !Array.isArray(split.trainSampleIds) || !Array.isArray(split.testSampleIds) ||
      !Array.isArray(split.trainSpeakerIds) || !Array.isArray(split.testSpeakerIds)) {
    fail("DH54_SPEAKER_DISJOINT_SPLIT_REQUIRED");
  }
  const trainSamples = new Set(split.trainSampleIds), testSamples = new Set(split.testSampleIds);
  const trainSpeakers = new Set(split.trainSpeakerIds), testSpeakers = new Set(split.testSpeakerIds);
  if (trainSamples.size !== split.trainSampleIds.length || testSamples.size !== split.testSampleIds.length ||
      [...trainSamples].some(id => testSamples.has(id)) ||
      [...trainSpeakers].some(id => testSpeakers.has(id))) fail("DH54_SPLIT_LEAKAGE_OR_DUPLICATE");
  const eligibleSamples = samples.filter(eligible);
  if (trainSamples.size + testSamples.size !== eligibleSamples.length ||
      eligibleSamples.some(sample => trainSamples.has(sample.sampleId) === testSamples.has(sample.sampleId))) {
    fail("DH54_SPLIT_SAMPLE_COVERAGE_INVALID");
  }
  const byId = new Map(samples.map(sample => [sample.sampleId, sample]));
  const actualTrainSpeakers = [...new Set([...trainSamples].map(id => byId.get(id)?.recording.speakerId).filter(Boolean))].sort();
  const actualTestSpeakers = [...new Set([...testSamples].map(id => byId.get(id)?.recording.speakerId).filter(Boolean))].sort();
  if (JSON.stringify(actualTrainSpeakers) !== JSON.stringify([...trainSpeakers].sort()) ||
      JSON.stringify(actualTestSpeakers) !== JSON.stringify([...testSpeakers].sort())) fail("DH54_SPLIT_SPEAKER_MAPPING_INVALID");
  return { testSamples, byId };
}
function validateUnits(units, durationMs, code) {
  if (!Array.isArray(units) || !units.length) fail(code + "_UNITS_REQUIRED");
  let previousEnd = 0;
  for (const [index, unit] of units.entries()) {
    if (!unit || typeof unit.phone !== "string" || !unit.phone.trim() ||
        !finite(unit.startMs) || !finite(unit.endMs) || unit.startMs < 0 ||
        unit.endMs <= unit.startMs || unit.endMs > durationMs ||
        unit.startMs < previousEnd) fail(code + "_UNIT_INVALID_" + index);
    previousEnd = unit.endMs;
  }
}
function editDistance(reference, predicted) {
  let previous = Array.from({ length: predicted.length + 1 }, (_, i) => i);
  for (let i = 1; i <= reference.length; i++) {
    const current = [i];
    for (let j = 1; j <= predicted.length; j++) {
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (reference[i - 1] === predicted[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[predicted.length];
}
function phoneMetrics(reference, predicted) {
  const referencePhones = reference.map(unit => unit.phone);
  const predictedPhones = predicted.map(unit => unit.phone);
  const errors = editDistance(referencePhones, predictedPhones);
  return {
    referencePhoneCount: referencePhones.length,
    predictedPhoneCount: predictedPhones.length,
    phoneErrors: errors,
    phoneErrorRate: referencePhones.length ? Number((errors / referencePhones.length).toFixed(6)) : null,
    exactPhoneSequence: errors === 0
  };
}
function boundaryMetrics(reference, predicted, toleranceMs) {
  const refs = reference.slice(0, -1).map(unit => unit.endMs);
  const preds = predicted.slice(0, -1).map(unit => unit.endMs);
  const used = new Set();
  let matched = 0, absoluteErrorMs = 0;
  for (const value of preds) {
    let best = -1, distance = Infinity;
    for (let i = 0; i < refs.length; i++) {
      const delta = Math.abs(value - refs[i]);
      if (!used.has(i) && delta <= toleranceMs && delta < distance) { best = i; distance = delta; }
    }
    if (best >= 0) { used.add(best); matched++; absoluteErrorMs += distance; }
  }
  const precision = preds.length ? matched / preds.length : (refs.length ? 0 : 1);
  const recall = refs.length ? matched / refs.length : (preds.length ? 0 : 1);
  return {
    referenceBoundaryCount: refs.length,
    predictedBoundaryCount: preds.length,
    matchedBoundaryCount: matched,
    toleranceMs,
    precision: Number(precision.toFixed(6)),
    recall: Number(recall.toFixed(6)),
    f1: precision + recall ? Number((2 * precision * recall / (precision + recall)).toFixed(6)) : 0,
    meanAbsoluteBoundaryErrorMs: matched ? Number((absoluteErrorMs / matched).toFixed(3)) : null
  };
}
function frameMetrics(referenceFrames, predictedFrames, options) {
  if (!Array.isArray(referenceFrames) || !referenceFrames.length) fail("DH54_REVIEWED_FRAME_REFERENCE_REQUIRED");
  if (!Array.isArray(predictedFrames) || !predictedFrames.length) fail("DH54_PREDICTED_FRAMES_REQUIRED");
  const maxFrameDeltaMs = options.maxFrameDeltaMs;
  const toleranceCents = options.pitchToleranceCents;
  const used = new Set(), pairs = [];
  let previousPredictedCenter = -Infinity;
  for (const [index, predicted] of predictedFrames.entries()) {
    if (!predicted || !finite(predicted.centerMs) || predicted.centerMs <= previousPredictedCenter ||
        typeof predicted.voiced !== "boolean" ||
        (predicted.voiced && (!finite(predicted.f0Hz) || predicted.f0Hz <= 0)) ||
        (predicted.vibratoDetected !== undefined && typeof predicted.vibratoDetected !== "boolean")) {
      fail("DH54_PREDICTED_FRAME_INVALID_" + index);
    }
    previousPredictedCenter = predicted.centerMs;
    let best = -1, distance = Infinity;
    for (let i = 0; i < referenceFrames.length; i++) {
      const reference = referenceFrames[i];
      if (used.has(i)) continue;
      const delta = Math.abs(predicted.centerMs - reference.centerMs);
      if (delta <= maxFrameDeltaMs && delta < distance) { best = i; distance = delta; }
    }
    if (best >= 0) { used.add(best); pairs.push({ reference: referenceFrames[best], predicted, delta: distance }); }
  }
  let tp = 0, fp = 0, fn = 0, pitchAbsCents = 0, pitchCount = 0;
  let vibratoTp = 0, vibratoFp = 0, vibratoFn = 0;
  for (const { reference, predicted } of pairs) {
    if (predicted.voiced && reference.voiced) tp++;
    else if (predicted.voiced && !reference.voiced) fp++;
    else if (!predicted.voiced && reference.voiced) fn++;
    if (reference.voiced && predicted.voiced && finite(reference.f0Hz) && reference.f0Hz > 0 &&
        finite(predicted.f0Hz) && predicted.f0Hz > 0) {
      pitchAbsCents += Math.abs(1200 * Math.log2(predicted.f0Hz / reference.f0Hz));
      pitchCount++;
    }
    const rv = reference.vibrato === true, pv = predicted.vibratoDetected === true;
    if (rv && pv) vibratoTp++;
    else if (!rv && pv) vibratoFp++;
    else if (rv && !pv) vibratoFn++;
  }
  const unmatchedReferenceFrames = referenceFrames.length - pairs.length;
  const matchedPredicted = new Set(pairs.map(pair => pair.predicted));
  const unmatchedPredictedFrames = predictedFrames.length - pairs.length;
  for (let i = 0; i < referenceFrames.length; i++) {
    if (!used.has(i)) {
      if (referenceFrames[i].voiced) fn++;
      if (referenceFrames[i].vibrato === true) vibratoFn++;
    }
  }
  for (const predicted of predictedFrames) {
    if (!matchedPredicted.has(predicted)) {
      if (predicted.voiced) fp++;
      if (predicted.vibratoDetected === true) vibratoFp++;
    }
  }
  const precision = tp + fp ? tp / (tp + fp) : (fn ? 0 : 1);
  const recall = tp + fn ? tp / (tp + fn) : 1;
  const vPrecision = vibratoTp + vibratoFp ? vibratoTp / (vibratoTp + vibratoFp) : (vibratoFn ? 0 : 1);
  const vRecall = vibratoTp + vibratoFn ? vibratoTp / (vibratoTp + vibratoFn) : 1;
  return {
    referenceFrameCount: referenceFrames.length,
    predictedFrameCount: predictedFrames.length,
    matchedFrameCount: pairs.length,
    unmatchedReferenceFrames,
    unmatchedPredictedFrames,
    voiced: {
      truePositive: tp, falsePositive: fp, falseNegative: fn,
      precision: Number(precision.toFixed(6)), recall: Number(recall.toFixed(6)),
      f1: Number((precision + recall ? 2 * precision * recall / (precision + recall) : 0).toFixed(6))
    },
    pitch: {
      matchedVoicedPitchFrames: pitchCount,
      meanAbsoluteErrorCents: pitchCount ? Number((pitchAbsCents / pitchCount).toFixed(3)) : null,
      withinToleranceFrameCount: pairs.filter(({ reference, predicted }) =>
        reference.voiced && predicted.voiced && finite(reference.f0Hz) && reference.f0Hz > 0 &&
        finite(predicted.f0Hz) && predicted.f0Hz > 0 &&
        Math.abs(1200 * Math.log2(predicted.f0Hz / reference.f0Hz)) <= toleranceCents).length,
      toleranceCents
    },
    vibrato: {
      truePositive: vibratoTp, falsePositive: vibratoFp, falseNegative: vibratoFn,
      precision: Number(vPrecision.toFixed(6)), recall: Number(vRecall.toFixed(6)),
      f1: Number((vPrecision + vRecall ? 2 * vPrecision * vRecall / (vPrecision + vRecall) : 0).toFixed(6))
    }
  };
}
function aggregate(rows) {
  const sums = rows.reduce((out, row) => {
    out.phoneErrors += row.phone.phoneErrors;
    out.referencePhones += row.phone.referencePhoneCount;
    out.boundaryMatched += row.boundaries.matchedBoundaryCount;
    out.boundaryPredicted += row.boundaries.predictedBoundaryCount;
    out.boundaryReference += row.boundaries.referenceBoundaryCount;
    out.voicedTp += row.frames.voiced.truePositive;
    out.voicedFp += row.frames.voiced.falsePositive;
    out.voicedFn += row.frames.voiced.falseNegative;
    out.pitchCents += (row.frames.pitch.meanAbsoluteErrorCents ?? 0) * row.frames.pitch.matchedVoicedPitchFrames;
    out.pitchCount += row.frames.pitch.matchedVoicedPitchFrames;
    out.vibratoTp += row.frames.vibrato.truePositive;
    out.vibratoFp += row.frames.vibrato.falsePositive;
    out.vibratoFn += row.frames.vibrato.falseNegative;
    return out;
  }, { phoneErrors: 0, referencePhones: 0, boundaryMatched: 0, boundaryPredicted: 0,
    boundaryReference: 0, voicedTp: 0, voicedFp: 0, voicedFn: 0, pitchCents: 0, pitchCount: 0,
    vibratoTp: 0, vibratoFp: 0, vibratoFn: 0 });
  const p = sums.voicedTp + sums.voicedFp ? sums.voicedTp / (sums.voicedTp + sums.voicedFp) : (sums.voicedFn ? 0 : 1);
  const r = sums.voicedTp + sums.voicedFn ? sums.voicedTp / (sums.voicedTp + sums.voicedFn) : 1;
  const bp = sums.boundaryPredicted ? sums.boundaryMatched / sums.boundaryPredicted : (sums.boundaryReference ? 0 : 1);
  const br = sums.boundaryReference ? sums.boundaryMatched / sums.boundaryReference : (sums.boundaryPredicted ? 0 : 1);
  const vp = sums.vibratoTp + sums.vibratoFp ? sums.vibratoTp / (sums.vibratoTp + sums.vibratoFp) : (sums.vibratoFn ? 0 : 1);
  const vr = sums.vibratoTp + sums.vibratoFn ? sums.vibratoTp / (sums.vibratoTp + sums.vibratoFn) : 1;
  return {
    samples: rows.length,
    phoneErrorRate: sums.referencePhones ? Number((sums.phoneErrors / sums.referencePhones).toFixed(6)) : null,
    boundaryF1: Number((bp + br ? 2 * bp * br / (bp + br) : 0).toFixed(6)),
    voicedF1: Number((p + r ? 2 * p * r / (p + r) : 0).toFixed(6)),
    meanAbsolutePitchErrorCents: sums.pitchCount ? Number((sums.pitchCents / sums.pitchCount).toFixed(3)) : null,
    vibratoF1: Number((vp + vr ? 2 * vp * vr / (vp + vr) : 0).toFixed(6))
  };
}

/**
 * references: [{sampleId, sourceAudioSha256, reviewerId, reviewedOn, frames}]
 * predictions: [{sampleId, sourceAudioSha256, units, frames}]
 */
export function evaluateDH54SingingBenchmark({ manifest, split, references, predictions }, options = {}) {
  validateManifest(manifest);
  if (!Array.isArray(references) || !Array.isArray(predictions)) fail("DH54_REFERENCES_AND_PREDICTIONS_REQUIRED");
  const tolerance = options.boundaryToleranceMs ?? 50;
  const maxFrameDeltaMs = options.maxFrameDeltaMs ?? 20;
  const pitchToleranceCents = options.pitchToleranceCents ?? 50;
  for (const [name, value, min, max] of [
    ["BOUNDARY_TOLERANCE", tolerance, 1, 500],
    ["FRAME_DELTA", maxFrameDeltaMs, 1, 100],
    ["PITCH_TOLERANCE", pitchToleranceCents, 1, 1200]
  ]) if (!finite(value) || value < min || value > max) fail("DH54_" + name + "_OPTION_INVALID");
  const samples = manifest.samples;
  const { testSamples, byId } = validateSplit(manifest, split, samples);
  const refMap = new Map(), predMap = new Map();
  for (const [items, map, label] of [[references, refMap, "REFERENCE"], [predictions, predMap, "PREDICTION"]]) {
    for (const item of items) {
      if (!item || typeof item.sampleId !== "string" || !testSamples.has(item.sampleId)) fail("DH54_" + label + "_OUTSIDE_HELD_OUT_SET");
      if (map.has(item.sampleId)) fail("DH54_DUPLICATE_" + label);
      map.set(item.sampleId, item);
    }
  }
  if (refMap.size !== testSamples.size || predMap.size !== testSamples.size ||
      [...testSamples].some(id => !refMap.has(id) || !predMap.has(id))) fail("DH54_HELD_OUT_COVERAGE_INCOMPLETE");
  const rows = [];
  for (const sampleId of [...testSamples].sort()) {
    const sample = byId.get(sampleId), reference = refMap.get(sampleId), prediction = predMap.get(sampleId);
    if (!eligible(sample)) fail("DH54_SAMPLE_NOT_APPROVED_FOR_EVALUATION");
    const expectedHash = sample.audio.sha256.toLowerCase();
    for (const item of [reference, prediction]) {
      if (!SHA256.test(item.sourceAudioSha256 ?? "") || item.sourceAudioSha256.toLowerCase() !== expectedHash) {
        fail("DH54_SOURCE_AUDIO_HASH_MISMATCH");
      }
    }
    if (typeof reference.reviewerId !== "string" || !reference.reviewerId.trim() ||
        typeof reference.reviewedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(reference.reviewedOn) ||
        Number.isNaN(Date.parse(reference.reviewedOn + "T00:00:00Z"))) fail("DH54_FRAME_REFERENCE_REVIEW_PROVENANCE_REQUIRED");
    validateUnits(sample.annotation.units, sample.audio.durationMs, "DH54_REFERENCE");
    validateUnits(prediction.units, sample.audio.durationMs, "DH54_PREDICTION");
    const referenceFrames = reference.frames;
    const predictedFrames = prediction.frames;
    if (!Array.isArray(referenceFrames) || !referenceFrames.length) fail("DH54_REVIEWED_FRAME_REFERENCE_REQUIRED");
    let previous = -Infinity;
    for (const [index, frame] of referenceFrames.entries()) {
      if (!frame || !finite(frame.centerMs) || frame.centerMs <= previous ||
          typeof frame.voiced !== "boolean" ||
          (frame.voiced && (!finite(frame.f0Hz) || frame.f0Hz <= 0)) ||
          (frame.vibrato !== undefined && typeof frame.vibrato !== "boolean")) fail("DH54_REFERENCE_FRAME_INVALID_" + index);
      previous = frame.centerMs;
    }
    rows.push({
      sampleId, speakerId: sample.recording.speakerId,
      phone: phoneMetrics(sample.annotation.units, prediction.units),
      boundaries: boundaryMetrics(sample.annotation.units, prediction.units, tolerance),
      frames: frameMetrics(referenceFrames, predictedFrames, { maxFrameDeltaMs, pitchToleranceCents })
    });
  }
  const bySpeaker = {};
  for (const row of rows) (bySpeaker[row.speakerId] ??= []).push(row);
  return {
    schema: "aivault.dh54.singing-benchmark.v1",
    evaluator: "AIVAULT_DH54_RIGHTS_GATED_SPEAKER_DISJOINT_SINGING_BENCHMARK",
    split: {
      method: split.method,
      trainSpeakerCount: split.trainSpeakerIds.length,
      testSpeakerCount: split.testSpeakerIds.length,
      speakerOverlap: split.trainSpeakerIds.filter(id => split.testSpeakerIds.includes(id))
    },
    options: { boundaryToleranceMs: tolerance, maxFrameDeltaMs, pitchToleranceCents },
    overall: aggregate(rows),
    bySpeaker: Object.fromEntries(Object.entries(bySpeaker).sort(([a], [b]) => a.localeCompare(b)).map(([id, values]) => [id, aggregate(values)])),
    rows,
    claims: {
      realWorldAccuracyEstablished: false,
      modelInferencePerformed: false,
      rightsGated: true,
      speakerDisjoint: true
    },
    limitations: [
      "The evaluator scores supplied predictions only; it does not run or train an acoustic model.",
      "Frame-level voiced, pitch and vibrato scores depend on separately human-reviewed references.",
      "A low phone error rate does not by itself establish good singing alignment or intelligibility.",
      "Synthetic fixtures validate metric implementation only; real singing performance remains REQUIRES TEST."
    ]
  };
}
