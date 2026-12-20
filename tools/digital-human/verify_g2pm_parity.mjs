#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { loadG2pmConvertedAssets } from '../../digital-human/g2pm-asset-loader.mjs';
const [assetsPath,referencePath]=process.argv.slice(2);
if(!assetsPath||!referencePath){process.stderr.write('Usage: node tools/digital-human/verify_g2pm_parity.mjs <converted-assets.json> <official-reference.json>\\n');process.exit(2);}
const [assetsText,referenceText]=await Promise.all([readFile(assetsPath,'utf8'),readFile(referencePath,'utf8')]);
const loaded=loadG2pmConvertedAssets(JSON.parse(assetsText));
const reference=JSON.parse(referenceText);
const EXPECTED_ORACLE_SOURCE_SHA1='30f71c4bcb62d9ffef80fb598cce942faea682d9';
if(reference.schemaVersion!==1||reference.upstreamRevision!==loaded.metadata.upstreamRevision||reference.oracleSourceGitBlobSha1!==EXPECTED_ORACLE_SOURCE_SHA1||!Array.isArray(reference.results)||reference.results.length===0)throw new Error('Official reference schema, pinned oracle source, upstream revision, or non-empty results check failed');
let mismatches=0;
for(const row of reference.results){
 if(typeof row.text!=='string'||!Array.isArray(row.output)||row.output.some(x=>typeof x!=='string')||(row.tone!==undefined&&typeof row.tone!=='boolean')||(row.charSplit!==undefined&&typeof row.charSplit!=='boolean'))throw new Error('Malformed reference row');
 const actual=loaded.runtime.convert(row.text,{tone:row.tone??reference.tone??true,charSplit:row.charSplit??reference.charSplit??true});
 const expected=row.output;const limit=Math.max(actual.length,expected.length);let first=-1;
 for(let i=0;i<limit;i++)if(actual[i]!==expected[i]){first=i;break;}
 if(first!==-1){mismatches++;process.stdout.write(JSON.stringify({status:'MISMATCH',text:row.text,firstMismatchIndex:first,expected:expected[first]??null,actual:actual[first]??null,expectedLength:expected.length,actualLength:actual.length})+'\\n');}
}
const weightsVerified=loaded.metadata.weightsVerified===true;
const status=mismatches>0?'FAIL':weightsVerified?'PASS':'MATCH_UNVERIFIED_WEIGHTS';
const result={status,cases:reference.results.length,mismatches,upstreamRevision:reference.upstreamRevision,oracleSourceGitBlobSha1:reference.oracleSourceGitBlobSha1,weightsVerified};
process.stdout.write(JSON.stringify(result,null,2)+'\\n');
if(mismatches>0)process.exitCode=1;
else if(!weightsVerified)process.exitCode=2;
