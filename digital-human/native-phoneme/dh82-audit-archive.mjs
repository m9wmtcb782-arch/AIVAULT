/**
 * DH-82: integrity-linked, portable archive for DH-78/80/81 review evidence.
 * Hash chaining detects edits relative to a separately preserved root hash; it
 * does not authenticate reviewers, prove consent, or provide durable storage.
 */
import { createHash } from "node:crypto";
import { adjudicateDh78ReviewLedger } from "./dh81-append-only-adjudication.mjs";
import { importDh79ReviewEnvelope } from "./dh80-review-import-validation.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const GENESIS = "0".repeat(64);
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function validTimestamp(v) { return typeof v === "string" && ISO_UTC.test(v) && Number.isFinite(Date.parse(v)); }
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
}
function hash(value) { return createHash("sha256").update(canonical(value), "utf8").digest("hex"); }
function cloneJson(value) {
  const encoded = JSON.stringify(value);
  assert(encoded !== undefined, "ARCHIVE_VALUE_NOT_JSON_SERIALIZABLE");
  return JSON.parse(encoded);
}
function buildChain(reviewEvents, adjudications, distances) {
  const source = [
    ...reviewEvents.map(payload => ({ recordType: "REVIEW", payload })),
    ...adjudications.map(payload => ({ recordType: "ADJUDICATION", payload })),
    ...distances.map(payload => ({ recordType: "DISTANCE", payload }))
  ];
  let previousHash = GENESIS;
  const records = source.map((item, index) => {
    const body = { sequence: index + 1, recordType: item.recordType, previousHash, payload: item.payload };
    const recordHash = hash(body);
    previousHash = recordHash;
    return Object.freeze({ ...body, recordHash });
  });
  return Object.freeze({ records: Object.freeze(records), rootHash: previousHash });
}
function distancesToArray(distances) {
  assert(Array.isArray(distances), "DISTANCES_MUST_BE_ARRAY");
  const seen = new Set();
  return distances.map(item => {
    assert(item && typeof item.pairId === "string" && item.pairId.trim(), "DISTANCE_PAIR_ID_INVALID");
    assert(Number.isFinite(item.distance) && item.distance >= 0, "PAIR_DISTANCE_INVALID");
    assert(!seen.has(item.pairId), "PAIR_DISTANCE_DUPLICATE");
    seen.add(item.pairId);
    return { pairId: item.pairId, distance: item.distance };
  });
}

