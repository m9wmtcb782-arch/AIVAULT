import test from "node:test";
import assert from "node:assert/strict";
import {decodeCtcPrefixBeamSearch} from "./dh50-ctc-prefix-beam-search.mjs";
test("decodes repeated phone separated by blank as two tokens",()=>{
 const logits=[[-8,8,-8],[8,-8,-8],[-8,8,-8]];
 const [best]=decodeCtcPrefixBeamSearch(logits,{blankIndex:0,beamWidth:8,topK:3,labels:["blank","a","b"]});
 assert.deepEqual(best.tokens,[1,1]);assert.deepEqual(best.labels,["a","a"]);
});
test("collapses contiguous repeated frames without blank",()=>{
 const logits=[[-8,8,-8],[-8,8,-8],[-8,8,-8]];
 const [best]=decodeCtcPrefixBeamSearch(logits,{beamWidth:8,topK:3});
 assert.deepEqual(best.tokens,[1]);
});
test("returns ranked candidates with finite log probabilities",()=>{
 const logits=[[-1,2,1],[-1,1,2],[-1,2,1]];
 const out=decodeCtcPrefixBeamSearch(logits,{beamWidth:12,topK:5});
 assert.equal(out.length,5);
 assert.ok(out.every(x=>Number.isFinite(x.logProbability)&&x.probability>=0&&x.probability<=1));
 assert.ok(out.every((x,i)=>i===0||out[i-1].logProbability>=x.logProbability));
});
test("beam width one is deterministic",()=>{
 const logits=[[-2,3,0],[-2,0,3],[-2,3,0]];
 assert.deepEqual(decodeCtcPrefixBeamSearch(logits,{beamWidth:1,topK:1}),decodeCtcPrefixBeamSearch(logits,{beamWidth:1,topK:1}));
});
test("rejects malformed logits and invalid search options",()=>{
 assert.throws(()=>decodeCtcPrefixBeamSearch([]),/logits must be/);
 assert.throws(()=>decodeCtcPrefixBeamSearch([[0,1],[0,Infinity]]),/logits must be/);
 assert.throws(()=>decodeCtcPrefixBeamSearch([[0,1]],{beamWidth:0}),/beamWidth/);
 assert.throws(()=>decodeCtcPrefixBeamSearch([[0,1]],{topK:2,beamWidth:1}),/topK/);
 assert.throws(()=>decodeCtcPrefixBeamSearch([[0,1]],{blankIndex:2}),/blankIndex/);
});
