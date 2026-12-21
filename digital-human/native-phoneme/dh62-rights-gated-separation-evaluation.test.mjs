import test from "node:test";
import assert from "node:assert/strict";
import {evaluateDH62Separation,DH62_SCHEMA} from "./dh62-rights-gated-separation-evaluation.mjs";
const sampleRate=8000,hash="a".repeat(64),n=2048;
function signal(hz,amp=.2){return Float32Array.from({length:n},(_,i)=>amp*Math.sin(2*Math.PI*hz*i/sampleRate));}
function fixtures(){
  const vocal=signal(220),accompaniment=signal(1300,.15);
  const mixture=Float32Array.from(vocal,(v,i)=>v+accompaniment[i]);
  const separation={schema:"aivault.dh60.nmf-vocal-candidate.v1",sourceAudioSha256:hash,sampleRate,
    vocalsCandidate:vocal,accompanimentCandidate:accompaniment};
  const reference={sampleId:"sample-01",sourceAudioSha256:hash,sampleRate,
    vocalStemSha256:"b".repeat(64),accompanimentStemSha256:"c".repeat(64),
    vocalPcm:vocal,accompanimentPcm:accompaniment,consent:true,reviewerApproved:true,
    evaluationScope:"SEPARATION_EVALUATION",rightsBasis:"SYNTHETIC_FIXTURE",rightsEvidenceRef:"fixture://approved"};
  return {vocal,accompaniment,mixture,separation,reference};
}
test("computes high separation metrics for ideal synthetic isolated stems",()=>{
  const f=fixtures(),out=evaluateDH62Separation(f.separation,f.reference,{sampleId:"sample-01",mixturePcm:f.mixture});
  assert.equal(out.schema,DH62_SCHEMA);
  assert.equal(out.status,"OBJECTIVE_REFERENCE_METRICS_COMPUTED_NOT_PERCEPTUALLY_VALIDATED");
  assert.ok(out.metrics.vocalsCandidate.siSdrDb>80);
  assert.ok(out.metrics.vocalsCandidate.sirDb>80);
  assert.ok(out.metrics.accompanimentCandidate.siSdrDb>80);
  assert.ok(out.metrics.mixtureConsistency.relativeRmse<1e-5);
});
test("measures leakage when the vocal candidate contains accompaniment",()=>{
  const f=fixtures(),leaky=Float32Array.from(f.vocal,(v,i)=>v+f.accompaniment[i]*.5);
  const out=evaluateDH62Separation({...f.separation,vocalsCandidate:leaky},f.reference,{sampleId:"sample-01",mixturePcm:f.mixture});
  assert.ok(out.metrics.vocalsCandidate.sirDb<10);
  assert.ok(out.metrics.vocalsCandidate.siSdrDb<out.metrics.vocalsCandidate.sirDb+10);
});
test("rejects missing rights approval and mismatched source provenance",()=>{
  const f=fixtures();
  assert.throws(()=>evaluateDH62Separation(f.separation,{...f.reference,consent:false},{sampleId:"sample-01",mixturePcm:f.mixture}),e=>e.code==="DH62_EVALUATION_RIGHTS_NOT_APPROVED");
  assert.throws(()=>evaluateDH62Separation(f.separation,{...f.reference,sourceAudioSha256:"d".repeat(64)},{sampleId:"sample-01",mixturePcm:f.mixture}),e=>e.code==="DH62_SOURCE_AUDIO_HASH_MISMATCH");
});
test("rejects sample mismatch, malformed evidence and incompatible lengths",()=>{
  const f=fixtures();
  assert.throws(()=>evaluateDH62Separation(f.separation,f.reference,{sampleId:"other",mixturePcm:f.mixture}),e=>e.code==="DH62_SAMPLE_ID_MISMATCH");
  assert.throws(()=>evaluateDH62Separation(f.separation,{...f.reference,rightsEvidenceRef:""},{sampleId:"sample-01",mixturePcm:f.mixture}),e=>e.code==="DH62_RIGHTS_EVIDENCE_REQUIRED");
  assert.throws(()=>evaluateDH62Separation(f.separation,{...f.reference,accompanimentPcm:new Float32Array(1000)},{sampleId:"sample-01",mixturePcm:f.mixture}),e=>e.code==="DH62_REFERENCE_STEM_LENGTH_MISMATCH");
});
test("rejects non-independent stems and missing mixture reference",()=>{
  const f=fixtures();
  assert.throws(()=>evaluateDH62Separation(f.separation,{...f.reference,accompanimentPcm:f.vocal},{sampleId:"sample-01",mixturePcm:f.mixture}),e=>e.code==="DH62_REFERENCE_STEMS_NOT_INDEPENDENT");
  assert.throws(()=>evaluateDH62Separation(f.separation,f.reference,{sampleId:"sample-01"}),e=>e.code==="DH62_MIXTURE_PCM_REQUIRED");
});
