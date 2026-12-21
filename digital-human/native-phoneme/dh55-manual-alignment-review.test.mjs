import test from "node:test";
import assert from "node:assert/strict";
import {applyDH55ManualAlignmentReview,DH55_SCHEMA} from "./dh55-manual-alignment-review.mjs";

const hash="c".repeat(64);
const alignment=()=>({schema:"aivault.dh47.forced-alignment.v1",sourceAudioSha256:hash,segments:[
 {phone:"ㄋ",startMs:100,endMs:220,text:"你"},
 {phone:"ㄧ",startMs:220,endMs:400,text:"你"},
 {phone:"ㄏ",startMs:400,endMs:520,text:"好"}
]});
const review=(corrections)=>({sourceAudioSha256:hash,reviewBatchId:"review-batch-001",corrections});

test("accepts explicit correction and preserves original timestamps",()=>{
 const input=alignment();
 const result=applyDH55ManualAlignmentReview(input,review([{segmentIndex:0,startMs:90,endMs:215,reason:"manual waveform review",decision:"ACCEPT"}]));
 assert.equal(result.schema,DH55_SCHEMA);
 assert.equal(result.originalSegments[0].startMs,100);
 assert.equal(result.reviewedSegments[0].startMs,90);
 assert.equal(result.correctionAudit[0].originalStartMs,100);
 assert.equal(result.correctionCount,1);
 assert.equal(result.trainingStatus,"NOT_TRAINED");
});
test("unchanged segments are retained",()=>{
 const result=applyDH55ManualAlignmentReview(alignment(),review([]));
 assert.equal(result.reviewedSegments.length,3);
 assert.equal(result.reviewedSegments[1].review.status,"UNCHANGED");
});
test("rejects source audio hash mismatch",()=>{
 const input=alignment(), data=review([]);
 data.sourceAudioSha256="d".repeat(64);
 assert.throws(()=>applyDH55ManualAlignmentReview(input,data),{code:"DH55_SOURCE_AUDIO_HASH_MISMATCH"});
});
test("rejects duplicate corrections for one phone",()=>{
 assert.throws(()=>applyDH55ManualAlignmentReview(alignment(),review([
  {segmentIndex:0,startMs:90,endMs:210,reason:"review one",decision:"ACCEPT"},
  {segmentIndex:0,startMs:95,endMs:215,reason:"review two",decision:"ACCEPT"}
 ])),{code:"DH55_DUPLICATE_SEGMENT_CORRECTION_0"});
});
test("rejects overlapping reviewed segments",()=>{
 assert.throws(()=>applyDH55ManualAlignmentReview(alignment(),review([
  {segmentIndex:0,startMs:90,endMs:260,reason:"adjust first",decision:"ACCEPT"}
 ])),{code:"DH55_REVIEWED_ORDER_OR_OVERLAP_INVALID_1"});
});
test("rejects unaccepted decisions",()=>{
 assert.throws(()=>applyDH55ManualAlignmentReview(alignment(),review([
  {segmentIndex:0,startMs:90,endMs:210,reason:"not accepted",decision:"SUGGEST"}
 ])),{code:"DH55_CORRECTION_NOT_ACCEPTED_0"});
});
test("rejects missing review reason",()=>{
 assert.throws(()=>applyDH55ManualAlignmentReview(alignment(),review([
  {segmentIndex:0,startMs:90,endMs:210,reason:" ",decision:"ACCEPT"}
 ])),{code:"DH55_CORRECTION_REASON_REQUIRED_0"});
});
test("rejects invalid segment index",()=>{
 assert.throws(()=>applyDH55ManualAlignmentReview(alignment(),review([
  {segmentIndex:9,startMs:90,endMs:210,reason:"manual correction",decision:"ACCEPT"}
 ])),{code:"DH55_SEGMENT_INDEX_INVALID_0"});
});

test("preserves the source acoustic model version as provenance",()=>{
 const input=alignment([{phone:"a",startMs:0,endMs:100}]);
 input.modelVersion="dh47-model-fixture";
 const result=applyDH55ManualAlignmentReview(input,{
  sourceAudioSha256:hash,reviewBatchId:"model-provenance",
  corrections:[]
 });
 assert.equal(result.sourceModelVersion,"dh47-model-fixture");
});
