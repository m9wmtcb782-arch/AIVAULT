/**
 * DH-78: human annotation and adjudication contracts for DH-76 candidate pairs.
 * Pure validation/aggregation only; persistence, playback UI and identity are caller-owned.
 */
const SHA256 = /^[a-f0-9]{64}$/i;
const LABELS = new Set([
  "SAME_PERFORMANCE",
  "DIFFERENT_PERFORMANCE",
  "UNCERTAIN"
]);

function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}

function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validateAudioSide(side, name) {
  assert(side && nonEmpty(side.sampleId), name + "_SAMPLE_ID_REQUIRED");
  assert(nonEmpty(side.sourceAudioSha256) &&
    SHA256.test(side.sourceAudioSha256), name + "_HASH_INVALID");
  assert(nonEmpty(side.assetRef), name + "_ASSET_REF_REQUIRED");
  return Object.freeze({
    sampleId: side.sampleId.trim(),
    sourceAudioSha256: side.sourceAudioSha256.toLowerCase(),
    assetRef: side.assetRef.trim()
  });
}

export function createDh78Annotation({
  annotationId,
  pairId,
  reviewerId,
  label,
  rationale,
  createdAt,
  left,
  right,
  pairDistance,
  featureContractId,
  annotationVersion = 1,
  candidateKind = "DTW_FEATURE_DISTANCE"
} = {}) {
  assert(nonEmpty(annotationId), "ANNOTATION_ID_REQUIRED");
  assert(nonEmpty(pairId), "PAIR_ID_REQUIRED");
  assert(nonEmpty(reviewerId), "REVIEWER_ID_REQUIRED");
  assert(LABELS.has(label), "ANNOTATION_LABEL_INVALID");
  assert(label !== "DIFFERENT_PERFORMANCE", "EXACT_HASH_CANNOT_BE_DIFFERENT_PERFORMANCE");
  assert(nonEmpty(rationale), "RATIONALE_REQUIRED");
  assert(typeof createdAt === "string" &&
    !Number.isNaN(Date.parse(createdAt)), "CREATED_AT_INVALID");
  assert(Number.isInteger(annotationVersion) && annotationVersion > 0,
    "ANNOTATION_VERSION_INVALID");
  assert(candidateKind === "DTW_FEATURE_DISTANCE", "CANDIDATE_KIND_INVALID");
  assert(nonEmpty(featureContractId), "FEATURE_CONTRACT_ID_REQUIRED");
  assert(Number.isFinite(pairDistance) && pairDistance >= 0,
    "PAIR_DISTANCE_INVALID");

  const leftAudio = validateAudioSide(left, "LEFT");
  const rightAudio = validateAudioSide(right, "RIGHT");
  assert(leftAudio.sampleId !== rightAudio.sampleId,
    "PAIR_SAMPLES_MUST_DIFFER");
  assert(leftAudio.sourceAudioSha256 !== rightAudio.sourceAudioSha256,
    "EXACT_HASH_PAIR_NOT_ANNOTATION_CANDIDATE");

  return Object.freeze({
    schema: "DH78_ANNOTATION_V1",
    annotationId: annotationId.trim(),
    pairId: pairId.trim(),
    reviewerId: reviewerId.trim(),
    label,
    rationale: rationale.trim(),
    createdAt: new Date(createdAt).toISOString(),
    annotationVersion,
    candidateKind,
    featureContractId: featureContractId.trim(),
    pairDistance,
    left: leftAudio,
    right: rightAudio
  });
}

export function adjudicateDh78Pair({
  pairId,
  annotations,
  minimumIndependentReviewers = 2
} = {}) {
  assert(nonEmpty(pairId), "PAIR_ID_REQUIRED");
  assert(Array.isArray(annotations) && annotations.length > 0,
    "ANNOTATIONS_REQUIRED");
  assert(Number.isInteger(minimumIndependentReviewers) &&
    minimumIndependentReviewers >= 2, "REVIEWER_MINIMUM_INVALID");

  const ids = new Set();
  const reviewers = new Set();
  const labels = new Set();
  for (const annotation of annotations) {
    assert(annotation?.schema === "DH78_ANNOTATION_V1",
      "ANNOTATION_SCHEMA_INVALID");
    assert(annotation.pairId === pairId, "PAIR_ID_MISMATCH");
    assert(nonEmpty(annotation.annotationId) &&
      !ids.has(annotation.annotationId), "ANNOTATION_ID_DUPLICATE");
    ids.add(annotation.annotationId);
    assert(nonEmpty(annotation.reviewerId), "REVIEWER_ID_REQUIRED");
    assert(!reviewers.has(annotation.reviewerId), "REVIEWER_DUPLICATE");
    reviewers.add(annotation.reviewerId);
    labels.add(annotation.label);
  }

  assert(reviewers.size >= minimumIndependentReviewers,
    "INSUFFICIENT_INDEPENDENT_REVIEWERS");

  const decisive = [...labels].filter(label =>
    label === "SAME_PERFORMANCE" || label === "DIFFERENT_PERFORMANCE");
  const unanimous = decisive.length === 1 && labels.size === 1;
  const label = unanimous ? decisive[0] :
    labels.has("UNCERTAIN") ? "NEEDS_ADJUDICATION" :
      "REVIEWER_DISAGREEMENT";

  return Object.freeze({
    schema: "DH78_ADJUDICATION_V1",
    pairId,
    status: unanimous ? "ADJUDICATED" : "PENDING_ADJUDICATION",
    label,
    reviewerCount: reviewers.size,
    annotationCount: annotations.length,
    annotationIds: [...ids],
    labels: [...labels].sort(),
    requiresHumanAdjudicator: !unanimous,
    exportEligible: unanimous
  });
}

