import test from "node:test";
import assert from "node:assert/strict";
import {buildDH61NmfBenchmarkPrediction,DH61_SCHEMA} from "./dh61-nmf-benchmark-prediction-adapter.mjs";
const sampleRate=8000,hash="d".repeat(64);
function tone(hz){return Float32Array.from({length:4000},(_,i)=>.2*Math.sin(2*Math.PI*hz*i/sampleRate));}
function separation(){
  return {schema:"aivault.dh60.nmf-vocal-candidate.v1",sourceAudioSha256:hash,sampleRate,
    vocalsCandidate:tone(220),accompanimentCandidate:tone(880)};
}
const alignment={sampleId:"song-01",sourceAudioSha256:hash,method:"DH47_FORCED_ALIGNMENT",
  units:[{startMs:0,endMs:200,phone:"ni3"},{startMs:200,endMs:500,phone:"hao3"}]};

test("analyzes both candidate stems and preserves provenance",()=>{
  const out=buildDH61NmfBenchmarkPrediction(separation(),{sampleId:"song-01"});
  assert.equal(out.schema,DH61_SCHEMA);
  assert.equal(out.sourceAudioSha256,hash);
  assert.equal(out.summaries.vocalsCandidate.frameCount,out.summaries.accompanimentCandidate.frameCount);
  assert.equal(out.benchmarkPrediction,null);
  assert.equal(out.status,"ACOUSTIC_FEATURES_READY_ALIGNMENT_NOT_PROVIDED");
});

test("creates a DH-54-compatible prediction only when alignment is supplied",()=>{
  const out=buildDH61NmfBenchmarkPrediction(separation(),{sampleId:"song-01",alignment});
  assert.equal(out.status,"DH54_COMPATIBLE_PREDICTION_INPUT_NOT_EVALUATED");
  assert.equal(out.benchmarkPrediction.sampleId,"song-01");
  assert.equal(out.benchmarkPrediction.units.length,2);
  assert.ok(out.benchmarkPrediction.frames.every(frame=>"centerMs" in frame&&"voiced" in frame));
  assert.equal(out.benchmarkPrediction.sourceAudioSha256,hash);
});

test("rejects mismatched alignment provenance and sample identity",()=>{
  assert.throws(()=>buildDH61NmfBenchmarkPrediction(separation(),{sampleId:"song-01",alignment:{...alignment,sourceAudioSha256:"a".repeat(64)}}),e=>e.code==="DH61_ALIGNMENT_SOURCE_HASH_MISMATCH");
  assert.throws(()=>buildDH61NmfBenchmarkPrediction(separation(),{sampleId:"song-02",alignment}),e=>e.code==="DH61_ALIGNMENT_SAMPLE_ID_MISMATCH");
});

test("rejects malformed alignment units and invalid candidate payloads",()=>{
  assert.throws(()=>buildDH61NmfBenchmarkPrediction(separation(),{sampleId:"song-01",alignment:{...alignment,units:[{startMs:0,endMs:700,phone:"a"},{startMs:600,endMs:800,phone:"b"}]}}),e=>e.code==="DH61_ALIGNMENT_UNIT_INVALID_1");
  assert.throws(()=>buildDH61NmfBenchmarkPrediction({...separation(),accompanimentCandidate:new Float32Array(2)},{sampleId:"song-01"}),e=>e.code==="DH61_CANDIDATE_LENGTH_MISMATCH");
  assert.throws(()=>buildDH61NmfBenchmarkPrediction(separation(),{sampleId:"song-01",alignment:{...alignment,units:[]}}),e=>e.code==="DH61_ALIGNMENT_UNITS_REQUIRED");
});
