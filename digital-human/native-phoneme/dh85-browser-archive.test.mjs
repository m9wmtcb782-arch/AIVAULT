import test from "node:test";
import assert from "node:assert/strict";
import { createDh82AuditArchive } from "./dh82-audit-archive.mjs";
import { importDh83PortableArchive } from "./dh83-portable-archive-transfer.mjs";
import {
  createDh85BrowserArchive,
  verifyDh85BrowserArchive,
  exportDh85PortableArchive,
  importDh85PortableArchive,
  classifyDh85Import
} from "./dh85-browser-archive.mjs";

const HA = "a".repeat(64), HB = "b".repeat(64);
const REVIEWED_AT = "2026-12-20T10:00:00.000Z";
const EXPORTED_AT = "2026-12-21T00:00:00.000Z";
function reviews(pair = "pair-1", label = "DUPLICATE", groups = ["source-1"]) {
  return [
    { reviewId:"r1-" + pair, pairId:pair, reviewerId:"reviewer-1", reviewedAt:REVIEWED_AT,
      label, audioAAssetId:"a-" + pair, audioBAssetId:"b-" + pair,
      audioASha256:HA, audioBSha256:HB, sourceGroupIds:groups,
      featureContractId:"logmel-v1", rationale:"Reviewed source recording by first reviewer." },
    { reviewId:"r2-" + pair, pairId:pair, reviewerId:"reviewer-2", reviewedAt:REVIEWED_AT,
      label, audioAAssetId:"a-" + pair, audioBAssetId:"b-" + pair,
      audioASha256:HA, audioBSha256:HB, sourceGroupIds:groups,
      featureContractId:"logmel-v1", rationale:"Reviewed source recording by second reviewer." }
  ];
}
function adjudication() {
  return {
    adjudicationId:"adj-1", pairId:"pair-1", adjudicatorId:"reviewer-3",
    adjudicatedAt:"2026-12-20T11:00:00.000Z", finalLabel:"NOT_DUPLICATE",
    audioAAssetId:"a-pair-1", audioBAssetId:"b-pair-1",
    audioASha256:HA, audioBSha256:HB, sourceGroupIds:["source-1","source-2"],
    featureContractId:"logmel-v1", rationale:"Independent adjudication after conflicting reviews."
  };
}
async function browserArchive(pair = "pair-1") {
  return createDh85BrowserArchive({ reviewEvents:reviews(pair), distances:[{pairId:pair,distance:0.2}], exportedAt:EXPORTED_AT });
}

test("browser archive matches the Node DH-82 archive structure and root hash", async () => {
  const input = { reviewEvents:reviews(), distances:[{pairId:"pair-1",distance:0.2}], exportedAt:EXPORTED_AT };
  const browser = await createDh85BrowserArchive(input);
  const node = createDh82AuditArchive(input);
  assert.equal(browser.integrity.rootHash,node.integrity.rootHash);
  assert.deepEqual(browser,node);
});

test("browser-generated DH-83 export is accepted by the Node DH-83 importer", async () => {
  const archive = await browserArchive();
  const portable = await exportDh85PortableArchive(archive);
  const imported = importDh83PortableArchive(portable,{expectedRootHash:archive.integrity.rootHash});
  assert.equal(imported.status,"VERIFIED_READ_ONLY_IMPORT");
  assert.equal(imported.verification.rootHash,archive.integrity.rootHash);
});

test("browser import verifies the portable archive and independently preserved root", async () => {
  const archive = await browserArchive();
  const portable = await exportDh85PortableArchive(archive);
  const imported = await importDh85PortableArchive(portable,{expectedRootHash:archive.integrity.rootHash});
  assert.equal(imported.status,"VERIFIED_READ_ONLY_IMPORT");
  assert.equal(imported.verification.valid,true);
  assert.equal(imported.verification.exportedPairCount,1);
  await assert.rejects(() => importDh85PortableArchive(portable,{expectedRootHash:"f".repeat(64)}),/ARCHIVE_TRUSTED_ROOT_MISMATCH/);
});