/**
 * Export only unanimous, independently reviewed pairs. sourceGroupIds are
 * required from a separate provenance review; DH-78 will not infer them
 * from annotator labels or audio hashes.
 */
export function exportDh78LabelledPair({
  adjudication,
  annotations,
  sourceGroupIds
} = {}) {
  assert(adjudication?.schema === "DH78_ADJUDICATION_V1" &&
    adjudication.status === "ADJUDICATED" &&
    adjudication.exportEligible, "PAIR_NOT_ADJUDICATED");
  assert(Array.isArray(annotations) && annotations.length > 0,
    "ANNOTATIONS_REQUIRED");
  assert(Array.isArray(sourceGroupIds), "SOURCE_GROUPS_REQUIRED");

  const same = adjudication.label === "SAME_PERFORMANCE";
  assert(sourceGroupIds.length === (same ? 1 : 2),
    "SOURCE_GROUP_COUNT_INVALID");
  assert(sourceGroupIds.every(nonEmpty), "SOURCE_GROUP_ID_INVALID");
  assert(new Set(sourceGroupIds).size === sourceGroupIds.length,
    "SOURCE_GROUP_ID_DUPLICATE");

  const selected = annotations.filter(item =>
    adjudication.annotationIds.includes(item.annotationId));
  assert(selected.length === adjudication.annotationCount,
    "ADJUDICATION_ANNOTATIONS_INCOMPLETE");
  const first = selected[0];
  for (const item of selected) {
    assert(item.pairId === adjudication.pairId &&
      item.pairDistance === first.pairDistance &&
      item.featureContractId === first.featureContractId &&
      (item.candidateKind ?? "DTW_FEATURE_DISTANCE") === (first.candidateKind ?? "DTW_FEATURE_DISTANCE") &&
      item.left.sampleId === first.left.sampleId &&
      item.right.sampleId === first.right.sampleId &&
      item.left.sourceAudioSha256 === first.left.sourceAudioSha256 &&
      item.right.sourceAudioSha256 === first.right.sourceAudioSha256 &&
      item.left.assetRef === first.left.assetRef &&
      item.right.assetRef === first.right.assetRef,
    "ANNOTATION_PAIR_METADATA_CONFLICT");
  }

  const candidateKind = first.candidateKind ?? "DTW_FEATURE_DISTANCE";
  assert(candidateKind === "DTW_FEATURE_DISTANCE" || candidateKind === "EXACT_SOURCE_HASH_MATCH", "CANDIDATE_KIND_INVALID");
  if (candidateKind === "EXACT_SOURCE_HASH_MATCH") {
    assert(same && first.pairDistance === 0 &&
      first.featureContractId === "SHA256_EXACT_V1" &&
      first.left.sourceAudioSha256 === first.right.sourceAudioSha256,
    "EXACT_HASH_EXPORT_EVIDENCE_INVALID");
  }
  return Object.freeze({
    pairId: adjudication.pairId,
    duplicate: same,
    distance: first.pairDistance,
    candidateKind,
    sourceGroupIds: [...sourceGroupIds],
    provenanceStatus: "CALLER_SUPPLIED_REQUIRES_AUDIT",
    annotationIds: [...adjudication.annotationIds],
    reviewerCount: adjudication.reviewerCount,
    featureContractId: first.featureContractId,
    sourceAudioHashes: [
      first.left.sourceAudioSha256,
      first.right.sourceAudioSha256
    ],
    exportStatus: "DH77_INPUT_CANDIDATE_NOT_YET_VALIDATED"
  });
}


/**
 * Separate human-review record for DH-76 EXACT_SOURCE_HASH_MATCH.
 * It deliberately cannot enter DH-77 DTW threshold calibration.
 */
export function createDh78ExactHashAnnotation({
  annotationId, pairId, reviewerId, label, rationale, createdAt,
  left, right, annotationVersion = 1
} = {}) {
  assert(nonEmpty(annotationId), "ANNOTATION_ID_REQUIRED");
  assert(nonEmpty(pairId), "PAIR_ID_REQUIRED");
  assert(nonEmpty(reviewerId), "REVIEWER_ID_REQUIRED");
  assert(LABELS.has(label), "ANNOTATION_LABEL_INVALID");
  assert(nonEmpty(rationale), "RATIONALE_REQUIRED");
  assert(typeof createdAt === "string" && !Number.isNaN(Date.parse(createdAt)), "CREATED_AT_INVALID");
  assert(Number.isInteger(annotationVersion) && annotationVersion > 0, "ANNOTATION_VERSION_INVALID");
  const leftAudio = validateAudioSide(left, "LEFT");
  const rightAudio = validateAudioSide(right, "RIGHT");
  assert(leftAudio.sampleId !== rightAudio.sampleId, "PAIR_SAMPLES_MUST_DIFFER");
  assert(leftAudio.sourceAudioSha256 === rightAudio.sourceAudioSha256, "EXACT_HASH_MATCH_REQUIRED");
  return Object.freeze({
    schema: "DH78_ANNOTATION_V1",
    annotationId: annotationId.trim(),
    pairId: pairId.trim(),
    reviewerId: reviewerId.trim(),
    label,
    rationale: rationale.trim(),
    createdAt: new Date(createdAt).toISOString(),
    annotationVersion,
    candidateKind: "EXACT_SOURCE_HASH_MATCH",
    featureContractId: "SHA256_EXACT_V1",
    pairDistance: 0,
    left: leftAudio,
    right: rightAudio
  });
}
