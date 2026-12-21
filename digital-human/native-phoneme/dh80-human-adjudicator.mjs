/**
 * DH-80: explicit human adjudicator decision for DH-78 disputed pairs.
 * The adjudicator is a third identity, separate from both initial reviewers.
 */
const DECISIVE = new Set(["SAME_PERFORMANCE", "DIFFERENT_PERFORMANCE"]);
function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}
function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}
function validateAnnotationSet(pairId, annotations, initial) {
  assert(Array.isArray(annotations) && annotations.length >= 2, "TWO_REVIEWERS_REQUIRED");
  const ids = new Set(), reviewers = new Set();
  let first = null;
  for (const item of annotations) {
    assert(item?.schema === "DH78_ANNOTATION_V1", "ANNOTATION_SCHEMA_INVALID");
    assert(item.pairId === pairId, "PAIR_ID_MISMATCH");
    assert(nonEmpty(item.annotationId) && !ids.has(item.annotationId), "ANNOTATION_ID_DUPLICATE");
    assert(nonEmpty(item.reviewerId) && !reviewers.has(item.reviewerId), "REVIEWER_DUPLICATE");
    assert(["SAME_PERFORMANCE","DIFFERENT_PERFORMANCE","UNCERTAIN"].includes(item.label), "ANNOTATION_LABEL_INVALID");
    ids.add(item.annotationId); reviewers.add(item.reviewerId);
    if (!first) first = item;
    else {
      assert(item.pairDistance === first.pairDistance &&
        item.featureContractId === first.featureContractId &&
        (item.candidateKind ?? "DTW_FEATURE_DISTANCE") === (first.candidateKind ?? "DTW_FEATURE_DISTANCE") &&
        item.left?.sampleId === first.left?.sampleId &&
        item.right?.sampleId === first.right?.sampleId &&
        item.left?.sourceAudioSha256 === first.left?.sourceAudioSha256 &&
        item.right?.sourceAudioSha256 === first.right?.sourceAudioSha256 &&
        item.left?.assetRef === first.left?.assetRef &&
        item.right?.assetRef === first.right?.assetRef,
      "ANNOTATION_PAIR_METADATA_CONFLICT");
    }
  }
  assert(ids.size === initial.annotationCount, "ANNOTATION_COUNT_MISMATCH");
  for (const id of initial.annotationIds) assert(ids.has(id), "ANNOTATION_SET_MISMATCH");
  assert(reviewers.size >= 2, "TWO_REVIEWERS_REQUIRED");
  const candidateKind = first.candidateKind ?? "DTW_FEATURE_DISTANCE";
  assert(candidateKind === "DTW_FEATURE_DISTANCE" || candidateKind === "EXACT_SOURCE_HASH_MATCH", "CANDIDATE_KIND_INVALID");
  if (candidateKind === "EXACT_SOURCE_HASH_MATCH") {
    assert(first.pairDistance === 0 && first.featureContractId === "SHA256_EXACT_V1" &&
      first.left.sourceAudioSha256 === first.right.sourceAudioSha256,
    "EXACT_HASH_EVIDENCE_INVALID");
  }
  return { ids, reviewers, labels: [...new Set(annotations.map(item => item.label))].sort(), candidateKind };
}

export function createDh80HumanAdjudication({
  pairId,
  initialAdjudication,
  annotations,
  adjudicatorId,
  finalLabel,
  rationale,
  decidedAt
} = {}) {
  assert(nonEmpty(pairId), "PAIR_ID_REQUIRED");
  assert(initialAdjudication?.schema === "DH78_ADJUDICATION_V1" &&
    initialAdjudication.pairId === pairId, "INITIAL_ADJUDICATION_INVALID");
  assert(initialAdjudication.status === "PENDING_ADJUDICATION" &&
    initialAdjudication.requiresHumanAdjudicator === true &&
    initialAdjudication.exportEligible === false, "PAIR_DOES_NOT_REQUIRE_ADJUDICATION");
  assert(nonEmpty(adjudicatorId), "ADJUDICATOR_ID_REQUIRED");
  assert(DECISIVE.has(finalLabel), "FINAL_LABEL_INVALID");
  assert(nonEmpty(rationale), "ADJUDICATION_RATIONALE_REQUIRED");
  assert(typeof decidedAt === "string" && !Number.isNaN(Date.parse(decidedAt)), "DECIDED_AT_INVALID");

  const evidence = validateAnnotationSet(pairId, annotations, initialAdjudication);
  assert(!evidence.reviewers.has(adjudicatorId.trim()), "ADJUDICATOR_MUST_BE_INDEPENDENT");
  assert(evidence.candidateKind !== "EXACT_SOURCE_HASH_MATCH" || finalLabel === "SAME_PERFORMANCE", "EXACT_HASH_FINAL_LABEL_MUST_BE_SAME_PERFORMANCE");
  const timestamp = new Date(decidedAt).toISOString();
  const sourceAnnotationIds = [...evidence.ids].sort();
  const sourceReviewerIds = [...evidence.reviewers].sort();
  const exportAdjudication = Object.freeze({
    schema: "DH78_ADJUDICATION_V1",
    pairId,
    status: "ADJUDICATED",
    label: finalLabel,
    reviewerCount: evidence.reviewers.size,
    annotationCount: evidence.ids.size,
    annotationIds: sourceAnnotationIds,
    labels: evidence.labels,
    requiresHumanAdjudicator: false,
    exportEligible: true,
    resolution: "DH80_THIRD_PARTY_HUMAN_ADJUDICATION"
  });
  return Object.freeze({
    schema: "DH80_HUMAN_ADJUDICATOR_DECISION_V1",
    pairId,
    status: "ADJUDICATED_BY_HUMAN",
    originalStatus: "PENDING_ADJUDICATION",
    originalLabels: evidence.labels,
    finalLabel,
    adjudicatorId: adjudicatorId.trim(),
    rationale: rationale.trim(),
    decidedAt: timestamp,
    sourceAnnotationIds,
    sourceReviewerIds,
    exportAdjudication
  });
}
