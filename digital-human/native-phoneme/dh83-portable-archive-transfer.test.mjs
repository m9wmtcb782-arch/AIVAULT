import test from "node:test";
import assert from "node:assert/strict";
import { createDh82AuditArchive } from "./dh82-audit-archive.mjs";
import {
  exportDh83PortableArchive,
  importDh83PortableArchive,
  classifyDh83Import
} from "./dh83-portable-archive-transfer.mjs";

const H1 = "a".repeat(64), H2 = "b".repeat(64);
const at = "2026-12-20T10:00:00.000Z";
function pairReviews(pair = "pair-1") {
  return [
    { reviewId:"r1-" + pair, pairId:pair, reviewerId:"reviewer-1", reviewedAt:at,
      label:"DUPLICATE", audioAAssetId:"a-" + pair, audioBAssetId:"b-" + pair,
      audioASha256:H1, audioBSha256:H2, sourceGroupIds:["source-1"],
      featureContractId:"logmel-v1", rationale:"Audio comparison reviewed by first reviewer." },
    { reviewId:"r2-" + pair, pairId:pair, reviewerId:"reviewer-2", reviewedAt:at,
      label:"DUPLICATE", audioAAssetId:"a-" + pair, audioBAssetId:"b-" + pair,
      audioASha256:H1, audioBSha256:H2, sourceGroupIds:["source-1"],
      featureContractId:"logmel-v1", rationale:"Audio comparison reviewed by second reviewer." }
  ];
}
function archive(pair = "pair-1") {
  return createDh82AuditArchive({
    reviewEvents: pairReviews(pair),
    distances: [{ pairId:pair, distance:0.2 }],
    exportedAt:"2026-12-21T00:00:00.000Z"
  });
}

test("exports deterministic JSON and imports a verified archive", () => {
  const original = archive();
  const first = exportDh83PortableArchive(original);
  const second = exportDh83PortableArchive(original);
  assert.equal(first, second);
  const imported = importDh83PortableArchive(first, { expectedRootHash:original.integrity.rootHash });
  assert.equal(imported.status, "VERIFIED_READ_ONLY_IMPORT");
  assert.equal(imported.verification.rootHash, original.integrity.rootHash);
});

test("exports identical canonical JSON despite object key insertion order", () => {
  const original = archive();
  const reverseKeys = value => {
    if (Array.isArray(value)) return value.map(reverseKeys);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverseKeys(item)]));
    }
    return value;
  };
  assert.equal(
    exportDh83PortableArchive(original),
    exportDh83PortableArchive(reverseKeys(structuredClone(original)))
  );
});

test("detects payload modification during transport", () => {
  const json = exportDh83PortableArchive(archive());
  const changed = json.replace("Audio comparison", "Edited comparison");
  assert.throws(() => importDh83PortableArchive(changed), /PORTABLE_ARCHIVE_DIGEST_MISMATCH/);
});

test("rejects unsupported envelope versions", () => {
  const envelope = JSON.parse(exportDh83PortableArchive(archive()));
  envelope.formatVersion = 99;
  assert.throws(() => importDh83PortableArchive(JSON.stringify(envelope)),
    /PORTABLE_ARCHIVE_VERSION_UNSUPPORTED/);
});

test("rejects oversized input before parsing", () => {
  const json = exportDh83PortableArchive(archive());
  assert.throws(() => importDh83PortableArchive(json, { maxBytes:10 }),
    /PORTABLE_ARCHIVE_TOO_LARGE/);
});

test("rejects malformed JSON", () => {
  assert.throws(() => importDh83PortableArchive("{broken"),
    /PORTABLE_ARCHIVE_JSON_INVALID/);
});

test("same archive import is idempotent", () => {
  const item = archive();
  assert.deepEqual(classifyDh83Import(item, item), { status:"ALREADY_IMPORTED", action:"NO_OP" });
});

test("classifies a truncated archive is rejected before import classification", () => {
  const full = archive();
  const prefix = structuredClone(full);
  prefix.records = prefix.records.slice(0, 1);
  // A truncated chain is not a valid DH-82 archive and must never be treated as imported.
  assert.throws(() => classifyDh83Import(full, prefix));
});

test("requires explicit reconciliation for divergent archives", () => {
  const a = archive("pair-a"), b = archive("pair-b");
  assert.equal(classifyDh83Import(a, b).status, "CONFLICT_REQUIRES_REVIEW");
  assert.equal(classifyDh83Import(a, b).action, "NO_MUTATION");
});

test("deep-freezes every nested imported archive record", () => {
  const imported = importDh83PortableArchive(exportDh83PortableArchive(archive()));
  assert.equal(Object.isFrozen(imported.archive), true);
  assert.equal(Object.isFrozen(imported.archive.reviewEvents), true);
  assert.equal(Object.isFrozen(imported.archive.reviewEvents[0]), true);
  assert.throws(() => { imported.archive.reviewEvents[0].rationale = "changed"; }, TypeError);
});

test("preserves source archive and does not write persistent storage", () => {
  const original = archive();
  const before = JSON.stringify(original);
  const exported = exportDh83PortableArchive(original);
  importDh83PortableArchive(exported);
  assert.equal(JSON.stringify(original), before);
});
