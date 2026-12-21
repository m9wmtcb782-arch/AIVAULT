import test from "node:test";
import assert from "node:assert/strict";
import { createDh82AuditArchive, verifyDh82AuditArchive } from "./dh82-audit-archive.mjs";

const H1 = "a".repeat(64), H2 = "b".repeat(64);
const at = "2026-12-20T10:00:00.000Z";
function review({ id, reviewer, label = "DUPLICATE", groups = ["source-1"], pair = "pair-1" }) {
  return {
    reviewId: id, pairId: pair, reviewerId: reviewer, reviewedAt: at, label,
    audioAAssetId: "audio-a-" + pair, audioBAssetId: "audio-b-" + pair,
    audioASha256: H1, audioBSha256: H2, sourceGroupIds: groups,
    featureContractId: "logmel-v1", rationale: "Reviewed waveform and recording evidence."
  };
}
function adjudication() {
  return {
    adjudicationId: "adj-1", pairId: "pair-1", adjudicatorId: "reviewer-3",
    adjudicatedAt: "2026-12-20T11:00:00.000Z", finalLabel: "NOT_DUPLICATE",
    audioAAssetId: "audio-a-pair-1", audioBAssetId: "audio-b-pair-1",
    audioASha256: H1, audioBSha256: H2, sourceGroupIds: ["source-1", "source-2"],
    featureContractId: "logmel-v1", rationale: "Independent adjudication after conflicting reviews."
  };
}
const exportAt = "2026-12-21T00:00:00.000Z";

test("archives consensus reviews and exports only when distance is supplied", () => {
  const archive = createDh82AuditArchive({
    reviewEvents: [review({ id: "r1", reviewer: "reviewer-1" }), review({ id: "r2", reviewer: "reviewer-2" })],
    distances: [{ pairId: "pair-1", distance: 0.12 }], exportedAt: exportAt
  });
  assert.equal(archive.records.length, 3);
  assert.equal(archive.dh77Export.pairs.length, 1);
  assert.equal(archive.dh77Export.pairs[0].resolution, "DH78_CONSENSUS");
  assert.equal(verifyDh82AuditArchive(archive, { expectedRootHash: archive.integrity.rootHash }).valid, true);
});

test("preserves conflict then appends independent adjudication", () => {
  const archive = createDh82AuditArchive({
    reviewEvents: [
      review({ id: "r1", reviewer: "reviewer-1", label: "DUPLICATE" }),
      review({ id: "r2", reviewer: "reviewer-2", label: "NOT_DUPLICATE", groups: ["source-1", "source-2"] })
    ],
    adjudications: [adjudication()], distances: [{ pairId: "pair-1", distance: 0.42 }], exportedAt: exportAt
  });
  assert.equal(archive.dh81Ledger.pairs[0].status, "ADJUDICATED");
  assert.equal(archive.dh77Export.pairs[0].resolution, "DH81_ADJUDICATION");
  assert.equal(archive.records[2].recordType, "ADJUDICATION");
});

test("keeps unresolved pairs and pairs without distance out of labelled export", () => {
  const archive = createDh82AuditArchive({
    reviewEvents: [
      review({ id: "r1", reviewer: "reviewer-1", label: "UNCERTAIN" }),
      review({ id: "r2", reviewer: "reviewer-2", label: "UNCERTAIN" })
    ], exportedAt: exportAt
  });
  assert.equal(archive.dh77Export.pairs.length, 0);
  assert.equal(archive.dh77Export.unresolvedPairs.length, 1);
});

test("includes DH-76 distance evidence in the integrity chain", () => {
  const reviews = [review({ id: "r1", reviewer: "reviewer-1" }), review({ id: "r2", reviewer: "reviewer-2" })];
  const a = createDh82AuditArchive({
    reviewEvents: reviews, distances: [{ pairId: "pair-1", distance: 0.12 }], exportedAt: exportAt
  });
  const b = createDh82AuditArchive({
    reviewEvents: reviews, distances: [{ pairId: "pair-1", distance: 0.13 }], exportedAt: exportAt
  });
  assert.equal(a.records[2].recordType, "DISTANCE");
  assert.notEqual(a.integrity.rootHash, b.integrity.rootHash);
});

test("detects payload tampering", () => {
  const archive = createDh82AuditArchive({
    reviewEvents: [review({ id: "r1", reviewer: "reviewer-1" }), review({ id: "r2", reviewer: "reviewer-2" })],
    exportedAt: exportAt
  });
  const tampered = structuredClone(archive);
  tampered.records[0].payload.rationale = "changed";
  assert.throws(() => verifyDh82AuditArchive(tampered), /ARCHIVE_RECORD_HASH_MISMATCH/);
});

test("detects a broken chain link", () => {
  const archive = createDh82AuditArchive({
    reviewEvents: [review({ id: "r1", reviewer: "reviewer-1" }), review({ id: "r2", reviewer: "reviewer-2" })],
    exportedAt: exportAt
  });
  const tampered = structuredClone(archive);
  tampered.records[1].previousHash = "f".repeat(64);
  assert.throws(() => verifyDh82AuditArchive(tampered), /ARCHIVE_CHAIN_LINK_INVALID/);
});

test("rejects a mismatched independently preserved root hash", () => {
  const archive = createDh82AuditArchive({
    reviewEvents: [review({ id: "r1", reviewer: "reviewer-1" }), review({ id: "r2", reviewer: "reviewer-2" })],
    exportedAt: exportAt
  });
  assert.throws(() => verifyDh82AuditArchive(archive, { expectedRootHash: "f".repeat(64) }),
    /ARCHIVE_TRUSTED_ROOT_MISMATCH/);
});

test("does not mutate caller input", () => {
  const events = [review({ id: "r1", reviewer: "reviewer-1" }), review({ id: "r2", reviewer: "reviewer-2" })];
  const before = JSON.stringify(events);
  createDh82AuditArchive({ reviewEvents: events, exportedAt: exportAt });
  assert.equal(JSON.stringify(events), before);
});

test("rejects duplicate distances", () => {
  assert.throws(() => createDh82AuditArchive({
    reviewEvents: [review({ id: "r1", reviewer: "reviewer-1" }), review({ id: "r2", reviewer: "reviewer-2" })],
    distances: [{ pairId: "pair-1", distance: 0.1 }, { pairId: "pair-1", distance: 0.2 }],
    exportedAt: exportAt
  }), /PAIR_DISTANCE_DUPLICATE/);
});

test("preserves adjudication while waiting for a validated distance", () => {
  const archive = createDh82AuditArchive({
    reviewEvents: [
      review({ id: "r1", reviewer: "reviewer-1", label: "DUPLICATE" }),
      review({ id: "r2", reviewer: "reviewer-2", label: "NOT_DUPLICATE", groups: ["source-1", "source-2"] })
    ], adjudications: [adjudication()], exportedAt: exportAt
  });
  assert.equal(archive.dh81Ledger.pairs[0].status, "ADJUDICATED");
  assert.equal(archive.dh77Export.pairs.length, 0);
  assert.equal(archive.dh77Export.pendingDistance[0].resolution, "DH81_ADJUDICATION");
  assert.equal(verifyDh82AuditArchive(archive).valid, true);
});