test("includes validated distance evidence in the hash chain", async () => {
  const input = { reviewEvents:reviews(), exportedAt:EXPORTED_AT };
  const a = await createDh85BrowserArchive({...input,distances:[{pairId:"pair-1",distance:0.2}]});
  const b = await createDh85BrowserArchive({...input,distances:[{pairId:"pair-1",distance:0.3}]});
  assert.equal(a.records[2].recordType,"DISTANCE");
  assert.notEqual(a.integrity.rootHash,b.integrity.rootHash);
});

test("keeps adjudication pending when a separately validated distance is absent", async () => {
  const conflicting = [
    ...reviews("pair-1","DUPLICATE",["source-1"]),
    ...reviews("pair-1","NOT_DUPLICATE",["source-1","source-2"]).map((event,index)=>({...event,reviewId:"r"+(index+3),reviewerId:"reviewer-"+(index+5)}))
  ];
  const archive = await createDh85BrowserArchive({reviewEvents:conflicting,adjudications:[adjudication()],exportedAt:EXPORTED_AT});
  assert.equal(archive.dh81Ledger.pairs[0].status,"ADJUDICATED");
  assert.equal(archive.dh77Export.pairs.length,0);
  assert.equal(archive.dh77Export.pendingDistance[0].resolution,"DH81_ADJUDICATION");
});

test("rejects modified record payload and portable envelope digest", async () => {
  const archive = await browserArchive();
  const tampered = structuredClone(archive);
  tampered.records[0].payload.rationale = "modified";
  await assert.rejects(() => verifyDh85BrowserArchive(tampered),/ARCHIVE_RECORD_HASH_MISMATCH/);
  const portable = await exportDh85PortableArchive(archive);
  const changed = portable.replace("Reviewed source recording","Changed source recording");
  await assert.rejects(() => importDh85PortableArchive(changed),/PORTABLE_ARCHIVE_DIGEST_MISMATCH/);
});

test("deep-freezes nested imported records", async () => {
  const portable = await exportDh85PortableArchive(await browserArchive());
  const imported = await importDh85PortableArchive(portable);
  assert.equal(Object.isFrozen(imported.archive),true);
  assert.equal(Object.isFrozen(imported.archive.reviewEvents),true);
  assert.equal(Object.isFrozen(imported.archive.reviewEvents[0]),true);
  assert.throws(() => { imported.archive.reviewEvents[0].rationale = "changed"; },TypeError);
});

test("canonical export is stable despite object key insertion order", async () => {
  const original = await browserArchive();
  const reverse = value => {
    if (Array.isArray(value)) return value.map(reverse);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reverse(item)]));
    return value;
  };
  assert.equal(await exportDh85PortableArchive(original),await exportDh85PortableArchive(reverse(structuredClone(original))));
});

test("classifies identical archives as no-op and divergent archives as conflicts", async () => {
  const a = await browserArchive("pair-a");
  const same = await browserArchive("pair-a");
  const b = await browserArchive("pair-b");
  assert.deepEqual(await classifyDh85Import(a,same),{status:"ALREADY_IMPORTED",action:"NO_OP"});
  assert.deepEqual(await classifyDh85Import(a,b),{status:"CONFLICT_REQUIRES_REVIEW",action:"NO_MUTATION"});
});

test("does not mutate caller-supplied review or distance inputs", async () => {
  const inputReviews = reviews(), inputDistances = [{pairId:"pair-1",distance:0.2}];
  const beforeReviews = JSON.stringify(inputReviews), beforeDistances = JSON.stringify(inputDistances);
  await createDh85BrowserArchive({reviewEvents:inputReviews,distances:inputDistances,exportedAt:EXPORTED_AT});
  assert.equal(JSON.stringify(inputReviews),beforeReviews);
  assert.equal(JSON.stringify(inputDistances),beforeDistances);
});
