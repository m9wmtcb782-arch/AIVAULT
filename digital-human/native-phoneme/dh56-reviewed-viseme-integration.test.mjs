import test from "node:test";
import assert from "node:assert/strict";
import {applyDH55ManualAlignmentReview} from "./dh55-manual-alignment-review.mjs";
import {buildDH56ReviewedVisemeTimeline,DH56_SCHEMA} from "./dh56-reviewed-viseme-integration.mjs";

const hash="e".repeat(64);
function source(){return {schema:"aivault.dh47.forced-alignment.v1",sourceAudioSha256:hash,modelVersion:"test-model",segments:[
 {phone:"b",char:"八",pinyin:"ba",tone:1,startMs:100,endMs:220,frameCount:12,meanScore:0.8},
 {phone:"a",char:"八",pinyin:"ba",tone:1,startMs:220,endMs:400,frameCount:18,meanScore:0.9},
 {phone:"sil",startMs:400,endMs:500,frameCount:10,meanScore:0.7}
]};}
function reviewed(){return applyDH55ManualAlignmentReview(source(),{
 sourceAudioSha256:hash,reviewBatchId:"dh56-test-batch",
 corrections:[{segmentIndex:0,startMs:90,endMs:210,reason:"reviewed against waveform",decision:"ACCEPT"}]
});}
function dh48Stub(alignment){
 return {schema:"aivault.dh48.native-viseme-timeline.v1",sourceAudioSha256:alignment.sourceAudioSha256,
   mappingStatus:"RULE_BASED_REQUIRES_PHONETIC_REVIEW",
   phones:alignment.segments.map(s=>({phone:s.phone,startSeconds:s.startMs/1000,endSeconds:s.endMs/1000}))};
}

test("passes reviewed phone boundaries to injected DH-48 builder",()=>{
 const artifact=reviewed(), result=buildDH56ReviewedVisemeTimeline(artifact,dh48Stub);
 assert.equal(result.schema,DH56_SCHEMA);
 assert.equal(result.reviewBatchId,"dh56-test-batch");
 assert.equal(result.correctionCount,1);
 assert.equal(result.visemeTimeline.phones[0].startSeconds,0.09);
 assert.equal(result.visemeTimeline.phones[0].endSeconds,0.21);
 assert.equal(result.originalSegments[0].startMs,100);
 assert.equal(result.provenance.trainingStatus,"NOT_TRAINED");
});
test("keeps audio provenance and DH-48 schema",()=>{
 const result=buildDH56ReviewedVisemeTimeline(reviewed(),dh48Stub);
 assert.equal(result.sourceAudioSha256,hash);
 assert.equal(result.visemeTimeline.sourceAudioSha256,hash);
 assert.equal(result.visemeTimeline.schema,"aivault.dh48.native-viseme-timeline.v1");
});
test("rejects non-DH55 input",()=>{
 assert.throws(()=>buildDH56ReviewedVisemeTimeline(source(),dh48Stub),{code:"DH56_DH55_REVIEW_REQUIRED"});
});
test("requires an explicit DH-48 builder dependency",()=>{
 assert.throws(()=>buildDH56ReviewedVisemeTimeline(reviewed()),{code:"DH56_VISEME_BUILDER_REQUIRED"});
});
test("rejects altered audit timestamps",()=>{
 const artifact=reviewed(); artifact.correctionAudit[0].reviewedStartMs=91;
 assert.throws(()=>buildDH56ReviewedVisemeTimeline(artifact,dh48Stub),{code:"DH56_AUDIT_VALUE_MISMATCH_0"});
});
test("rejects changed phone identity",()=>{
 const artifact=reviewed(); artifact.reviewedSegments[0].phone="p";
 assert.throws(()=>buildDH56ReviewedVisemeTimeline(artifact,dh48Stub),{code:"DH56_PHONE_IDENTITY_MISMATCH_0"});
});
test("rejects mismatched correction count",()=>{
 const artifact=reviewed(); artifact.correctionCount=0;
 assert.throws(()=>buildDH56ReviewedVisemeTimeline(artifact,dh48Stub),{code:"DH56_AUDIT_COUNT_MISMATCH"});
});
test("rejects duplicate audit rows",()=>{
 const artifact=reviewed(); artifact.correctionAudit.push({...artifact.correctionAudit[0]}); artifact.correctionCount=2;
 assert.throws(()=>buildDH56ReviewedVisemeTimeline(artifact,dh48Stub),{code:"DH56_AUDIT_DUPLICATE_INDEX_1"});
});
test("rejects a builder that returns another source hash",()=>{
 const bad=()=>({schema:"aivault.dh48.native-viseme-timeline.v1",sourceAudioSha256:"f".repeat(64)});
 assert.throws(()=>buildDH56ReviewedVisemeTimeline(reviewed(),bad),{code:"DH56_DH48_TIMELINE_INVALID"});
});

test("rejects changed timestamps on a segment without an accepted audit row",()=>{
 const artifact=reviewed();
 artifact.reviewedSegments[1].startMs=225;
 assert.throws(()=>buildDH56ReviewedVisemeTimeline(artifact,dh48Stub),{code:"DH56_UNAUDITED_BOUNDARY_CHANGE_1"});
});
test("rejects accepted corrections that have no matching audit row",()=>{
 const artifact=reviewed();
 artifact.reviewedSegments[1].review={status:"HUMAN_CORRECTION_ACCEPTED",reviewBatchId:artifact.reviewBatchId,reason:"unlogged edit"};
 assert.throws(()=>buildDH56ReviewedVisemeTimeline(artifact,dh48Stub),{code:"DH56_ACCEPTED_CORRECTION_WITHOUT_AUDIT_1"});
});
test("passes source model version into the real builder boundary",()=>{
 const artifact=reviewed(); let seen;
 buildDH56ReviewedVisemeTimeline(artifact,(alignment)=>{seen=alignment;return dh48Stub(alignment);});
 assert.equal(seen.modelVersion,"test-model");
});
