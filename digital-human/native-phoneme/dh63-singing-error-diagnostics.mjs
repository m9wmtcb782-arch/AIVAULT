/**
 * DH-63 — explainable diagnostics over DH-62 benchmark rows.
 * Ranks measured weak spots and stratifies supplied results by reviewed real-recording metadata.
 * No model inference, retraining, waveform analysis, or invented labels.
 */
export const DH63_SCHEMA = "aivault.dh63.singing-error-diagnostics.v1";
const finite = Number.isFinite;
const fail = code => { const error = new TypeError(code); error.code = code; throw error; };
const round = value => Number(value.toFixed(6));

function summarize(rows) {
  if (!rows.length) return {
    sampleCount: 0, phoneErrorRate: null, boundaryF1: null,
    voicedF1: null, meanAbsolutePitchErrorCents: null, vibratoF1: null
  };
  let phoneErrors = 0, referencePhones = 0;
  let boundaryMatched = 0, boundaryPredicted = 0, boundaryReference = 0;
  let voicedTp = 0, voicedFp = 0, voicedFn = 0;
  let pitchWeighted = 0, pitchFrames = 0;
  let vibratoTp = 0, vibratoFp = 0, vibratoFn = 0;
  for (const row of rows) {
    phoneErrors += row.phone.phoneErrors;
    referencePhones += row.phone.referencePhoneCount;
    boundaryMatched += row.boundaries.matchedBoundaryCount;
    boundaryPredicted += row.boundaries.predictedBoundaryCount;
    boundaryReference += row.boundaries.referenceBoundaryCount;
    voicedTp += row.frames.voiced.truePositive;
    voicedFp += row.frames.voiced.falsePositive;
    voicedFn += row.frames.voiced.falseNegative;
    const count = row.frames.pitch.matchedVoicedPitchFrames;
    if (count && finite(row.frames.pitch.meanAbsoluteErrorCents)) {
      pitchWeighted += row.frames.pitch.meanAbsoluteErrorCents * count;
      pitchFrames += count;
    }
    vibratoTp += row.frames.vibrato.truePositive;
    vibratoFp += row.frames.vibrato.falsePositive;
    vibratoFn += row.frames.vibrato.falseNegative;
  }
  const f1 = (tp, fp, fn) => {
    const precision = tp + fp ? tp / (tp + fp) : (fn ? 0 : 1);
    const recall = tp + fn ? tp / (tp + fn) : 1;
    return precision + recall ? round(2 * precision * recall / (precision + recall)) : 0;
  };
  const bp = boundaryPredicted ? boundaryMatched / boundaryPredicted : (boundaryReference ? 0 : 1);
  const br = boundaryReference ? boundaryMatched / boundaryReference : (boundaryPredicted ? 0 : 1);
  return {
    sampleCount: rows.length,
    phoneErrorRate: referencePhones ? round(phoneErrors / referencePhones) : null,
    boundaryF1: round(bp + br ? 2 * bp * br / (bp + br) : 0),
    voicedF1: f1(voicedTp, voicedFp, voicedFn),
    meanAbsolutePitchErrorCents: pitchFrames ? Number((pitchWeighted / pitchFrames).toFixed(3)) : null,
    vibratoF1: f1(vibratoTp, vibratoFp, vibratoFn)
  };
}

function validateReport(report) {
  if (report?.schema !== "aivault.dh62.integrated-singing-benchmark.v1" ||
      !Array.isArray(report.benchmark?.rows) ||
      !report.corpusCoverage ||
      report.corpusCoverage.claims?.audioAnalyzed !== false) {
    fail("DH63_DH62_REPORT_REQUIRED");
  }
  const ids = new Set();
  for (const [index, row] of report.benchmark.rows.entries()) {
    if (!row || typeof row.sampleId !== "string" || ids.has(row.sampleId) ||
        !row.phone || !row.boundaries || !row.frames) fail("DH63_BENCHMARK_ROW_INVALID_" + index);
    ids.add(row.sampleId);
    for (const [value, code] of [
      [row.phone.phoneErrorRate, "PHONE_ERROR_RATE"],
      [row.boundaries.f1, "BOUNDARY_F1"],
      [row.frames.voiced.f1, "VOICED_F1"],
      [row.frames.vibrato.f1, "VIBRATO_F1"]
    ]) if (value !== null && (!finite(value) || value < 0 || value > 1)) fail("DH63_" + code + "_INVALID_" + index);
    const pitch = row.frames.pitch.meanAbsoluteErrorCents;
    if (pitch !== null && (!finite(pitch) || pitch < 0)) fail("DH63_PITCH_ERROR_INVALID_" + index);
  }
}

function stratify(rows, profiles, dimension) {
  const bySample = new Map(profiles
    .filter(profile => profile.recordingKind === "real_recording")
    .map(profile => [profile.sampleId, profile]));
  const groups = new Map();
  for (const row of rows) {
    const profile = bySample.get(row.sampleId);
    if (!profile) continue;
    const values = dimension === "techniques" ? profile.techniques : [profile[dimension]];
    for (const value of values) {
      if (typeof value !== "string" || !value) continue;
      if (!groups.has(value)) groups.set(value, []);
      groups.get(value).push(row);
    }
  }
  return Object.fromEntries([...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([label, values]) => [label, summarize(values)]));
}

