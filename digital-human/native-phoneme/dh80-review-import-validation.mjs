/**
 * DH-80: validate DH-79 export envelopes and bridge reviewed pairs to DH-77.
 * No distance is inferred: a validated DH-76 distance must be supplied separately.
 */
import {
  validateDh78ReviewEvent,
  summarizeDh78PairReviews,
  exportDh78ResolvedPairForDh77
} from "./dh78-human-audio-pair-review.mjs";

const ISO_UTC = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$/;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function validText(value) { return typeof value === "string" && value.trim().length > 0; }
function canonicalGroups(groups) { return [...groups].sort(); }

export function importDh79ReviewEnvelope(envelope, { distances = [] } = {}) {
  assert(envelope && typeof envelope === "object" && !Array.isArray(envelope), "ENVELOPE_INVALID");
  assert(envelope.schema === "DH78_REVIEW_EVENTS_V1", "ENVELOPE_SCHEMA_UNSUPPORTED");
  assert(typeof envelope.exportedAt === "string" && ISO_UTC.test(envelope.exportedAt) &&
    Number.isFinite(Date.parse(envelope.exportedAt)), "ENVELOPE_TIMESTAMP_INVALID");
  assert(Array.isArray(envelope.events) && envelope.events.length > 0, "ENVELOPE_EVENTS_REQUIRED");
  assert(Array.isArray(distances), "DISTANCES_MUST_BE_ARRAY");

  const reviewIds = new Set();
  const normalized = envelope.events.map(raw => {
    const event = validateDh78ReviewEvent(raw);
    assert(!reviewIds.has(event.reviewId), "REVIEW_ID_DUPLICATE_IN_ENVELOPE");
    reviewIds.add(event.reviewId);
    return Object.freeze({ ...event, sourceGroupIds: Object.freeze(canonicalGroups(event.sourceGroupIds)) });
  });

  const grouped = new Map();
  for (const event of normalized) {
    const list = grouped.get(event.pairId) || [];
    list.push(event);
    grouped.set(event.pairId, list);
  }

  const distanceByPair = new Map();
  for (const item of distances) {
    assert(item && validText(item.pairId), "DISTANCE_PAIR_ID_INVALID");
    assert(Number.isFinite(item.distance) && item.distance >= 0, "PAIR_DISTANCE_INVALID");
    assert(!distanceByPair.has(item.pairId), "PAIR_DISTANCE_DUPLICATE");
    assert(grouped.has(item.pairId), "DISTANCE_PAIR_NOT_IN_ENVELOPE");
    distanceByPair.set(item.pairId, item.distance);
  }

  const pairs = [];
  const pendingDistance = [];
  const unresolved = [];
  for (const [pairId, events] of grouped) {
    const first = events[0];
    for (const event of events) {
      assert(event.audioAAssetId === first.audioAAssetId &&
        event.audioBAssetId === first.audioBAssetId &&
        event.audioASha256 === first.audioASha256 &&
        event.audioBSha256 === first.audioBSha256 &&
        event.featureContractId === first.featureContractId,
        "PAIR_EVIDENCE_CONFLICT");
    }
    const summary = summarizeDh78PairReviews(events);
    if (summary.status !== "CONSENSUS_REACHED") {
      unresolved.push(Object.freeze({ pairId, status: summary.status,
        reviewerCount: summary.reviewerCount, labels: summary.labels }));
      continue;
    }
    assert(events.every(event => event.sourceGroupIds.join("|") === first.sourceGroupIds.join("|")),
      "PAIR_SOURCE_GROUP_CONFLICT");
    if (!distanceByPair.has(pairId)) {
      pendingDistance.push(Object.freeze({ pairId, status: "AWAITING_VALIDATED_DH76_DISTANCE",
        duplicate: summary.labels[0] === "DUPLICATE",
        sourceGroupIds: first.sourceGroupIds }));
      continue;
    }
    pairs.push(exportDh78ResolvedPairForDh77(summary, distanceByPair.get(pairId)));
  }

  return Object.freeze({
    schema: "DH80_DH77_IMPORT_V1",
    status: unresolved.length || pendingDistance.length ? "PARTIAL_REVIEW_IMPORT" : "READY_FOR_DH77_CALIBRATION_INPUT",
    importedEventCount: normalized.length,
    reviewedPairCount: grouped.size,
    dh77CalibrationPairs: Object.freeze(pairs),
    pendingDistance: Object.freeze(pendingDistance),
    unresolvedPairs: Object.freeze(unresolved),
    limitations: Object.freeze([
      "Reviewer IDs are self-declared by DH-79 and are not authenticated.",
      "Human consensus is not proof of source-performance provenance.",
      "Distances must come from a separately validated DH-76 feature comparison; this adapter never estimates them.",
      "Re-encoded copies or inaccurate source-group declarations may evade provenance checks."
    ])
  });
}
