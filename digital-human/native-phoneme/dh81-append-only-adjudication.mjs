/**
 * DH-81: append-only adjudication records for unresolved DH-78 audio-pair reviews.
 * Original reviews are never modified or deleted.
 */
import {
  validateDh78ReviewEvent,
  summarizeDh78PairReviews
} from "./dh78-human-audio-pair-review.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const FINAL_LABELS = new Set(["DUPLICATE", "NOT_DUPLICATE"]);
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function validId(value) { return typeof value === "string" && value.trim().length > 0; }
function validTimestamp(value) {
  return typeof value === "string" && ISO_UTC.test(value) && Number.isFinite(Date.parse(value));
}
function sorted(values) { return [...values].sort(); }

export function validateDh81AdjudicationEvent(event) {
  assert(event && typeof event === "object" && !Array.isArray(event), "ADJUDICATION_EVENT_INVALID");
  for (const key of ["adjudicationId","pairId","adjudicatorId","audioAAssetId","audioBAssetId","featureContractId"]) {
    assert(validId(event[key]), "ADJUDICATION_FIELD_INVALID_" + key.toUpperCase());
  }
  assert(event.audioAAssetId !== event.audioBAssetId, "ADJUDICATION_AUDIO_ASSETS_MUST_DIFFER");
  assert(SHA256.test(event.audioASha256 || "") && SHA256.test(event.audioBSha256 || ""),
    "ADJUDICATION_AUDIO_SHA256_INVALID");
  assert(validTimestamp(event.adjudicatedAt), "ADJUDICATION_TIMESTAMP_INVALID");
  assert(FINAL_LABELS.has(event.finalLabel), "ADJUDICATION_LABEL_INVALID");
  assert(Array.isArray(event.sourceGroupIds) &&
    (event.sourceGroupIds.length === 1 || event.sourceGroupIds.length === 2) &&
    event.sourceGroupIds.every(validId) && new Set(event.sourceGroupIds).size === event.sourceGroupIds.length,
    "ADJUDICATION_SOURCE_GROUPS_INVALID");
  assert(event.finalLabel !== "DUPLICATE" || event.sourceGroupIds.length === 1,
    "DUPLICATE_REQUIRES_ONE_SOURCE_GROUP");
  assert(event.finalLabel !== "NOT_DUPLICATE" || event.sourceGroupIds.length === 2,
    "NON_DUPLICATE_REQUIRES_TWO_SOURCE_GROUPS");
  assert(typeof event.rationale === "string" && event.rationale.trim().length >= 10,
    "ADJUDICATION_RATIONALE_REQUIRED");
  return Object.freeze({
    adjudicationId:event.adjudicationId, pairId:event.pairId,
    adjudicatorId:event.adjudicatorId, adjudicatedAt:event.adjudicatedAt,
    finalLabel:event.finalLabel, audioAAssetId:event.audioAAssetId,
    audioBAssetId:event.audioBAssetId,
    audioASha256:event.audioASha256.toLowerCase(), audioBSha256:event.audioBSha256.toLowerCase(),
    sourceGroupIds:Object.freeze(sorted(event.sourceGroupIds)),
    featureContractId:event.featureContractId, rationale:event.rationale.trim()
  });
}

/**
 * reviewEvents: original DH-78 events; adjudications: append-only DH-81 events.
 * Returns immutable per-pair audit records, keeping unresolved pairs unresolved.
 */
