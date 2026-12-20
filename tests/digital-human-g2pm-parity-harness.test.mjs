import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

function parityAssetFixture(){
 const t=(shape,data)=>({shape,data});
 const weights={
  'embedding.weight':t([5,1],[0,0,0,0,0]),
  'lstm.weight_ih_l0':t([4,1],[0,0,0,0]),'lstm.weight_hh_l0':t([4,1],[0,0,0,0]),
  'lstm.bias_ih_l0':t([4],[0,0,0,0]),'lstm.bias_hh_l0':t([4],[0,0,0,0]),
  'lstm.weight_ih_l0_reverse':t([4,1],[0,0,0,0]),'lstm.weight_hh_l0_reverse':t([4,1],[0,0,0,0]),
  'lstm.bias_ih_l0_reverse':t([4],[0,0,0,0]),'lstm.bias_hh_l0_reverse':t([4],[0,0,0,0]),
  'logit_layer.0.weight':t([1,2],[0,0]),'logit_layer.0.bias':t([1],[0]),
  'logit_layer.2.weight':t([2,1],[0,0]),'logit_layer.2.bias':t([2],[0,1])
 };
 return {
  schemaVersion:1,
  upstream:{repository:'https://github.com/kakaobrain/g2pm',revision:'170526efad0a3ef9b55a9ad4579f73218f9be06c',license:'Apache-2.0'},
  sourceFiles:{
   'char2idx.pkl':{gitBlobSha1:'6a13d290353ebcec0950ecd6c5c2d7579177f0d1',bytes:85262,sha256:'a'.repeat(64)},
   'class2idx.pkl':{gitBlobSha1:'336e8a419d8d86e9df33d8780834ecb0818d15de',bytes:14000,sha256:'b'.repeat(64)},
   'digest_cedict.pkl':{gitBlobSha1:'7a5e07fd35f556ab037335d3fd6c32555f66f1d8',bytes:379072,sha256:'c'.repeat(64)},
   'np_ckpt.pkl':{gitBlobSha1:'ea8198781ee8c6dc589720fcd7048729a41def43',bytes:1607180,sha256:'d'.repeat(64)}
  },
  assets:{
   charToIndex:{'<UNK>':0,'行':1,'市':2,'好':3,'끝':4},
   pronunciationToClass:{hang2:0,xing2:1},
   cedict:{'行':['hang2','xing2'],'好':['hao3']},
   specialTokens:{unk:'<UNK>',bos:'市',eos:'끝'}
  },
  weights
 };
}
async function runParityVerifier(referenceOutput){
 const root=dirname(dirname(fileURLToPath(import.meta.url)));
 const dir=await mkdtemp(join(tmpdir(),'aivault-g2pm-parity-'));
 try{
  const assetsPath=join(dir,'assets.json'),referencePath=join(dir,'reference.json');
  await writeFile(assetsPath,JSON.stringify(parityAssetFixture()));
  await writeFile(referencePath,JSON.stringify({
   schemaVersion:1,
   upstreamRevision:'170526efad0a3ef9b55a9ad4579f73218f9be06c',
   oracleSourceGitBlobSha1:'30f71c4bcb62d9ffef80fb598cce942faea682d9',
   results:[{text:'行',tone:true,charSplit:true,output:referenceOutput}]
  }));
  return spawnSync(process.execPath,[join(root,'tools/digital-human/verify_g2pm_parity.mjs'),assetsPath,referencePath],{encoding:'utf8'});
 } finally { await rm(dir,{recursive:true,force:true}); }
}
test('parity verifier returns MATCH_UNVERIFIED_WEIGHTS rather than PASS on matching synthetic output',async()=>{
 const result=await runParityVerifier(['xing2']);
 assert.equal(result.status,2,result.stderr);
 assert.match(result.stdout,/"status": "MATCH_UNVERIFIED_WEIGHTS"/);
 assert.match(result.stdout,/"weightsVerified": false/);
});
test('parity verifier returns FAIL and exit 1 on output mismatch',async()=>{
 const result=await runParityVerifier(['wrong']);
 assert.equal(result.status,1,result.stderr);
 assert.match(result.stdout,/"status": "FAIL"/);
 assert.match(result.stdout,/"mismatches": 1/);
});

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
