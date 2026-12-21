import test from "node:test";
import assert from "node:assert/strict";
import { decodeCtcPhones } from "./dh65-ctc-prefix-beam-decoder.mjs";
const H="a".repeat(64), M="b".repeat(64);
const run=(rows, extra={})=>decodeCtcPhones({
 frameProbabilities:rows, labels:["a","b"], blankIndex:2,
 sourceAudioSha256:H, modelSha256:M, ...extra
});
test("greedy collapse removes repeats unless separated by blank",()=>{
 const r=run([[.9,.05,.05],[.8,.1,.1],[.05,.05,.9],[.9,.05,.05]]);
 assert.deepEqual(r.greedyTokens,["a","a"]);
});
test("prefix beam decoder returns a candidate sequence",()=>{
 const r=run([[.85,.05,.1],[.8,.1,.1],[.05,.85,.1]]);
 assert.deepEqual(r.tokens,["a","b"]);
 assert.equal(r.status,"candidate_requires_human_review");
});
test("repeated phones separated by blank remain distinct",()=>{
 const r=run([[.9,.02,.08],[.05,.02,.93],[.9,.02,.08]]);
 assert.deepEqual(r.greedyTokens,["a","a"]);
});
test("rejects rows without blank dimension",()=>{
 assert.throws(()=>run([[.5,.5]]),/CTC_ROW_INVALID/);
});
test("rejects unnormalized posterior rows",()=>{
 assert.throws(()=>run([[.8,.8,0]]),/CTC_ROW_NOT_NORMALIZED/);
});
test("rejects missing model provenance",()=>{
 assert.throws(()=>decodeCtcPhones({frameProbabilities:[[.2,.3,.5]],labels:["a","b"],blankIndex:2,sourceAudioSha256:H}),/CTC_MODEL_HASH_REQUIRED/);
});
test("does not claim forced timestamps or verified model",()=>{
 const r=run([[.8,.1,.1]]);
 assert.equal(r.timestampsAreForcedAlignment,false);
 assert.equal(r.acousticModelVerified,false);
});
