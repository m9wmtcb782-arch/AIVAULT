import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { importDh83PortableArchive } from "./dh83-portable-archive-transfer.mjs";

const CLI = fileURLToPath(new URL("./dh84-archive-cli.mjs", import.meta.url));
const HASH_A = "a".repeat(64), HASH_B = "b".repeat(64);
const REVIEWED_AT = "2026-12-20T10:00:00.000Z";
function reviewEvents(pair = "pair-1") {
  return [
    { reviewId:"r1-" + pair, pairId:pair, reviewerId:"reviewer-1", reviewedAt:REVIEWED_AT,
      label:"DUPLICATE", audioAAssetId:"a-" + pair, audioBAssetId:"b-" + pair,
      audioASha256:HASH_A, audioBSha256:HASH_B, sourceGroupIds:["source-1"],
      featureContractId:"logmel-v1", rationale:"Reviewed source recording by first reviewer." },
    { reviewId:"r2-" + pair, pairId:pair, reviewerId:"reviewer-2", reviewedAt:REVIEWED_AT,
      label:"DUPLICATE", audioAAssetId:"a-" + pair, audioBAssetId:"b-" + pair,
      audioASha256:HASH_A, audioBSha256:HASH_B, sourceGroupIds:["source-1"],
      featureContractId:"logmel-v1", rationale:"Reviewed source recording by second reviewer." }
  ];
}
async function fixture(t, pair = "pair-1") {
  const dir = await mkdtemp(join(tmpdir(), "dh84-"));
  t.after(() => rm(dir, { recursive:true, force:true }));
  const reviews = join(dir, "reviews.json");
  const out = join(dir, "archive.dh83.json");
  await writeFile(reviews, JSON.stringify({
    schema:"DH78_REVIEW_EVENTS_V1", exportedAt:"2026-12-21T00:00:00.000Z",
    events:reviewEvents(pair)
  }));
  const distances = join(dir, "distances.json");
  await writeFile(distances, JSON.stringify([{pairId:pair,distance:0.2}]));
  return { dir, reviews, out, distances };
}
function run(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding:"utf8" });
}
function output(result) {
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

test("creates and verifies a portable archive from a DH-78 envelope", async t => {
  const f = await fixture(t);
  const created = output(run(["create","--reviews",f.reviews,"--distances",f.distances,"--out",f.out],f.dir));
  assert.equal(created.status,"CREATED");
  assert.equal(created.recordCount,3);
  assert.equal(created.exportedPairCount,1);
  const imported = importDh83PortableArchive(await readFile(f.out,"utf8"));
  assert.equal(imported.status,"VERIFIED_READ_ONLY_IMPORT");
  assert.equal(imported.archive.dh77Export.pairs[0].distance,0.2);
});

test("refuses to overwrite an existing output by default", async t => {
  const f = await fixture(t);
  await writeFile(f.out,"keep-this-file");
  const result = run(["create","--reviews",f.reviews,"--out",f.out],f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/Output already exists/);
  assert.equal(await readFile(f.out,"utf8"),"keep-this-file");
});

test("allows replacement only with explicit --overwrite", async t => {
  const f = await fixture(t);
  await writeFile(f.out,"old-content");
  const result = output(run(["create","--reviews",f.reviews,"--out",f.out,"--overwrite"],f.dir));
  assert.equal(result.status,"CREATED");
  assert.equal(importDh83PortableArchive(await readFile(f.out,"utf8")).status,"VERIFIED_READ_ONLY_IMPORT");
});

test("blocks output path from replacing an input file", async t => {
  const f = await fixture(t);
  const result = run(["create","--reviews",f.reviews,"--out",f.reviews,"--overwrite"],f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/must not overwrite an input/);
  assert.equal(JSON.parse(await readFile(f.reviews,"utf8")).schema,"DH78_REVIEW_EVENTS_V1");
});

test("verifies a portable archive and checks an independently supplied root", async t => {
  const f = await fixture(t);
  output(run(["create","--reviews",f.reviews,"--distances",f.distances,"--out",f.out],f.dir));
  const portable = importDh83PortableArchive(await readFile(f.out,"utf8"));
  const good = output(run(["verify","--archive",f.out,"--expected-root",portable.verification.rootHash],f.dir));
  assert.equal(good.valid,true);
  assert.equal(good.rootHash,portable.verification.rootHash);
  const bad = run(["verify","--archive",f.out,"--expected-root","f".repeat(64)],f.dir);
  assert.notEqual(bad.status,0);
  assert.match(bad.stderr,/ARCHIVE_TRUSTED_ROOT_MISMATCH/);
});

test("classifies identical portable archives as a no-op", async t => {
  const f = await fixture(t);
  const second = join(f.dir,"archive-copy.json");
  output(run(["create","--reviews",f.reviews,"--out",f.out],f.dir));
  await copyFile(f.out,second);
  const result = output(run(["classify","--existing",f.out,"--incoming",second],f.dir));
  assert.equal(result.status,"ALREADY_IMPORTED");
  assert.equal(result.action,"NO_OP");
});

test("classifies divergent archives as conflicts without mutation", async t => {
  const f = await fixture(t,"pair-a");
  const otherReviews = join(f.dir,"other-reviews.json");
  const otherOut = join(f.dir,"other-archive.json");
  await writeFile(otherReviews,JSON.stringify({
    schema:"DH78_REVIEW_EVENTS_V1",exportedAt:"2026-12-21T00:00:00.000Z",events:reviewEvents("pair-b")
  }));
  output(run(["create","--reviews",f.reviews,"--out",f.out],f.dir));
  output(run(["create","--reviews",otherReviews,"--out",otherOut],f.dir));
  const beforeA = await readFile(f.out,"utf8"), beforeB = await readFile(otherOut,"utf8");
  const result = output(run(["classify","--existing",f.out,"--incoming",otherOut],f.dir));
  assert.equal(result.status,"CONFLICT_REQUIRES_REVIEW");
  assert.equal(result.action,"NO_MUTATION");
  assert.equal(await readFile(f.out,"utf8"),beforeA);
  assert.equal(await readFile(otherOut,"utf8"),beforeB);
});

test("rejects a non-DH-78 input envelope", async t => {
  const f = await fixture(t);
  await writeFile(f.reviews,JSON.stringify({schema:"OTHER",events:reviewEvents()}));
  const result = run(["create","--reviews",f.reviews,"--out",f.out],f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/DH78_REVIEW_EVENTS_V1/);
});
