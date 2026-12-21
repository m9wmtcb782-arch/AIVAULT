import test from "node:test";
import assert from "node:assert/strict";
import {validateDH63Manifest,validateDH63CorpusLink,DH63_SCHEMA} from "./dh63-rights-cleared-separation-benchmark-manifest.mjs";
const h=(c)=>c.repeat(64);
function row(overrides={}){
 return {sampleId:"dh63-sample-001",corpusSampleId:"dh39-sample-001",sourceAudioSha256:h("a"),
 referenceStems:{vocalSha256:h("b"),accompanimentSha256:h("c")},sampleRateHz:16000,durationMs:12000,
 speakerId:"speaker-pseudo-01",split:"test",rights:{basis:"explicit_consent",evidenceRef:"evidence://rights-01",
 consentConfirmed:true,separationEvaluationApproved:true,modelTrainingApproved:false},
 review:{status:"approved",reviewerId:"reviewer-01",reviewedOn:"2026-12-20"},
 audioAlignmentVerified:true,vocalStemIsolationVerified:true,accompanimentStemIsolationVerified:true,...overrides};
}
function manifest(samples=[row()]){return {schema:DH63_SCHEMA,datasetId:"dh63-benchmark-v1",createdOn:"2026-12-21",samples};}
test("accepts a minimal reviewed, rights-cleared test manifest",()=>{
 const result=validateDH63Manifest(manifest());
 assert.equal(result.ok,true);assert.deepEqual(result.splitCounts,{development:0,validation:0,test:1});
});
test("rejects duplicate source audio and duplicate stem hashes",()=>{
 const a=row(),b=row({sampleId:"dh63-sample-002",corpusSampleId:"dh39-sample-002"});
 const result=validateDH63Manifest(manifest([a,b]));
 assert.ok(result.errors.some(e=>e.code==="DUPLICATE_SOURCE_AUDIO"));
 assert.ok(result.errors.some(e=>e.code==="DUPLICATE_REFERENCE_STEM_HASH"));
});
test("rejects speaker and corpus sample leakage across splits",()=>{
 const a=row(),b=row({sampleId:"dh63-sample-002",corpusSampleId:"dh39-sample-001",sourceAudioSha256:h("d"),
 referenceStems:{vocalSha256:h("e"),accompanimentSha256:h("f")},split:"development"});
 const result=validateDH63Manifest(manifest([a,b]));
 assert.ok(result.errors.some(e=>e.code==="SPEAKER_LEAKAGE_ACROSS_SPLITS"));
 assert.ok(result.errors.some(e=>e.code==="CORPUS_SAMPLE_LEAKAGE_ACROSS_SPLITS"));
});
test("requires independent approval, stem isolation and aligned references",()=>{
 const result=validateDH63Manifest(manifest([row({audioAlignmentVerified:false,vocalStemIsolationVerified:false,
 review:{status:"draft",reviewerId:"",reviewedOn:""}})]));
 assert.ok(result.errors.some(e=>e.code==="INDEPENDENT_REVIEW_APPROVAL_REQUIRED"));
 assert.ok(result.errors.some(e=>e.code==="SAMPLE_ALIGNED_REFERENCE_STEMS_REQUIRED"));
 assert.ok(result.errors.some(e=>e.code==="INDEPENDENT_STEM_ISOLATION_REVIEW_REQUIRED"));
});
test("cross-checks DH39 sample identity, hash, approval, rights and singing mode",()=>{
 const r=row(),good={sampleId:r.corpusSampleId,audio:{sha256:r.sourceAudioSha256},
 annotation:{status:"approved",provenance:{reviewerId:"reviewer-01"}},
 rights:{consentConfirmed:true,evidenceRef:"evidence://rights-01"},recording:{mode:"singing"}};
 assert.equal(validateDH63CorpusLink(r,good).ok,true);
 assert.equal(validateDH63CorpusLink(r,{...good,recording:{mode:"speech"}}).ok,false);
});
test("requires a test split and rejects invalid rights and identifiers",()=>{
 const result=validateDH63Manifest(manifest([row({split:"development",speakerId:"person@email"})]));
 assert.ok(result.errors.some(e=>e.code==="TEST_SPLIT_REQUIRED"));
 assert.ok(result.errors.some(e=>e.code==="PSEUDONYMOUS_SPEAKER_ID_REQUIRED"));
});