export function adjudicateDh78ReviewLedger(reviewEvents, adjudications = []) {
  assert(Array.isArray(reviewEvents) && reviewEvents.length > 0, "REVIEW_EVENTS_REQUIRED");
  assert(Array.isArray(adjudications), "ADJUDICATIONS_MUST_BE_ARRAY");
  const reviews = reviewEvents.map(validateDh78ReviewEvent);
  const reviewIds = new Set();
  const byPair = new Map();
  for (const review of reviews) {
    assert(!reviewIds.has(review.reviewId), "REVIEW_ID_DUPLICATE");
    reviewIds.add(review.reviewId);
    const list = byPair.get(review.pairId) || [];
    list.push(review);
    byPair.set(review.pairId, list);
  }

  const adjudicationIds = new Set();
  const byAdjudicationPair = new Map();
  for (const raw of adjudications) {
    const event = validateDh81AdjudicationEvent(raw);
    assert(!adjudicationIds.has(event.adjudicationId), "ADJUDICATION_ID_DUPLICATE");
    adjudicationIds.add(event.adjudicationId);
    assert(byPair.has(event.pairId), "ADJUDICATION_PAIR_NOT_FOUND");
    const list = byAdjudicationPair.get(event.pairId) || [];
    list.push(event);
    byAdjudicationPair.set(event.pairId, list);
  }

  const ledger = [];
  for (const [pairId, pairReviews] of byPair) {
    const summary = summarizeDh78PairReviews(pairReviews);
    const pairAdjudications = byAdjudicationPair.get(pairId) || [];
    assert(pairAdjudications.length <= 1, "MULTIPLE_ADJUDICATIONS_NOT_SUPPORTED");
    const first = pairReviews[0];
    assert(pairReviews.every(e =>
      e.audioAAssetId === first.audioAAssetId &&
      e.audioBAssetId === first.audioBAssetId &&
      e.audioASha256 === first.audioASha256 &&
      e.audioBSha256 === first.audioBSha256 &&
      e.featureContractId === first.featureContractId), "PAIR_REVIEW_EVIDENCE_CONFLICT");

    if (pairAdjudications.length === 0) {
      ledger.push(Object.freeze({
        pairId, status:summary.status === "CONSENSUS_REACHED" ? "CONSENSUS_REACHED" : "AWAITING_ADJUDICATION",
        originalReviews:Object.freeze([...pairReviews]), adjudication:null,
        finalLabel:summary.status === "CONSENSUS_REACHED" ? summary.labels[0] : null
      }));
      continue;
    }

    const adjudication = pairAdjudications[0];
    assert(summary.status !== "CONSENSUS_REACHED", "ADJUDICATION_NOT_ALLOWED_FOR_CONSENSUS_PAIR");
    assert(summary.reviewerCount >= 2, "TWO_PRIOR_REVIEWERS_REQUIRED");
    assert(!pairReviews.some(e => e.reviewerId === adjudication.adjudicatorId),
      "ADJUDICATOR_MUST_BE_INDEPENDENT");
    assert(adjudication.audioAAssetId === first.audioAAssetId &&
      adjudication.audioBAssetId === first.audioBAssetId &&
      adjudication.audioASha256 === first.audioASha256 &&
      adjudication.audioBSha256 === first.audioBSha256 &&
      adjudication.featureContractId === first.featureContractId,
      "ADJUDICATION_EVIDENCE_MISMATCH");
    const latestReviewAt = Math.max(...pairReviews.map(e => Date.parse(e.reviewedAt)));
    assert(Date.parse(adjudication.adjudicatedAt) >= latestReviewAt,
      "ADJUDICATION_PRECEDES_REVIEWS");

    ledger.push(Object.freeze({
      pairId, status:"ADJUDICATED",
      originalReviews:Object.freeze([...pairReviews]),
      adjudication,
      finalLabel:adjudication.finalLabel,
      sourceGroupIds:adjudication.sourceGroupIds
    }));
  }

  for (const pairId of byAdjudicationPair.keys()) {
    assert(byPair.has(pairId), "ADJUDICATION_PAIR_NOT_FOUND");
  }
  return Object.freeze({
    schema:"DH81_APPEND_ONLY_REVIEW_LEDGER_V1",
    pairCount:ledger.length,
    adjudicatedCount:ledger.filter(x => x.status === "ADJUDICATED").length,
    awaitingAdjudicationCount:ledger.filter(x => x.status === "AWAITING_ADJUDICATION").length,
    consensusCount:ledger.filter(x => x.status === "CONSENSUS_REACHED").length,
    pairs:Object.freeze(ledger)
  });
}
