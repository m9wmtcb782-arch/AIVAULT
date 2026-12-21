import test from "node:test";
import assert from "node:assert/strict";
import {trainDH60NmfDictionary,separateDH60NmfCandidates,DH60_MODEL_SCHEMA,DH60_RESULT_SCHEMA} from "./dh60-supervised-nmf-vocal-candidate.mjs";

const sampleRate=8000,hash=n=>"".padEnd(64,n);
function sine(hz,seconds=.4,amp=.25){return Float32Array.from({length:Math.floor(sampleRate*seconds)},(_,i)=>amp*Math.sin(2*Math.PI*hz*i/sampleRate));}
function noise(seconds=.4,amp=.12,seed=17){
  let s=seed>>>0;return Float32Array.from({length:Math.floor(sampleRate*seconds)},()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return ((s/4294967296)*2-1)*amp;});
}
function pair(id,vHz,aHz,seed){
  return {
    sampleId:id,sourceAudioSha256:hash(String(seed)),vocalStemSha256:hash("a"),accompanimentStemSha256:hash("b"),
    vocalPcm:sine(vHz),accompanimentPcm:noise(.4,.12,seed),
    consent:true,reviewerApproved:true,usageScope:"MODEL_TRAINING",
    rightsBasis:"SYNTHETIC_TEST_FIXTURE",rightsEvidenceRef:"fixture:"+id
  };
}
function model(){return trainDH60NmfDictionary([pair("s1",220,0,11),pair("s2",330,0,29)],{sampleRate,nfft:256,hopSize:64,rank:2,iterations:5,seed:41});}

test("trains a deterministic rights-gated CPU NMF dictionary",()=>{
  const a=model(),b=model();
  assert.equal(a.schema,DH60_MODEL_SCHEMA);
  assert.deepEqual(a.vocalBasis,b.vocalBasis);
  assert.deepEqual(a.accompanimentBasis,b.accompanimentBasis);
  assert.equal(a.trainingProvenance.length,2);
  assert.equal(a.weightsVerified,false);
  assert.ok(a.vocalBasis.every(row=>row.every(Number.isFinite)));
});

test("rejects unapproved training and missing rights evidence",()=>{
  const bad=pair("bad",220,0,37);bad.consent=false;
  assert.throws(()=>trainDH60NmfDictionary([pair("s1",220,0,11),bad],{sampleRate,nfft:256,hopSize:64}),e=>e.code==="DH60_TRAINING_RIGHTS_NOT_APPROVED_1");
  const missing=pair("missing",220,0,41);missing.rightsEvidenceRef="";
  assert.throws(()=>trainDH60NmfDictionary([pair("s1",220,0,11),missing],{sampleRate,nfft:256,hopSize:64}),e=>e.code==="DH60_RIGHTS_EVIDENCE_REQUIRED_1");
});

test("rejects duplicate source identities and malformed PCM",()=>{
  const duplicate=pair("s2",330,0,11);
  assert.throws(()=>trainDH60NmfDictionary([pair("s1",220,0,11),duplicate],{sampleRate,nfft:256,hopSize:64}),e=>e.code==="DH60_DUPLICATE_TRAINING_SAMPLE_1");
  const malformed=pair("bad",220,0,43);malformed.vocalPcm[0]=NaN;
  assert.throws(()=>trainDH60NmfDictionary([pair("s1",220,0,11),malformed],{sampleRate,nfft:256,hopSize:64}),e=>e.code==="DH60_TRAINING_PCM_SAMPLE_INVALID");
});

test("separates a local mixture into complementary candidate stems",()=>{
  const trained=model(),vocal=sine(220),backing=noise(.4,.08,77),mixture=Float32Array.from(vocal,(v,i)=>v+backing[i]);
  const result=separateDH60NmfCandidates(mixture,trained,{sampleRate,nfft:256,hopSize:64,iterations:8,sourceAudioSha256:hash("c")});
  assert.equal(result.schema,DH60_RESULT_SCHEMA);
  assert.equal(result.status,"EXPERIMENTAL_VOCAL_CANDIDATE_NOT_BENCHMARKED");
  assert.equal(result.vocalsCandidate.length,mixture.length);
  assert.equal(result.accompanimentCandidate.length,mixture.length);
  assert.ok(result.diagnostics.complementaryMaskReconstructionRmse<1e-5);
  assert.ok(result.vocalsCandidate.every(Number.isFinite));
});

test("rejects incompatible models, provenance and overlong mixtures",()=>{
  const trained=model();
  assert.throws(()=>separateDH60NmfCandidates(sine(220),trained,{sampleRate:16000,nfft:256,hopSize:64,sourceAudioSha256:hash("c")}),e=>e.code==="DH60_MODEL_CONFIG_MISMATCH");
  assert.throws(()=>separateDH60NmfCandidates(sine(220),trained,{sampleRate,nfft:256,hopSize:64,sourceAudioSha256:"bad"}),e=>e.code==="DH60_SOURCE_AUDIO_HASH_REQUIRED");
  assert.throws(()=>separateDH60NmfCandidates(sine(220,9),trained,{sampleRate,nfft:256,hopSize:64,sourceAudioSha256:hash("c")}),e=>e.code==="DH60_MIXTURE_LIMIT_8_SECONDS");
});
