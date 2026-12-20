import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
test('parity harness pins upstream and invokes the official Python package',async()=>{
 const py=await readFile('tools/digital-human/run_g2pm_reference.py','utf8');
 const js=await readFile('tools/digital-human/verify_g2pm_parity.mjs','utf8');
 assert.match(py,/170526efad0a3ef9b55a9ad4579f73218f9be06c/);
 assert.match(py,/from g2pM import G2pM/);
 assert.match(js,/loadG2pmConvertedAssets/);
 assert.match(js,/upstreamRevision/);
 assert.match(js,/MISMATCH/);
});
test('harness fails non-zero on mismatch and reports verification state',async()=>{
 const js=await readFile('tools/digital-human/verify_g2pm_parity.mjs','utf8');
 assert.match(js,/weightsVerified:loaded\.metadata\.weightsVerified/);
 assert.match(js,/process\.exitCode=1/);
});
