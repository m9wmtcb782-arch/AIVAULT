import test from "node:test";
import assert from "node:assert/strict";
import {evaluateDH50Alignment} from "./dh50-alignment-evaluation.mjs";
const hash="d".repeat(64);
function fixtures(){
 const prediction={schema:"aivault.dh47.forced-alignment.v1",sourceAudioSha256:hash,segments:[
  {targetIndex:0,phone:"m",startMs:2,endMs:98},{targetIndex:1,phone:"a",startMs:98,endMs:302},{targetIndex:2,phone:"sil",startMs:302,endMs:400}]};
 const gold={schema:"aivault.dh50.gold-alignment.v1",sampleId:"heldout-01",sourceAudioSha256:hash,durationMs:400,
  rights:{consentConfirmed:true,reviewerApproved:true,usageScope:"evaluation-only"},
  segments:[{targetIndex:0,phone:"m",startMs:0,endMs:100},{targetIndex:1,phone:"a",startMs:100,endMs:300,viseme:"aa",sustainedVowel:true},{targetIndex:2,phone:"sil",startMs:300,endMs:400}]};
 return {prediction,gold};
}
test("computes target sequence agreement and interval timing without claiming recognition accuracy",()=>{
 const {prediction,gold}=fixtures(),r=evaluateDH50Alignment(prediction,gold);
 assert.equal(r.targetPhoneSequenceAgreement,1);assert.equal(r.pairedSegments,3);
 assert.equal(r.boundaryErrorMs.startMean,2);assert.ok(Math.abs(r.boundaryErrorMs.endMean-4/3)<1e-9);
 assert.ok(r.meanIntersectionOverUnion>.95);assert.equal(r.sustainedVowelEvaluation.count,1);
 assert.ok(r.limitations.includes("DH47_IS_FORCED_ALIGNMENT_NOT_PHONEME_RECOGNITION"));
});
test("records target sequence mismatch separately from timing metrics",()=>{
 const {prediction,gold}=fixtures();prediction.segments[1].phone="e";
 const r=evaluateDH50Alignment(prediction,gold);assert.equal(r.targetPhoneSequenceAgreement,2/3);
 assert.equal(r.targetPhoneSequenceMismatches[0].targetIndex,1);assert.ok(r.meanIntersectionOverUnion>.9);
});
test("uses targetIndex to report missing and extra segments, including interior omissions",()=>{
 const {prediction,gold}=fixtures();prediction.segments.splice(1,1);
 const r=evaluateDH50Alignment(prediction,gold);assert.deepEqual(r.missingTargetIndices,[1]);assert.equal(r.alignmentCompleteness,2/3);
 prediction.segments[1].endMs=350;prediction.segments.push({targetIndex:3,phone:"sp",startMs:350,endMs:400});
 const x=evaluateDH50Alignment(prediction,gold);assert.deepEqual(x.extraTargetIndices,[3]);
});
test("refuses missing rights approval or consent",()=>{
 const {prediction,gold}=fixtures();gold.rights.reviewerApproved=false;
 assert.throws(()=>evaluateDH50Alignment(prediction,gold),/DH50_EVALUATION_RIGHTS_GATE_FAILED/);
 gold.rights.reviewerApproved=true;gold.rights.consentConfirmed=false;
 assert.throws(()=>evaluateDH50Alignment(prediction,gold),/DH50_EVALUATION_RIGHTS_GATE_FAILED/);
});
test("refuses source audio mismatch",()=>{
 const {prediction,gold}=fixtures();prediction.sourceAudioSha256="e".repeat(64);
 assert.throws(()=>evaluateDH50Alignment(prediction,gold),/DH50_SOURCE_AUDIO_HASH_MISMATCH/);
});
test("detects training sample and audio leakage",()=>{
 const {prediction,gold}=fixtures();
 assert.throws(()=>evaluateDH50Alignment(prediction,gold,{trainingProvenance:{sourceSampleIds:["heldout-01"]}}),/DH50_SAMPLE_LEAKAGE_DETECTED/);
 assert.throws(()=>evaluateDH50Alignment(prediction,gold,{trainingProvenance:{sourceAudioSha256:[hash]}}),/DH50_AUDIO_HASH_LEAKAGE_DETECTED/);
});
test("rejects invalid, overlapping, unsorted and duplicate target indices",()=>{
 const {prediction,gold}=fixtures();gold.segments[1].startMs=90;
 assert.throws(()=>evaluateDH50Alignment(prediction,gold),/DH50_GOLD_SEGMENTS_OVERLAP_OR_UNSORTED/);
 const f=fixtures();f.gold.segments[1].targetIndex=0;
 assert.throws(()=>evaluateDH50Alignment(f.prediction,f.gold),/DH50_GOLD_TARGET_INDEX_INVALID/);
});
test("handles a missing prediction set without inventing timing values",()=>{
 const {prediction,gold}=fixtures();prediction.segments=[];
 assert.throws(()=>evaluateDH50Alignment(prediction,gold),/DH50_PREDICTION_SEGMENTS_INVALID/);
});
test("refuses invalid hashes and sample IDs",()=>{
 const {prediction,gold}=fixtures();gold.sampleId=" ";
 assert.throws(()=>evaluateDH50Alignment(prediction,gold),/DH50_GOLD_SAMPLE_ID_REQUIRED/);
});