export function createDh82AuditArchive({ reviewEvents, adjudications = [], distances = [], exportedAt }) {
  assert(Array.isArray(reviewEvents) && reviewEvents.length > 0, "REVIEW_EVENTS_REQUIRED");
  assert(Array.isArray(adjudications), "ADJUDICATIONS_MUST_BE_ARRAY");
  assert(validTimestamp(exportedAt), "EXPORT_TIMESTAMP_INVALID");
  const rawReviews = cloneJson(reviewEvents);
  const rawAdjudications = cloneJson(adjudications);
  const validatedDistances = distancesToArray(distances);
  const ledger = adjudicateDh78ReviewLedger(rawReviews, rawAdjudications);
  const dh80 = importDh79ReviewEnvelope({
    schema: "DH78_REVIEW_EVENTS_V1", exportedAt, events: rawReviews
  }, { distances: validatedDistances });

  const distanceByPair = new Map(validatedDistances.map(x => [x.pairId, x.distance]));
  const adjudicatedPairs = [];
  const pendingAdjudicatedDistance = [];
  for (const pair of ledger.pairs.filter(item => item.status === "ADJUDICATED")) {
    if (!distanceByPair.has(pair.pairId)) {
      pendingAdjudicatedDistance.push(Object.freeze({
        pairId: pair.pairId, status: "AWAITING_VALIDATED_DH76_DISTANCE",
        resolution: "DH81_ADJUDICATION"
      }));
      continue;
    }
    adjudicatedPairs.push(Object.freeze({
      pairId: pair.pairId,
      duplicate: pair.finalLabel === "DUPLICATE",
      distance: distanceByPair.get(pair.pairId),
      sourceGroupIds: pair.sourceGroupIds,
      resolution: "DH81_ADJUDICATION"
    }));
  }
  const consensusPairs = dh80.dh77LabelledPairs.map(pair => Object.freeze({
    ...pair, resolution: "DH78_CONSENSUS"
  }));
  const chain = buildChain(rawReviews, rawAdjudications, validatedDistances);
  return Object.freeze({
    schema: "DH82_INTEGRITY_LINKED_AUDIO_REVIEW_ARCHIVE_V1",
    exportedAt,
    integrity: Object.freeze({
      algorithm: "SHA-256",
      genesisHash: GENESIS,
      rootHash: chain.rootHash,
      recordCount: chain.records.length,
      threatModel: "Detects record modification when the expected rootHash is preserved independently; not a signature or identity proof."
    }),
    records: chain.records,
    reviewEvents: Object.freeze(rawReviews),
    adjudications: Object.freeze(rawAdjudications),
    distances: Object.freeze(validatedDistances),
    dh81Ledger: ledger,
    dh80Import: dh80,
    dh77Export: Object.freeze({
      schema: "DH77_LABELLED_PAIRS_WITH_RESOLUTION_V1",
      pairs: Object.freeze([...consensusPairs, ...adjudicatedPairs]),
      pendingDistance: Object.freeze([...dh80.pendingDistance, ...pendingAdjudicatedDistance]),
      unresolvedPairs: Object.freeze(ledger.pairs
        .filter(pair => pair.status === "AWAITING_ADJUDICATION")
        .map(pair => Object.freeze({ pairId: pair.pairId, status: pair.status })))
    })
  });
}

export function verifyDh82AuditArchive(archive, { expectedRootHash } = {}) {
  assert(archive && archive.schema === "DH82_INTEGRITY_LINKED_AUDIO_REVIEW_ARCHIVE_V1",
    "ARCHIVE_SCHEMA_UNSUPPORTED");
  assert(archive.integrity && SHA256.test(archive.integrity.rootHash || ""),
    "ARCHIVE_ROOT_HASH_INVALID");
  if (expectedRootHash !== undefined) {
    assert(SHA256.test(expectedRootHash) && expectedRootHash === archive.integrity.rootHash,
      "ARCHIVE_TRUSTED_ROOT_MISMATCH");
  }
  assert(Array.isArray(archive.records), "ARCHIVE_RECORDS_REQUIRED");
  let previousHash = GENESIS;
  for (let i = 0; i < archive.records.length; i++) {
    const record = archive.records[i];
    assert(record && record.sequence === i + 1, "ARCHIVE_SEQUENCE_INVALID");
    assert(record.previousHash === previousHash, "ARCHIVE_CHAIN_LINK_INVALID");
    assert(record.recordType === "REVIEW" || record.recordType === "ADJUDICATION" || record.recordType === "DISTANCE",
      "ARCHIVE_RECORD_TYPE_INVALID");
    assert(record.recordHash === hash({
      sequence: record.sequence, recordType: record.recordType,
      previousHash: record.previousHash, payload: record.payload
    }), "ARCHIVE_RECORD_HASH_MISMATCH");
    previousHash = record.recordHash;
  }
  assert(previousHash === archive.integrity.rootHash, "ARCHIVE_ROOT_HASH_MISMATCH");
  assert(archive.integrity.recordCount === archive.records.length, "ARCHIVE_RECORD_COUNT_MISMATCH");
  const rebuilt = createDh82AuditArchive({
    reviewEvents: archive.reviewEvents,
    adjudications: archive.adjudications,
    distances: archive.distances,
    exportedAt: archive.exportedAt
  });
  assert(canonical(rebuilt) === canonical(archive), "ARCHIVE_DERIVED_DATA_MISMATCH");
  return Object.freeze({
    valid: true, recordCount: archive.records.length,
    rootHash: archive.integrity.rootHash,
    pairCount: archive.dh81Ledger.pairCount,
    exportedPairCount: archive.dh77Export.pairs.length
  });
}
