import test from "node:test";
import assert from "node:assert/strict";
import {buildDH51SingingLipSyncPackage} from "./dh51-singing-lipsync-pipeline.mjs";
const hash="a".repeat(64);
function fixture(){
 const alignment={schema:"aivault.dh47.forced-alignment.v1",method:"MONOTONIC_VITERBI_FRAME_PHONE_ALIGNMENT",
  sourceAudioSha256:hash,targetPhoneCount:3,segments:[
   {targetIndex:0,phone:"m",startMs:0,endMs:100,char:"媽",pinyin:"ma",tone:1},
   {targetIndex:1,phone:"a",startMs:100,endMs:300,char:"媽",pinyin:"ma",tone:1},
   {targetIndex:2,phone:"sil",startMs:300,endMs:1000}]};
 const frames=Array.from({length:100},(_,i)=>({centerMs:i*10+5,rms:.1+(i%7)*.01,voiced:i>=10&&i<30,
  f0Hz:i>=10&&i<30?220:0,f0Confidence:i>=10&&i<30?.9:0}));
 const acoustic={method:"CPU_STFT_MEL_AUTOCORRELATION",sourceAudioSha256:hash,durationMs:1000,hopMs:10,frames};
 const gold={schema:"aivault.dh50.gold-alignment.v1",sampleId:"heldout-51",sourceAudioSha256:hash,durationMs:1000,
  rights:{consentConfirmed:true,reviewerApproved:true,usageScope:"evaluation-only"},
  segments:alignment.segments.map(s=>({...s}))};
 return {alignment,acoustic,gold};
}
test("composes DH47-DH50 into a single CPU-first package",()=>{
 const r=buildDH51SingingLipSyncPackage(fixture());
 assert.equal(r.schema,"aivault.dh51.singing-lipsync-package.v1");
 assert.equal(r.stages.dh48.status,"TIMELINE_BUILT_NOT_RENDERED");
 assert.equal(r.stages.dh49.status,"ACOUSTIC_ARTICULATION_ANALYZED");
 assert.equal(r.stages.dh50.status,"EVALUATION_COMPLETED");
 assert.ok(r.animation.visemeTracks.length>0);assert.equal(r.animation.phonemeEvents.length,3);
 assert.equal(r.animation.status,"TIMING_AND_CONTROL_DATA_ONLY_NOT_RENDERED");
});
test("allows local pipeline analysis without gold, but marks evaluation as not run",()=>{
 const {gold,...input}=fixture();const r=buildDH51SingingLipSyncPackage(input);
 assert.equal(r.evaluation,null);assert.equal(r.stages.dh50.status,"NOT_RUN_NO_GOLD_PACKAGE");
});
test("rejects audio provenance mismatch before running any stage",()=>{
 const f=fixture();f.acoustic.sourceAudioSha256="b".repeat(64);
 assert.throws(()=>buildDH51SingingLipSyncPackage(f),/DH51_ALIGNMENT_ACOUSTIC_HASH_MISMATCH/);
});
test("propagates DH50 rights and leakage gates",()=>{
 const f=fixture();f.gold.rights.reviewerApproved=false;
 assert.throws(()=>buildDH51SingingLipSyncPackage(f),/DH50_EVALUATION_RIGHTS_GATE_FAILED/);
 const g=fixture();
 assert.throws(()=>buildDH51SingingLipSyncPackage({...g,options:{trainingProvenance:{sourceSampleIds:["heldout-51"]}}}),/DH50_SAMPLE_LEAKAGE_DETECTED/);
});
test("rejects wrong upstream schemas and malformed acoustic descriptors",()=>{
 const f=fixture();f.alignment.schema="wrong";
 assert.throws(()=>buildDH51SingingLipSyncPackage(f),/DH51_DH47_ALIGNMENT_REQUIRED/);
 const g=fixture();g.acoustic.method="wrong";
 assert.throws(()=>buildDH51SingingLipSyncPackage(g),/DH51_DH42_ACOUSTIC_DESCRIPTOR_REQUIRED/);
});
