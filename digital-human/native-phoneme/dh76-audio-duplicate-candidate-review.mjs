/**
 * DH-76 CPU feature-sequence similarity candidate scanner.
 * It only flags pairs for human review; it never rejects or deletes corpus data.
 * Input features must be compatible LOG_MEL frame vectors from the same extractor.
 */
const SHA256 = /^[a-f0-9]{64}$/i;
const finite = Number.isFinite;

function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}

function stableJson(value) {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + stableJson(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

function validateSample(sample, dimension, featureSpec) {
  assert(sample && typeof sample.sampleId === "string" &&
    sample.sampleId.trim(), "SAMPLE_ID_INVALID");
  assert(typeof sample.speakerId === "string" &&
    sample.speakerId.trim(), "SPEAKER_ID_REQUIRED");
  assert(typeof sample.sourceAudioSha256 === "string" &&
    SHA256.test(sample.sourceAudioSha256), "SOURCE_AUDIO_HASH_INVALID");
  assert(sample.featureSpec?.type === "LOG_MEL" &&
    Number.isInteger(sample.featureSpec.dimension) &&
    sample.featureSpec.dimension >= 2 &&
    sample.featureSpec.dimension <= 512, "FEATURE_SPEC_INVALID");
  const dim = sample.featureSpec.dimension;
  if (dimension !== undefined) {
    assert(dim === dimension, "FEATURE_DIMENSION_MISMATCH");
    assert(stableJson(sample.featureSpec) === stableJson(featureSpec),
      "FEATURE_CONTRACT_MISMATCH");
  }
  assert(Array.isArray(sample.frames) && sample.frames.length >= 2 &&
    sample.frames.length <= 4000, "FEATURE_FRAME_SEQUENCE_INVALID");
  for (const frame of sample.frames) {
    assert(Array.isArray(frame?.features) &&
      frame.features.length === dim &&
      frame.features.every(finite), "FEATURE_FRAME_INVALID");
  }
  return dim;
}

/**
 * Per-dimension z-normalization reduces sensitivity to global gain and
 * per-bin offset changes. It does not guarantee invariance to codec,
 * accompaniment, noise, or a different feature extractor.
 */
function normalizeFrames(frames, dimension) {
  const means = Array(dimension).fill(0);
  const scales = Array(dimension).fill(0);
  for (const frame of frames) {
    for (let d = 0; d < dimension; d++) means[d] += frame.features[d];
  }
  for (let d = 0; d < dimension; d++) means[d] /= frames.length;
  for (const frame of frames) {
    for (let d = 0; d < dimension; d++) {
      const delta = frame.features[d] - means[d];
      scales[d] += delta * delta;
    }
  }
  for (let d = 0; d < dimension; d++) {
    scales[d] = Math.sqrt(scales[d] / frames.length) || 1;
  }
  return frames.map(frame => frame.features.map((value, d) =>
    (value - means[d]) / scales[d]
  ));
}

function frameDistance(a, b) {
  let sum = 0;
  for (let d = 0; d < a.length; d++) {
    const delta = a[d] - b[d];
    sum += delta * delta;
  }
  return Math.sqrt(sum / a.length);
}

/**
 * Banded DTW with rolling rows. The returned value is mean per-frame
 * normalized-feature distance along the minimum cumulative-cost path.
 */
function dtwDistance(a, b, dimension, maxWarpRatio) {
  const n = a.length, m = b.length;
  const band = Math.max(Math.abs(n - m),
    Math.ceil(Math.max(n, m) * maxWarpRatio));
  const inf = Number.POSITIVE_INFINITY;
  let previousCost = new Float64Array(m + 1);
  let currentCost = new Float64Array(m + 1);
  let previousLength = new Uint32Array(m + 1);
  let currentLength = new Uint32Array(m + 1);
  previousCost.fill(inf);
  previousCost[0] = 0;

  for (let i = 1; i <= n; i++) {
    currentCost.fill(inf);
    currentLength.fill(0);
    const start = Math.max(1, i - band);
    const end = Math.min(m, i + band);
    for (let j = start; j <= end; j++) {
      let bestCost = previousCost[j - 1];
      let bestLength = previousLength[j - 1];
      if (previousCost[j] < bestCost) {
        bestCost = previousCost[j];
        bestLength = previousLength[j];
      }
      if (currentCost[j - 1] < bestCost) {
        bestCost = currentCost[j - 1];
        bestLength = currentLength[j - 1];
      }
      if (!finite(bestCost)) continue;
      currentCost[j] = bestCost + frameDistance(a[i - 1], b[j - 1]);
      currentLength[j] = bestLength + 1;
    }
    [previousCost, currentCost] = [currentCost, previousCost];
    [previousLength, currentLength] = [currentLength, previousLength];
  }
  const total = previousCost[m], length = previousLength[m];
  assert(finite(total) && length > 0, "DTW_ALIGNMENT_UNAVAILABLE");
  return total / length;
}

/**
 * Compare exactly two different source files. Caller must supply an explicit
 * threshold calibrated for its feature extractor and review costs.
 */
export function reviewDh76AudioDuplicateCandidate({
  left,
  right,
  maxNormalizedDistance,
  maxWarpRatio = 0.1
} = {}) {
  assert(left && right && left.sampleId !== right.sampleId,
    "DISTINCT_SAMPLES_REQUIRED");
  assert(finite(maxNormalizedDistance) && maxNormalizedDistance >= 0,
    "REVIEW_THRESHOLD_REQUIRED");
  assert(finite(maxWarpRatio) && maxWarpRatio >= 0 &&
    maxWarpRatio <= 0.5, "WARP_RATIO_INVALID");
  const dimension = validateSample(left);
  validateSample(right, dimension, left.featureSpec);
  const leftHash = left.sourceAudioSha256.toLowerCase();
  const rightHash = right.sourceAudioSha256.toLowerCase();

  if (leftHash === rightHash) {
    return Object.freeze({
      method: "DH76_LOG_MEL_ZNORM_BANDED_DTW",
      status: "EXACT_SOURCE_HASH_MATCH",
      candidateKind: "EXACT_SOURCE_HASH_MATCH",
      reviewRequired: true,
      distance: 0,
      threshold: maxNormalizedDistance,
      sampleIds: [left.sampleId, right.sampleId],
      speakerIds: [left.speakerId, right.speakerId],
      sourceAudioHashes: [leftHash, rightHash],
      automaticRejection: false
    });
  }

  const operations = left.frames.length * right.frames.length *
    dimension;
  assert(operations <= 20000000, "PAIRWISE_COMPUTE_BUDGET_EXCEEDED");
  const a = normalizeFrames(left.frames, dimension);
  const b = normalizeFrames(right.frames, dimension);
  const distance = dtwDistance(a, b, dimension, maxWarpRatio);
  const candidate = distance <= maxNormalizedDistance;
  return Object.freeze({
    method: "DH76_LOG_MEL_ZNORM_BANDED_DTW",
    status: candidate ? "POTENTIAL_DUPLICATE_REQUIRES_HUMAN_REVIEW" :
      "NO_CANDIDATE_AT_SUPPLIED_THRESHOLD",
    candidateKind: "DTW_FEATURE_DISTANCE",
    reviewRequired: candidate,
    distance,
    threshold: maxNormalizedDistance,
    maxWarpRatio,
    sampleIds: [left.sampleId, right.sampleId],
    speakerIds: [left.speakerId, right.speakerId],
    sourceAudioHashes: [leftHash, rightHash],
    automaticRejection: false,
    limitations: [
      "A candidate is not proof that two files contain the same performance.",
      "A non-candidate is not proof that two performances are distinct.",
      "Thresholds require calibration on representative, human-labelled pairs.",
      "The comparison requires compatible LOG_MEL feature extraction and may miss codec, accompaniment, noise, crop, or performance changes.",
      "This is a pairwise CPU screening primitive, not a corpus-wide index or trained audio fingerprint model."
    ]
  });
}
