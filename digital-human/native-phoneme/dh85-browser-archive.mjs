/**
 * DH-85: browser-native SHA-256 archive builder and portable transfer.
 * Uses Web Crypto + Web APIs only; no Node imports, network, or storage writes.
 * The resulting DH-82/DH-83 wire format is compatible with the Node modules.
 */
const REVIEW_SCHEMA = "DH78_REVIEW_EVENTS_V1";
const ARCHIVE_SCHEMA = "DH82_INTEGRITY_LINKED_AUDIO_REVIEW_ARCHIVE_V1";
const ENVELOPE_SCHEMA = "DH83_PORTABLE_ARCHIVE_V1";
const SHA256 = /^[a-f0-9]{64}$/i;
const ISO_UTC = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$/;
const GENESIS = "0".repeat(64);
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;

function assert(ok, code) { if (!ok) throw new TypeError(code); }
function validId(value) { return typeof value === "string" && value.trim().length > 0; }
function validTimestamp(value) {
  return typeof value === "string" && ISO_UTC.test(value) && Number.isFinite(Date.parse(value));
}
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}
function cloneJson(value) {
  const encoded = JSON.stringify(value);
  assert(encoded !== undefined, "ARCHIVE_VALUE_NOT_JSON_SERIALIZABLE");
  return JSON.parse(encoded);
}
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
async function sha256Hex(text) {
  assert(globalThis.crypto?.subtle && typeof TextEncoder !== "undefined", "WEB_CRYPTO_UNAVAILABLE_USE_HTTPS");
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
async function hash(value) { return sha256Hex(canonical(value)); }

function validateReviewEvent(event) {
  assert(event && typeof event === "object" && !Array.isArray(event), "REVIEW_EVENT_INVALID");
  for (const key of ["reviewId","pairId","reviewerId","audioAAssetId","audioBAssetId","featureContractId"]) {
    assert(validId(event[key]), "FIELD_INVALID_" + key.toUpperCase());
  }
  assert(event.audioAAssetId !== event.audioBAssetId, "AUDIO_ASSETS_MUST_DIFFER");
  assert(["DUPLICATE","NOT_DUPLICATE","UNCERTAIN"].includes(event.label), "REVIEW_LABEL_INVALID");
  assert(validTimestamp(event.reviewedAt), "REVIEW_TIMESTAMP_INVALID");
  assert(Array.isArray(event.sourceGroupIds) &&
    (event.sourceGroupIds.length === 1 || event.sourceGroupIds.length === 2) &&
    event.sourceGroupIds.every(validId) && new Set(event.sourceGroupIds).size === event.sourceGroupIds.length,
    "SOURCE_GROUPS_INVALID");
  assert(event.label !== "DUPLICATE" || event.sourceGroupIds.length === 1, "DUPLICATE_REQUIRES_ONE_SOURCE_GROUP");
  assert(event.label !== "NOT_DUPLICATE" || event.sourceGroupIds.length === 2, "NON_DUPLICATE_REQUIRES_TWO_SOURCE_GROUPS");
  assert(SHA256.test(event.audioASha256 || "") && SHA256.test(event.audioBSha256 || ""), "AUDIO_SHA256_INVALID");
  assert(typeof event.rationale === "string" && event.rationale.trim().length >= 3, "REVIEW_RATIONALE_REQUIRED");
  return Object.freeze({
    reviewId:event.reviewId, pairId:event.pairId, reviewerId:event.reviewerId,
    reviewedAt:event.reviewedAt, label:event.label,
    audioAAssetId:event.audioAAssetId, audioBAssetId:event.audioBAssetId,
    audioASha256:event.audioASha256.toLowerCase(), audioBSha256:event.audioBSha256.toLowerCase(),
    sourceGroupIds:Object.freeze([...event.sourceGroupIds]),
    featureContractId:event.featureContractId, rationale:event.rationale.trim()
  });
}
function summarizeReviews(events) {
  assert(Array.isArray(events) && events.length > 0, "REVIEW_EVENTS_REQUIRED");
  const validated = events.map(validateReviewEvent), pairId = validated[0].pairId;
  assert(validated.every(event => event.pairId === pairId), "MIXED_PAIR_IDS");
  const reviewIds = new Set(), reviewerIds = new Set();
  for (const event of validated) {
    assert(!reviewIds.has(event.reviewId), "REVIEW_ID_DUPLICATE");
    reviewIds.add(event.reviewId);
    assert(!reviewerIds.has(event.reviewerId), "REVIEWER_DUPLICATE");
    reviewerIds.add(event.reviewerId);
  }
  const labels = new Set(validated.map(event => event.label));
  const resolved = validated.length >= 2 && labels.size === 1 && !labels.has("UNCERTAIN");
  return Object.freeze({
    pairId, status:resolved ? "CONSENSUS_REACHED" : labels.size > 1 ? "REQUIRES_ADJUDICATION" : "INSUFFICIENT_OR_UNCERTAIN",
    reviewerCount:reviewerIds.size, labels:Object.freeze([...labels].sort()), events:Object.freeze(validated)
  });
}
function validateAdjudicationEvent(event) {
  assert(event && typeof event === "object" && !Array.isArray(event), "ADJUDICATION_EVENT_INVALID");
  for (const key of ["adjudicationId","pairId","adjudicatorId","audioAAssetId","audioBAssetId","featureContractId"]) {
    assert(validId(event[key]), "ADJUDICATION_FIELD_INVALID_" + key.toUpperCase());
  }
  assert(event.audioAAssetId !== event.audioBAssetId, "ADJUDICATION_AUDIO_ASSETS_MUST_DIFFER");
  assert(SHA256.test(event.audioASha256 || "") && SHA256.test(event.audioBSha256 || ""), "ADJUDICATION_AUDIO_SHA256_INVALID");
  assert(validTimestamp(event.adjudicatedAt), "ADJUDICATION_TIMESTAMP_INVALID");
  assert(event.finalLabel === "DUPLICATE" || event.finalLabel === "NOT_DUPLICATE", "ADJUDICATION_LABEL_INVALID");
  assert(Array.isArray(event.sourceGroupIds) &&
    (event.sourceGroupIds.length === 1 || event.sourceGroupIds.length === 2) &&
    event.sourceGroupIds.every(validId) && new Set(event.sourceGroupIds).size === event.sourceGroupIds.length,
    "ADJUDICATION_SOURCE_GROUPS_INVALID");
  assert(event.finalLabel !== "DUPLICATE" || event.sourceGroupIds.length === 1, "DUPLICATE_REQUIRES_ONE_SOURCE_GROUP");
  assert(event.finalLabel !== "NOT_DUPLICATE" || event.sourceGroupIds.length === 2, "NON_DUPLICATE_REQUIRES_TWO_SOURCE_GROUPS");
  assert(typeof event.rationale === "string" && event.rationale.trim().length >= 10, "ADJUDICATION_RATIONALE_REQUIRED");
  return Object.freeze({
    adjudicationId:event.adjudicationId, pairId:event.pairId, adjudicatorId:event.adjudicatorId,
    adjudicatedAt:event.adjudicatedAt, finalLabel:event.finalLabel,
    audioAAssetId:event.audioAAssetId, audioBAssetId:event.audioBAssetId,
    audioASha256:event.audioASha256.toLowerCase(), audioBSha256:event.audioBSha256.toLowerCase(),
    sourceGroupIds:Object.freeze([...event.sourceGroupIds].sort()),
    featureContractId:event.featureContractId, rationale:event.rationale.trim()
  });
}
function buildLedger(reviewEvents, adjudications) {
  assert(Array.isArray(reviewEvents) && reviewEvents.length > 0, "REVIEW_EVENTS_REQUIRED");
  assert(Array.isArray(adjudications), "ADJUDICATIONS_MUST_BE_ARRAY");
  const reviews = reviewEvents.map(validateReviewEvent), reviewIds = new Set(), byPair = new Map();
  for (const review of reviews) {
    assert(!reviewIds.has(review.reviewId), "REVIEW_ID_DUPLICATE"); reviewIds.add(review.reviewId);
    const list = byPair.get(review.pairId) || []; list.push(review); byPair.set(review.pairId, list);
  }
  const adjudicationIds = new Set(), byAdjudicationPair = new Map();
  for (const raw of adjudications) {
    const event = validateAdjudicationEvent(raw);
    assert(!adjudicationIds.has(event.adjudicationId), "ADJUDICATION_ID_DUPLICATE"); adjudicationIds.add(event.adjudicationId);
    assert(byPair.has(event.pairId), "ADJUDICATION_PAIR_NOT_FOUND");
    const list = byAdjudicationPair.get(event.pairId) || []; list.push(event); byAdjudicationPair.set(event.pairId, list);
  }
  const ledger = [];
  for (const [pairId, pairReviews] of byPair) {
    const summary = summarizeReviews(pairReviews), pairAdjudications = byAdjudicationPair.get(pairId) || [];
    assert(pairAdjudications.length <= 1, "MULTIPLE_ADJUDICATIONS_NOT_SUPPORTED");
    const first = pairReviews[0];
    assert(pairReviews.every(event => event.audioAAssetId === first.audioAAssetId &&
      event.audioBAssetId === first.audioBAssetId && event.audioASha256 === first.audioASha256 &&
      event.audioBSha256 === first.audioBSha256 && event.featureContractId === first.featureContractId),
      "PAIR_REVIEW_EVIDENCE_CONFLICT");
    if (!pairAdjudications.length) {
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
    assert(!pairReviews.some(event => event.reviewerId === adjudication.adjudicatorId), "ADJUDICATOR_MUST_BE_INDEPENDENT");
    assert(adjudication.audioAAssetId === first.audioAAssetId &&
      adjudication.audioBAssetId === first.audioBAssetId &&
      adjudication.audioASha256 === first.audioASha256 &&
      adjudication.audioBSha256 === first.audioBSha256 &&
      adjudication.featureContractId === first.featureContractId, "ADJUDICATION_EVIDENCE_MISMATCH");
    const latestReviewAt = Math.max(...pairReviews.map(event => Date.parse(event.reviewedAt)));
    assert(Date.parse(adjudication.adjudicatedAt) >= latestReviewAt, "ADJUDICATION_PRECEDES_REVIEWS");
    ledger.push(Object.freeze({
      pairId, status:"ADJUDICATED", originalReviews:Object.freeze([...pairReviews]),
      adjudication, finalLabel:adjudication.finalLabel, sourceGroupIds:adjudication.sourceGroupIds
    }));
  }
  return Object.freeze({
    schema:"DH81_APPEND_ONLY_REVIEW_LEDGER_V1", pairCount:ledger.length,
    adjudicatedCount:ledger.filter(item => item.status === "ADJUDICATED").length,
    awaitingAdjudicationCount:ledger.filter(item => item.status === "AWAITING_ADJUDICATION").length,
    consensusCount:ledger.filter(item => item.status === "CONSENSUS_REACHED").length,
    pairs:Object.freeze(ledger)
  });
}
function distancesToArray(distances) {
  assert(Array.isArray(distances), "DISTANCES_MUST_BE_ARRAY");
  const seen = new Set();
  return distances.map(item => {
    assert(item && validId(item.pairId), "DISTANCE_PAIR_ID_INVALID");
    assert(Number.isFinite(item.distance) && item.distance >= 0, "PAIR_DISTANCE_INVALID");
    assert(!seen.has(item.pairId), "PAIR_DISTANCE_DUPLICATE"); seen.add(item.pairId);
    return { pairId:item.pairId, distance:item.distance };
  });
}
function buildDh80Import(reviewEvents, exportedAt, distances) {
  assert(validTimestamp(exportedAt), "ENVELOPE_TIMESTAMP_INVALID");
  const normalized = reviewEvents.map(raw => {
    const event = validateReviewEvent(raw);
    return Object.freeze({ ...event, sourceGroupIds:Object.freeze([...event.sourceGroupIds].sort()) });
  });
  const grouped = new Map();
  for (const event of normalized) {
    const list = grouped.get(event.pairId) || []; list.push(event); grouped.set(event.pairId, list);
  }
  const distanceByPair = new Map();
  for (const item of distances) {
    assert(grouped.has(item.pairId), "DISTANCE_PAIR_NOT_IN_ENVELOPE");
    assert(!distanceByPair.has(item.pairId), "PAIR_DISTANCE_DUPLICATE");
    distanceByPair.set(item.pairId, item.distance);
  }
  const pairs = [], pendingDistance = [], unresolved = [];
  for (const [pairId, events] of grouped) {
    const first = events[0];
    assert(events.every(event => event.audioAAssetId === first.audioAAssetId &&
      event.audioBAssetId === first.audioBAssetId && event.audioASha256 === first.audioASha256 &&
      event.audioBSha256 === first.audioBSha256 && event.featureContractId === first.featureContractId),
      "PAIR_EVIDENCE_CONFLICT");
    const summary = summarizeReviews(events);
    if (summary.status !== "CONSENSUS_REACHED") {
      unresolved.push(Object.freeze({ pairId, status:summary.status, reviewerCount:summary.reviewerCount, labels:summary.labels }));
      continue;
    }
    assert(events.every(event => event.sourceGroupIds.join("|") === first.sourceGroupIds.join("|")),
      "PAIR_SOURCE_GROUP_CONFLICT");
    if (!distanceByPair.has(pairId)) {
      pendingDistance.push(Object.freeze({
        pairId, status:"AWAITING_VALIDATED_DH76_DISTANCE",
        duplicate:summary.labels[0] === "DUPLICATE", sourceGroupIds:first.sourceGroupIds
      }));
      continue;
    }
    pairs.push(Object.freeze({
      pairId, duplicate:summary.labels[0] === "DUPLICATE",
      distance:distanceByPair.get(pairId), sourceGroupIds:Object.freeze([...first.sourceGroupIds])
    }));
  }
  return Object.freeze({
    schema:"DH80_DH77_IMPORT_V1",
    status:unresolved.length || pendingDistance.length ? "PARTIAL_REVIEW_IMPORT" : "READY_FOR_DH77_PAIR_DATA_SPLIT",
    importedEventCount:normalized.length, reviewedPairCount:grouped.size,
    dh77LabelledPairs:Object.freeze(pairs), pendingDistance:Object.freeze(pendingDistance),
    unresolvedPairs:Object.freeze(unresolved),
    limitations:Object.freeze([
      "Reviewer IDs are self-declared by DH-79 and are not authenticated.",
      "Human consensus is not proof of source-performance provenance.",
      "Distances must come from a separately validated DH-76 feature comparison; this adapter never estimates them.",
      "Re-encoded copies or inaccurate source-group declarations may evade provenance checks."
    ])
  });
}

export async function createDh85BrowserArchive({ reviewEvents, adjudications = [], distances = [], exportedAt }) {
  assert(Array.isArray(reviewEvents) && reviewEvents.length > 0, "REVIEW_EVENTS_REQUIRED");
  assert(Array.isArray(adjudications), "ADJUDICATIONS_MUST_BE_ARRAY");
  assert(validTimestamp(exportedAt), "EXPORT_TIMESTAMP_INVALID");
  const rawReviews = cloneJson(reviewEvents), rawAdjudications = cloneJson(adjudications);
  const validatedDistances = distancesToArray(distances);
  const ledger = buildLedger(rawReviews, rawAdjudications);
  const dh80 = buildDh80Import(rawReviews, exportedAt, validatedDistances);
  const distanceByPair = new Map(validatedDistances.map(item => [item.pairId, item.distance]));
  const adjudicatedPairs = [], pendingAdjudicatedDistance = [];
  for (const pair of ledger.pairs.filter(item => item.status === "ADJUDICATED")) {
    if (!distanceByPair.has(pair.pairId)) {
      pendingAdjudicatedDistance.push(Object.freeze({
        pairId:pair.pairId, status:"AWAITING_VALIDATED_DH76_DISTANCE", resolution:"DH81_ADJUDICATION"
      }));
      continue;
    }
    adjudicatedPairs.push(Object.freeze({
      pairId:pair.pairId, duplicate:pair.finalLabel === "DUPLICATE",
      distance:distanceByPair.get(pair.pairId), sourceGroupIds:pair.sourceGroupIds,
      resolution:"DH81_ADJUDICATION"
    }));
  }
  const consensusPairs = dh80.dh77LabelledPairs.map(pair => Object.freeze({ ...pair, resolution:"DH78_CONSENSUS" }));
  const source = [
    ...rawReviews.map(payload => ({ recordType:"REVIEW", payload })),
    ...rawAdjudications.map(payload => ({ recordType:"ADJUDICATION", payload })),
    ...validatedDistances.map(payload => ({ recordType:"DISTANCE", payload }))
  ];
  let previousHash = GENESIS;
  const records = [];
  for (let index = 0; index < source.length; index++) {
    const item = source[index];
    const body = { sequence:index + 1, recordType:item.recordType, previousHash, payload:item.payload };
    const recordHash = await hash(body);
    previousHash = recordHash;
    records.push(Object.freeze({ ...body, recordHash }));
  }
  const archive = {
    schema:ARCHIVE_SCHEMA, exportedAt,
    integrity:Object.freeze({
      algorithm:"SHA-256", genesisHash:GENESIS, rootHash:previousHash,
      recordCount:records.length,
      threatModel:"Detects record modification when the expected rootHash is preserved independently; not a signature or identity proof."
    }),
    records:Object.freeze(records), reviewEvents:Object.freeze(rawReviews),
    adjudications:Object.freeze(rawAdjudications), distances:Object.freeze(validatedDistances),
    dh81Ledger:ledger, dh80Import:dh80,
    dh77Export:Object.freeze({
      schema:"DH77_LABELLED_PAIRS_WITH_RESOLUTION_V1",
      pairs:Object.freeze([...consensusPairs,...adjudicatedPairs]),
      pendingDistance:Object.freeze([...dh80.pendingDistance,...pendingAdjudicatedDistance]),
      unresolvedPairs:Object.freeze(ledger.pairs.filter(pair => pair.status === "AWAITING_ADJUDICATION")
        .map(pair => Object.freeze({ pairId:pair.pairId,status:pair.status })))
    })
  };
  return deepFreeze(archive);
}
export async function verifyDh85BrowserArchive(archive, { expectedRootHash } = {}) {
  assert(archive && archive.schema === ARCHIVE_SCHEMA, "ARCHIVE_SCHEMA_UNSUPPORTED");
  assert(archive.integrity && SHA256.test(archive.integrity.rootHash || ""), "ARCHIVE_ROOT_HASH_INVALID");
  if (expectedRootHash !== undefined) {
    assert(SHA256.test(expectedRootHash) && expectedRootHash === archive.integrity.rootHash, "ARCHIVE_TRUSTED_ROOT_MISMATCH");
  }
  assert(Array.isArray(archive.records), "ARCHIVE_RECORDS_REQUIRED");
  let previousHash = GENESIS;
  for (let index = 0; index < archive.records.length; index++) {
    const record = archive.records[index];
    assert(record && record.sequence === index + 1, "ARCHIVE_SEQUENCE_INVALID");
    assert(record.previousHash === previousHash, "ARCHIVE_CHAIN_LINK_INVALID");
    assert(["REVIEW","ADJUDICATION","DISTANCE"].includes(record.recordType), "ARCHIVE_RECORD_TYPE_INVALID");
    assert(record.recordHash === await hash({
      sequence:record.sequence, recordType:record.recordType,
      previousHash:record.previousHash, payload:record.payload
    }), "ARCHIVE_RECORD_HASH_MISMATCH");
    previousHash = record.recordHash;
  }
  assert(previousHash === archive.integrity.rootHash, "ARCHIVE_ROOT_HASH_MISMATCH");
  assert(archive.integrity.recordCount === archive.records.length, "ARCHIVE_RECORD_COUNT_MISMATCH");
  const rebuilt = await createDh85BrowserArchive({
    reviewEvents:archive.reviewEvents, adjudications:archive.adjudications,
    distances:archive.distances, exportedAt:archive.exportedAt
  });
  assert(canonical(rebuilt) === canonical(archive), "ARCHIVE_DERIVED_DATA_MISMATCH");
  return Object.freeze({
    valid:true, recordCount:archive.records.length, rootHash:archive.integrity.rootHash,
    pairCount:archive.dh81Ledger.pairCount, exportedPairCount:archive.dh77Export.pairs.length
  });
}
export async function exportDh85PortableArchive(archive) {
  assert(archive && archive.schema === ARCHIVE_SCHEMA, "DH82_ARCHIVE_REQUIRED");
  await verifyDh85BrowserArchive(archive);
  const snapshot = cloneJson(archive);
  const envelope = {
    schema:ENVELOPE_SCHEMA, formatVersion:1, archiveSchema:ARCHIVE_SCHEMA,
    payloadSha256:await hash(snapshot), archive:snapshot
  };
  return JSON.stringify(JSON.parse(canonical(envelope)), null, 2) + "\n";
}
export async function importDh85PortableArchive(serialized, { expectedRootHash, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  assert(typeof serialized === "string" && serialized.length > 0, "PORTABLE_ARCHIVE_TEXT_REQUIRED");
  assert(Number.isSafeInteger(maxBytes) && maxBytes > 0, "MAX_BYTES_INVALID");
  const byteLength = new TextEncoder().encode(serialized).byteLength;
  assert(byteLength <= maxBytes, "PORTABLE_ARCHIVE_TOO_LARGE");
  let envelope;
  try { envelope = JSON.parse(serialized); } catch { throw new TypeError("PORTABLE_ARCHIVE_JSON_INVALID"); }
  assert(envelope && typeof envelope === "object" && !Array.isArray(envelope), "PORTABLE_ARCHIVE_ENVELOPE_INVALID");
  assert(envelope.schema === ENVELOPE_SCHEMA, "PORTABLE_ARCHIVE_SCHEMA_UNSUPPORTED");
  assert(envelope.formatVersion === 1, "PORTABLE_ARCHIVE_VERSION_UNSUPPORTED");
  assert(envelope.archiveSchema === ARCHIVE_SCHEMA, "PORTABLE_ARCHIVE_PAYLOAD_SCHEMA_UNSUPPORTED");
  assert(envelope.archive && envelope.archive.schema === ARCHIVE_SCHEMA, "DH82_ARCHIVE_REQUIRED");
  assert(SHA256.test(envelope.payloadSha256 || ""), "PORTABLE_ARCHIVE_DIGEST_INVALID");
  assert(await hash(envelope.archive) === envelope.payloadSha256, "PORTABLE_ARCHIVE_DIGEST_MISMATCH");
  const archive = cloneJson(envelope.archive);
  const verification = await verifyDh85BrowserArchive(archive, { expectedRootHash });
  return Object.freeze({
    status:"VERIFIED_READ_ONLY_IMPORT", formatVersion:envelope.formatVersion,
    byteLength, payloadSha256:envelope.payloadSha256, verification,
    archive:deepFreeze(archive)
  });
}
export async function classifyDh85Import(existingArchive, incomingArchive) {
  assert(existingArchive && incomingArchive, "BOTH_ARCHIVES_REQUIRED");
  const existing = await verifyDh85BrowserArchive(existingArchive);
  const incoming = await verifyDh85BrowserArchive(incomingArchive);
  if (existing.rootHash === incoming.rootHash) return Object.freeze({ status:"ALREADY_IMPORTED", action:"NO_OP" });
  const a = existingArchive.records, b = incomingArchive.records;
  const incomingIsPrefix = b.length <= a.length && b.every((record,index) => record.recordHash === a[index].recordHash);
  if (incomingIsPrefix) return Object.freeze({ status:"ALREADY_PRESENT_AS_PREFIX", action:"NO_OP" });
  const existingIsPrefix = a.length < b.length && a.every((record,index) => record.recordHash === b[index].recordHash);
  if (existingIsPrefix) return Object.freeze({ status:"SAFE_APPEND_CANDIDATE", action:"REQUIRES_EXPLICIT_RECONCILIATION" });
  return Object.freeze({ status:"CONFLICT_REQUIRES_REVIEW", action:"NO_MUTATION" });
}

async function readJsonFile(file) {
  const text = await file.text();
  return JSON.parse(text);
}
function setOutput(value) {
  const node = document.getElementById("result");
  node.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
}
function downloadJson(text, filename) {
  const blob = new Blob([text], { type:"application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function selected(id) {
  const file = document.getElementById(id).files?.[0];
  assert(file, "Please select the required JSON file: " + id);
  return file;
}
function initBrowserUi() {
  const createButton = document.getElementById("create");
  const verifyButton = document.getElementById("verify");
  const classifyButton = document.getElementById("classify");
  createButton.addEventListener("click", async () => {
    try {
      const reviewDoc = await readJsonFile(selected("reviews"));
      assert(reviewDoc.schema === REVIEW_SCHEMA && Array.isArray(reviewDoc.events), "REVIEWS_SCHEMA_INVALID");
      const adjudicationFile = document.getElementById("adjudications").files?.[0];
      const distanceFile = document.getElementById("distances").files?.[0];
      const adjudications = adjudicationFile ? await readJsonFile(adjudicationFile) : [];
      const distances = distanceFile ? await readJsonFile(distanceFile) : [];
      const archive = await createDh85BrowserArchive({
        reviewEvents:reviewDoc.events,
        adjudications:Array.isArray(adjudications) ? adjudications : adjudications.adjudications || adjudications.events,
        distances:Array.isArray(distances) ? distances : distances.distances,
        exportedAt:reviewDoc.exportedAt
      });
      const portable = await exportDh85PortableArchive(archive);
      downloadJson(portable, "aivault-audio-review-archive.dh83.json");
      setOutput({
        status:"ARCHIVE_CREATED_AND_DOWNLOADED", rootHash:archive.integrity.rootHash,
        recordCount:archive.integrity.recordCount, pairCount:archive.dh81Ledger.pairCount,
        exportedPairCount:archive.dh77Export.pairs.length,
        pendingDistanceCount:archive.dh77Export.pendingDistance.length
      });
    } catch (error) { setOutput({ status:"ERROR", message:error.message }); }
  });
  verifyButton.addEventListener("click", async () => {
    try {
      const file = selected("portable");
      const imported = await importDh85PortableArchive(await file.text());
      setOutput({ status:imported.status, fileName:file.name, ...imported.verification,
        payloadSha256:imported.payloadSha256, byteLength:imported.byteLength });
    } catch (error) { setOutput({ status:"ERROR", message:error.message }); }
  });
  classifyButton.addEventListener("click", async () => {
    try {
      const existing = await importDh85PortableArchive(await selected("existing").text());
      const incoming = await importDh85PortableArchive(await selected("incoming").text());
      setOutput(await classifyDh85Import(existing.archive,incoming.archive));
    } catch (error) { setOutput({ status:"ERROR", message:error.message }); }
  });
}
if (typeof document !== "undefined") initBrowserUi();
