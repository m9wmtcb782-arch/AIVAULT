/**
 * DH-77: threshold calibration for DH-76 human-review candidate distances.
 * Uses labelled pair distances only. Never trains DH-76 or mutates corpus data.
 */
const finite = Number.isFinite;

function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}

function validatePairs(pairs, name) {
  assert(Array.isArray(pairs) && pairs.length > 0, name + "_PAIRS_REQUIRED");
  const ids = new Set();
  const groups = new Set();
  let positives = 0, negatives = 0;
  for (const pair of pairs) {
    assert(pair && typeof pair.pairId === "string" && pair.pairId.trim(),
      "PAIR_ID_INVALID");
    assert(!ids.has(pair.pairId), "PAIR_ID_DUPLICATE");
    ids.add(pair.pairId);
    assert(typeof pair.duplicate === "boolean", "PAIR_LABEL_INVALID");
    assert(finite(pair.distance) && pair.distance >= 0,
      "PAIR_DISTANCE_INVALID");
    assert(pair.candidateKind !== "EXACT_SOURCE_HASH_MATCH",
      "EXACT_HASH_PAIR_EXCLUDED_FROM_DTW_CALIBRATION");
    assert(pair.candidateKind === undefined || pair.candidateKind === "DTW_FEATURE_DISTANCE",
      "PAIR_CANDIDATE_KIND_INVALID");
    assert(Array.isArray(pair.sourceGroupIds) &&
      pair.sourceGroupIds.length === (pair.duplicate ? 1 : 2),
      "SOURCE_GROUPS_INVALID");
    const local = new Set();
    for (const group of pair.sourceGroupIds) {
      assert(typeof group === "string" && group.trim(),
        "SOURCE_GROUP_ID_INVALID");
      assert(!local.has(group), "SOURCE_GROUP_ID_DUPLICATE");
      local.add(group);
      groups.add(group);
    }
    if (pair.duplicate) positives++;
    else negatives++;
  }
  return { ids, groups, positives, negatives };
}

function metrics(pairs, threshold) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const pair of pairs) {
    const predicted = pair.distance <= threshold;
    if (predicted && pair.duplicate) tp++;
    else if (predicted) fp++;
    else if (pair.duplicate) fn++;
    else tn++;
  }
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const specificity = tn + fp ? tn / (tn + fp) : 0;
  const f1 = precision + recall ?
    2 * precision * recall / (precision + recall) : 0;
  return {
    truePositive: tp, falsePositive: fp,
    trueNegative: tn, falseNegative: fn,
    precision, recall, specificity, f1,
    falsePositiveRate: fp + tn ? fp / (fp + tn) : 0
  };
}

/**
 * Calibration and holdout groups must be disjoint to reduce pair-level
 * leakage. The caller owns the provenance/meaning of sourceGroupIds.
 */
export function calibrateDh77DuplicateThreshold({
  calibrationPairs,
  holdoutPairs,
  minimumPrecision = 0.9
} = {}) {
  assert(finite(minimumPrecision) && minimumPrecision > 0 &&
    minimumPrecision <= 1, "MINIMUM_PRECISION_INVALID");
  const calibration = validatePairs(calibrationPairs, "CALIBRATION");
  const holdout = validatePairs(holdoutPairs, "HOLDOUT");
  assert(calibration.positives > 0 && calibration.negatives > 0,
    "CALIBRATION_REQUIRES_BOTH_CLASSES");
  assert(holdout.positives > 0 && holdout.negatives > 0,
    "HOLDOUT_REQUIRES_BOTH_CLASSES");

  for (const group of calibration.groups) {
    assert(!holdout.groups.has(group), "SOURCE_GROUP_LEAKAGE");
  }
  for (const id of calibration.ids) {
    assert(!holdout.ids.has(id), "PAIR_ID_CROSSES_SPLITS");
  }

  const thresholds = [...new Set(calibrationPairs.map(p => p.distance))]
    .sort((a, b) => a - b);
  let selected = null;
  for (const threshold of thresholds) {
    const result = metrics(calibrationPairs, threshold);
    if (result.precision < minimumPrecision) continue;
    if (!selected || result.f1 > selected.metrics.f1 ||
      (result.f1 === selected.metrics.f1 && threshold < selected.threshold)) {
      selected = { threshold, metrics: result };
    }
  }
  assert(selected, "NO_THRESHOLD_MEETS_MINIMUM_PRECISION");

  return Object.freeze({
    method: "DH77_LABELLED_PAIR_THRESHOLD_SWEEP",
    status: "EXPERIMENTAL_CALIBRATION_REPORT",
    selectedThreshold: selected.threshold,
    minimumPrecision,
    calibration: {
      pairCount: calibrationPairs.length,
      positivePairs: calibration.positives,
      negativePairs: calibration.negatives,
      metrics: selected.metrics
    },
    holdout: {
      pairCount: holdoutPairs.length,
      positivePairs: holdout.positives,
      negativePairs: holdout.negatives,
      metrics: metrics(holdoutPairs, selected.threshold)
    },
    sourceGroupCounts: {
      calibration: calibration.groups.size,
      holdout: holdout.groups.size
    },
    limitations: [
      "Metrics are only as trustworthy as human labels and source-group provenance.",
      "Pairwise disjoint source groups reduce leakage but do not establish population representativeness.",
      "A small holdout can produce unstable estimates; confidence intervals and larger external validation are future work.",
      "The selected threshold is specific to the DH-76 feature extraction contract and the supplied labelled data.",
      "This report does not automatically update DH-76, DH-74, or any corpus readiness decision."
    ]
  });
}
