import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
test('upstream README golden fixture preserves three documented modes',async()=>{
 const fixture=JSON.parse(await readFile('tests/fixtures/digital-human/g2pm-upstream-readme-golden.json','utf8'));
 assert.equal(fixture.upstreamRevision,'170526efad0a3ef9b55a9ad4579f73218f9be06c');
 assert.equal(fixture.results.length,3);
 assert.deepEqual(fixture.results.map(x=>[x.tone,x.charSplit]),[[true,false],[false,false],[true,true]]);
 assert.deepEqual(fixture.results[0].output.slice(5,9),['le5','20','nian2','yi3']);
 assert.deepEqual(fixture.results[2].output.slice(5,9),['le5','2','0','nian2']);
});
test('oracle runner pins and hashes the exact upstream source before import',async()=>{
 const py=await readFile('tools/digital-human/run_g2pm_reference.py','utf8');
 assert.match(py,/SOURCE_GIT_BLOB_SHA1 = "30f71c4bcb62d9ffef80fb598cce942faea682d9"/);
 assert.match(py,/git_blob_sha1\(source_path\.read_bytes\(\)\)/);
 assert.match(py,/oracleSourceGitBlobSha1/);
});
test('verifier requires pinned oracle source and rejects unverified weight PASS',async()=>{
 const js=await readFile('tools/digital-human/verify_g2pm_parity.mjs','utf8');
 assert.match(js,/EXPECTED_ORACLE_SOURCE_SHA1='30f71c4bcb62d9ffef80fb598cce942faea682d9'/);
 assert.match(js,/reference\.results\.length===0/);
 assert.match(js,/row\.tone!==undefined&&typeof row\.tone!=='boolean'/);
 assert.match(js,/MATCH_UNVERIFIED_WEIGHTS/);
 assert.match(js,/else if\(!weightsVerified\)process\.exitCode=2/);
});
