const SHA256 = /^[a-f0-9]{64}$/i;
const LABELS = new Set(["DUPLICATE", "NOT_DUPLICATE", "UNCERTAIN"]);
const ISO_UTC = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$/;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function validId(value) { return typeof value === "string" && value.trim().length > 0; }
export function validateDh78ReviewEvent(event) {
  assert(event && typeof event === "object" && !Array.isArray(event), "REVIEW_EVENT_INVALID");
  for (const key of ["reviewId","pairId","reviewerId","audioAAssetId","audioBAssetId","featureContractId"]) assert(validId(event[key]), "FIELD_INVALID_" + key.toUpperCase());
  assert(event.audioAAssetId !== event.audioBAssetId, "AUDIO_ASSETS_MUST_DIFFER");
  assert(LABELS.has(event.label), "REVIEW_LABEL_INVALID");
  assert(typeof event.reviewedAt === "string" && ISO_UTC.test(event.reviewedAt) && Number.isFinite(Date.parse(event.reviewedAt)), "REVIEW_TIMESTAMP_INVALID");
  assert(Array.isArray(event.sourceGroupIds) && (event.sourceGroupIds.length === 1 || event.sourceGroupIds.length === 2) && event.sourceGroupIds.every(validId) && new Set(event.sourceGroupIds).size === event.sourceGroupIds.length, "SOURCE_GROUPS_INVALID");
  assert(event.label !== "DUPLICATE" || event.sourceGroupIds.length === 1, "DUPLICATE_REQUIRES_ONE_SOURCE_GROUP");
  assert(event.label !== "NOT_DUPLICATE" || event.sourceGroupIds.length === 2, "NON_DUPLICATE_REQUIRES_TWO_SOURCE_GROUPS");
  assert(SHA256.test(event.audioASha256 || "") && SHA256.test(event.audioBSha256 || ""), "AUDIO_SHA256_INVALID");
  assert(typeof event.rationale === "string" && event.rationale.trim().length >= 3, "REVIEW_RATIONALE_REQUIRED");
  return Object.freeze({ reviewId:event.reviewId, pairId:event.pairId, reviewerId:event.reviewerId, reviewedAt:event.reviewedAt, label:event.label, audioAAssetId:event.audioAAssetId, audioBAssetId:event.audioBAssetId, audioASha256:event.audioASha256.toLowerCase(), audioBSha256:event.audioBSha256.toLowerCase(), sourceGroupIds:Object.freeze([...event.sourceGroupIds]), featureContractId:event.featureContractId, rationale:event.rationale.trim() });
}
export function summarizeDh78PairReviews(events) {
  assert(Array.isArray(events) && events.length > 0, "REVIEW_EVENTS_REQUIRED");
  const validated = events.map(validateDh78ReviewEvent), pairId = validated[0].pairId;
  assert(validated.every(e => e.pairId === pairId), "MIXED_PAIR_IDS");
  const reviewIds = new Set(), reviewerIds = new Set();
  for (const e of validated) { assert(!reviewIds.has(e.reviewId), "REVIEW_ID_DUPLICATE"); reviewIds.add(e.reviewId); assert(!reviewerIds.has(e.reviewerId), "REVIEWER_DUPLICATE"); reviewerIds.add(e.reviewerId); }
  const labels = new Set(validated.map(e => e.label));
  const resolved = validated.length >= 2 && labels.size === 1 && !labels.has("UNCERTAIN");
  return Object.freeze({ pairId, status:resolved ? "CONSENSUS_REACHED" : labels.size > 1 ? "REQUIRES_ADJUDICATION" : "INSUFFICIENT_OR_UNCERTAIN", reviewerCount:reviewerIds.size, labels:Object.freeze([...labels].sort()), events:Object.freeze(validated) });
}
export function exportDh78ResolvedPairForDh77(summary, distance) {
  assert(summary && summary.status === "CONSENSUS_REACHED", "PAIR_NOT_RESOLVED");
  assert(Number.isFinite(distance) && distance >= 0, "PAIR_DISTANCE_INVALID");
  const label = summary.labels[0], groups = summary.events[0].sourceGroupIds;
  assert(label === "DUPLICATE" || label === "NOT_DUPLICATE", "PAIR_LABEL_NOT_BINARY");
  assert(summary.events.every(e => e.sourceGroupIds.join("|") === groups.join("|")), "SOURCE_GROUP_PROVENANCE_CONFLICT");
  return Object.freeze({ pairId:summary.pairId, duplicate:label === "DUPLICATE", distance, sourceGroupIds:Object.freeze([...groups]) });
}
