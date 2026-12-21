import test from "node:test";
import assert from "node:assert/strict";
import { adjudicateDh78ReviewLedger } from "./dh81-append-only-adjudication.mjs";

const ha="a".repeat(64), hb="b".repeat(64);
function review(overrides={}) {
 return {reviewId:"r1",pairId:"p1",reviewerId:"reviewer-a",reviewedAt:"2026-12-21T06:00:00Z",
  label:"DUPLICATE",audioAAssetId:"a.wav",audioBAssetId:"b.wav",audioASha256:ha,audioBSha256:hb,
  sourceGroupIds:["source-1"],featureContractId:"dh76-logmel-v1",rationale:"Same performance.",
  ...overrides};
}
function disputedReviews() {
 return [review(),review({reviewId:"r2",reviewerId:"reviewer-b",label:"NOT_DUPLICATE",
  sourceGroupIds:["source-1","source-2"]})];
}
function adjudication(overrides={}) {
 return {adjudicationId:"adj-1",pairId:"p1",adjudicatorId:"reviewer-c",
  adjudicatedAt:"2026-12-21T07:00:00Z",finalLabel:"DUPLICATE",
  audioAAssetId:"a.wav",audioBAssetId:"b.wav",audioASha256:ha,audioBSha256:hb,sourceGroupIds:["source-1"],
  featureContractId:"dh76-logmel-v1",rationale:"Waveform and phrase timing match the same source performance.",
  ...overrides};
}
test("appends independent third-person adjudication without changing original reviews",()=>{
 const originals=disputedReviews();
 const snapshot=JSON.stringify(originals);
 const result=adjudicateDh78ReviewLedger(originals,[adjudication()]);
 assert.equal(result.pairs[0].status,"ADJUDICATED");
 assert.equal(result.pairs[0].finalLabel,"DUPLICATE");
 assert.equal(result.pairs[0].originalReviews.length,2);
 assert.equal(JSON.stringify(originals),snapshot);
});
test("keeps unresolved pairs pending when no adjudication exists",()=>{
 const result=adjudicateDh78ReviewLedger(disputedReviews());
 assert.equal(result.pairs[0].status,"AWAITING_ADJUDICATION");
 assert.equal(result.pairs[0].finalLabel,null);
});
test("does not allow adjudicator to be one of the original reviewers",()=>{
 assert.throws(()=>adjudicateDh78ReviewLedger(disputedReviews(),[adjudication({adjudicatorId:"reviewer-a"})]),/ADJUDICATOR_MUST_BE_INDEPENDENT/);
});
test("requires at least two prior reviewers",()=>{
 assert.throws(()=>adjudicateDh78ReviewLedger([review({label:"UNCERTAIN"})],[adjudication()]),/TWO_PRIOR_REVIEWERS_REQUIRED/);
});
test("does not allow adjudication of an already-consensual pair",()=>{
 const same=[review(),review({reviewId:"r2",reviewerId:"reviewer-b"})];
 assert.throws(()=>adjudicateDh78ReviewLedger(same,[adjudication()]),/ADJUDICATION_NOT_ALLOWED_FOR_CONSENSUS_PAIR/);
});
test("rejects mismatched audio evidence and early adjudication timestamp",()=>{
 assert.throws(()=>adjudicateDh78ReviewLedger(disputedReviews(),[adjudication({audioASha256:"c".repeat(64)})]),/ADJUDICATION_EVIDENCE_MISMATCH/);
 assert.throws(()=>adjudicateDh78ReviewLedger(disputedReviews(),[adjudication({adjudicatedAt:"2026-12-21T05:00:00Z"})]),/ADJUDICATION_PRECEDES_REVIEWS/);
});
test("rejects duplicate or multiple adjudication events",()=>{
 assert.throws(()=>adjudicateDh78ReviewLedger(disputedReviews(),[adjudication(),adjudication({pairId:"p1"})]),/ADJUDICATION_ID_DUPLICATE/);
 assert.throws(()=>adjudicateDh78ReviewLedger(disputedReviews(),[adjudication(),adjudication({adjudicationId:"adj-2"})]),/MULTIPLE_ADJUDICATIONS_NOT_SUPPORTED/);
});
test("validates final label and source-group semantics",()=>{
 assert.throws(()=>adjudicateDh78ReviewLedger(disputedReviews(),[adjudication({finalLabel:"UNCERTAIN"})]),/ADJUDICATION_LABEL_INVALID/);
 assert.throws(()=>adjudicateDh78ReviewLedger(disputedReviews(),[adjudication({finalLabel:"NOT_DUPLICATE",sourceGroupIds:["source-1"]})]),/NON_DUPLICATE_REQUIRES_TWO_SOURCE_GROUPS/);
});
test("rejects unknown pair and preserves clean consensus separately",()=>{
 assert.throws(()=>adjudicateDh78ReviewLedger(disputedReviews(),[adjudication({pairId:"missing"})]),/ADJUDICATION_PAIR_NOT_FOUND/);
 const consensus=[review(),review({reviewId:"r2",reviewerId:"reviewer-b"})];
 const result=adjudicateDh78ReviewLedger(consensus);
 assert.equal(result.pairs[0].status,"CONSENSUS_REACHED");
});
