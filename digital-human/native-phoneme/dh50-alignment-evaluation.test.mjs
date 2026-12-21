import test from "node:test";
import assert from "node:assert/strict";
import {evaluateDH50Alignment} from "./dh50-alignment-evaluation.mjs";
const hash="d".repeat(64);
function fixtures(){
 const prediction={schema:"aivault.dh47.forced-alignment.v1",sourceAudioSha256:hash,segments:[
  {phone:"m",startMs:2,endMs:98},{phone:"a",startMs:98,endMs:302},{phone:"sil",startMs:302,endMs:400}]};
 const gold={schema:"aivault.dh50.gold-alignment.v1",sampleId:"heldout-01",sourceAudioSha256:hash,durationMs:400,
  rights:{consentConfirmed:true,reviewerApproved:true,usageScope:"evaluation-only"},
  segments:[{phone:"m",startMs:0,endMs:100},{phone:"a",startMs:100,endMs:300,viseme:"aa",sustainedVowel:true},{phone:"sil",startMs:300,endMs:400}]};
 return {prediction,gold};
}
test("computes phone accuracy, interval overlap and boundary errors",()=>{
 const {prediction,gold}=fixtures(),r=evaluateDH50Alignment(prediction,gold);
 assert.equal(r.phoneAccuracy,1);assert.equal(r.pairedSegments,3);assert.equal(r.missingPredictedSegments,0);
 assert.equal(r.boundaryErrorMs.startMean,2);assert.equal(r.boundaryErrorMs.endMean,2);
 assert.ok(r.meanIntersectionOverUnion>.95);assert.equal(r.sustainedVowelEvaluation.count,1);
});
test("reports wrong phone labels without hiding timing metrics",()=>{
 const {prediction,gold}=fixtures();prediction.segments[1].phone="e";
 const r=evaluateDH50Alignment(prediction,gold);assert.equal(r.phoneAccuracy,2/3);assert.equal(r.confusion.a.e,1);
 assert.ok(r.meanIntersectionOverUnion>.9);
});
test("reports missing and extra predicted segments",()=>{
 const {prediction,gold}=fixtures();prediction.segments.pop();
 const r=evaluateDH50Alignment(prediction,gold);assert.equal(r.missingPredictedSegments,1);assert.equal(r.alignmentCompleteness,2/3);
 prediction.segments.push({phone:"sil",startMs:302,endMs:350},{phone:"sp",startMs:350,endMs:400});
 const x=evaluateDH50Alignment(prediction,gold);assert.equal(x.extraPredictedSegments,1);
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
test("rejects invalid, overlapping and unsorted segments",()=>{
 const {prediction,gold}=fixtures();gold.segments[1].startMs=90;
 assert.throws(()=>evaluateDH50Alignment(prediction,gold),/DH50_GOLD_SEGMENTS_OVERLAP_OR_UNSORTED/);
});
test("returns null metrics when there are no paired segments and flags limitations",()=>{
 const {prediction,gold}=fixtures();prediction.segments=[];
 assert.throws(()=>evaluateDH50Alignment(prediction,gold),/DH50_PREDICTION_SEGMENTS_INVALID/);
 const r=evaluateDH50Alignment({...prediction,segments:[{phone:"m",startMs:0,endMs:400}]},gold);
 assert.equal(r.phoneAccuracy,0);assert.ok(r.limitations.includes("NO_HUMAN_PERCEPTUAL_LIP_SYNC_SCORE"));
});
test("refuses invalid hashes and sample IDs",()=>{
 const {prediction,gold}=fixtures();gold.sampleId=" ";
 assert.throws(()=>evaluateDH50Alignment(prediction,gold),/DH50_GOLD_SAMPLE_ID_REQUIRED/);
});