function sampleFindings(row) {
  const findings = [];
  if (row.phone.phoneErrorRate !== null && row.phone.phoneErrorRate > 0) {
    findings.push({ metric: "phoneErrorRate", observed: row.phone.phoneErrorRate,
      interpretation: "Phone sequence differs from reviewed reference; this metric does not separate substitutions, insertions and deletions." });
  }
  if (row.boundaries.f1 < 1) findings.push({ metric: "boundaryF1", observed: row.boundaries.f1,
    interpretation: "Some predicted phone boundaries are missing or outside the configured matching tolerance." });
  if (row.frames.voiced.f1 < 1) findings.push({ metric: "voicedF1", observed: row.frames.voiced.f1,
    interpretation: "Voiced/unvoiced frame decisions differ from reviewed references." });
  if (row.frames.pitch.meanAbsoluteErrorCents !== null && row.frames.pitch.meanAbsoluteErrorCents > 0) {
    findings.push({ metric: "meanAbsolutePitchErrorCents", observed: row.frames.pitch.meanAbsoluteErrorCents,
      interpretation: "Matched voiced-frame pitch differs from the reviewed reference." });
  }
  if (row.frames.vibrato.f1 < 1) findings.push({ metric: "vibratoF1", observed: row.frames.vibrato.f1,
    interpretation: "Vibrato event decisions differ from reviewed references." });
  if (row.frames.unmatchedReferenceFrames || row.frames.unmatchedPredictedFrames) {
    findings.push({ metric: "frameCoverage", observed: {
      unmatchedReferenceFrames: row.frames.unmatchedReferenceFrames,
      unmatchedPredictedFrames: row.frames.unmatchedPredictedFrames
    }, interpretation: "Reference and prediction frame timelines did not fully match within the configured time tolerance." });
  }
  return findings;
}

/**
 * analyzeDH63SingingErrors(report, {profiles})
 * Profiles are the same human-reviewed metadata supplied to DH-62.
 */
export function analyzeDH63SingingErrors(report, { profiles = [] } = {}) {
  validateReport(report);
  if (!Array.isArray(profiles)) fail("DH63_PROFILES_ARRAY_REQUIRED");
  const rows = report.benchmark.rows;
  const rowIds = new Set(rows.map(row => row.sampleId));
  const seenProfiles = new Set();
  for (const [index, profile] of profiles.entries()) {
    if (!profile || typeof profile.sampleId !== "string" || seenProfiles.has(profile.sampleId)) {
      fail("DH63_PROFILE_SAMPLE_INVALID_" + index);
    }
    seenProfiles.add(profile.sampleId);
  }
  // DH-62 profiles may cover the full corpus. Training-split profiles are
  // valid metadata but are excluded from held-out diagnostic strata.
  const heldOutProfiles = profiles.filter(profile => rowIds.has(profile.sampleId));
  const ignoredNonBenchmarkProfileCount = profiles.length - heldOutProfiles.length;
  const diagnostics = rows.map(row => ({
    sampleId: row.sampleId,
    speakerId: row.speakerId,
    metrics: {
      phoneErrorRate: row.phone.phoneErrorRate,
      boundaryF1: row.boundaries.f1,
      voicedF1: row.frames.voiced.f1,
      meanAbsolutePitchErrorCents: row.frames.pitch.meanAbsoluteErrorCents,
      vibratoF1: row.frames.vibrato.f1,
      unmatchedReferenceFrames: row.frames.unmatchedReferenceFrames,
      unmatchedPredictedFrames: row.frames.unmatchedPredictedFrames
    },
    findings: sampleFindings(row)
  })).sort((a, b) => {
    const score = item => item.findings.length;
    return score(b) - score(a) || a.sampleId.localeCompare(b.sampleId);
  });
  const realProfiles = heldOutProfiles.filter(profile => profile.recordingKind === "real_recording");
  const strata = {
    accompaniment: stratify(rows, realProfiles, "accompaniment"),
    vocalRange: stratify(rows, realProfiles, "vocalRange"),
    environment: stratify(rows, realProfiles, "environment"),
    techniques: stratify(rows, realProfiles, "techniques")
  };
  const profileById = new Map(realProfiles.map(profile => [profile.sampleId, profile]));
  const unprofiledBenchmarkSampleIds = rows.filter(row => !profileById.has(row.sampleId))
    .map(row => row.sampleId).sort();
  return Object.freeze({
    schema: DH63_SCHEMA,
    evaluator: "AIVAULT_DH63_EXPLAINABLE_SINGING_ERROR_DIAGNOSTICS",
    benchmarkSampleCount: rows.length,
    overall: summarize(rows),
    sampleDiagnostics: diagnostics,
    realRecordingStrata: strata,
    profileCoverage: {
      realRecordingProfileCount: realProfiles.length,
      ignoredNonBenchmarkProfileCount,
      unprofiledBenchmarkSampleIds
    },
    interpretation: {
      findingPolicy: "A finding means the observed metric differs from a perfect score; it is not a statistically validated failure threshold.",
      strataPolicy: "Descriptive grouping only. Small groups are not evidence of a reliable condition-specific comparison.",
      attributionPolicy: "A metric discrepancy is not proof of its cause; no acoustic source attribution is performed."
    },
    claims: {
      modelInferencePerformed: false,
      trainingPerformed: false,
      waveformAnalyzed: false,
      rootCauseEstablished: false,
      realWorldAccuracyEstablished: false
    },
    limitations: [
      "DH-63 diagnoses metric discrepancies only; it does not identify individual phoneme substitutions, insertions, deletions or their acoustic causes.",
      "Category strata are descriptive and may be too small or confounded to support causal conclusions.",
      "Only human-reviewed real-recording profiles are included in condition strata; synthetic samples are excluded.",
      "No model inference, retraining, waveform analysis, upload, or persistent storage occurs."
    ]
  });
}
