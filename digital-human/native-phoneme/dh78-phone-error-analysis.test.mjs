import test from "node:test";
import assert from "node:assert/strict";
import {alignPhoneSequences,analyzePhoneErrors} from "./dh78-phone-error-analysis.mjs";

test("aligns matches, substitutions, deletions and insertions deterministically",()=>{
 const result=analyzePhoneErrors([0,1,2,3],[0,2,3,1],["a","b","c","d"]);
 assert.equal(result.editDistance,2);
 assert.equal(result.substitutions,1);
 assert.equal(result.deletions,0);
 assert.equal(result.insertions,1);
 assert.equal(result.confusionMatrix.b.c,1);
 assert.equal(result.perPhone.b.substitutions,1);
 assert.equal(result.perPhone.d.correct,1);
});
test("counts a deletion against the reference phone",()=>{
 const result=analyzePhoneErrors([0,1,2],[0,2],["a","b","c"]);
 assert.equal(result.deletions,1);
 assert.equal(result.perPhone.b.deletions,1);
 assert.equal(result.phoneErrorRate,1/3);
});
test("returns zero error for an identical sequence",()=>{
 const result=analyzePhoneErrors([0,1,1,2],[0,1,1,2],["a","b","c"]);
 assert.equal(result.editDistance,0);
 assert.equal(result.correct,4);
 assert.equal(result.substitutions+result.deletions+result.insertions,0);
});
test("validates phone IDs and inventory",()=>{
 assert.throws(()=>analyzePhoneErrors([3],[0],["a"]),/DH78_PHONE_ID_OUT_OF_RANGE/);
 assert.throws(()=>analyzePhoneErrors([0],[0],[]),/DH78_PHONE_INVENTORY_INVALID/);
});
test("alignPhoneSequences supports empty-side insertion and deletion",()=>{
 assert.equal(alignPhoneSequences([], [1,2]).editDistance,2);
 assert.equal(alignPhoneSequences([1,2], []).editDistance,2);
});
