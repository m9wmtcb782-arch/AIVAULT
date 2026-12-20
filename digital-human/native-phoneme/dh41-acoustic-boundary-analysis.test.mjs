import test from "node:test";
import assert from "node:assert/strict";
import {extractAcousticFrames,suggestSegmentBoundaries,analyzeAnnotatedTimeline} from "./dh41-acoustic-boundary-analysis.mjs";

test("extracts deterministic RMS and zero-crossing frames",()=>{
 const pcm=new Float32Array(16000);for(let i=4000;i<12000;i++)pcm[i]=.5;
 const result=extractAcousticFrames(pcm,{sampleRate:16000,frameMs:20,hopMs:10});
 assert.equal(result.frames.length,99);
 assert.ok(result.frames.some(frame=>frame.rms>.4));
 assert.equal(result.durationMs,1000);
});
test("rejects invalid PCM and sample rates",()=>{
 assert.throws(()=>extractAcousticFrames([], {sampleRate:16000}),/PCM_FLOAT_ARRAY_REQUIRED/);
 assert.throws(()=>extractAcousticFrames(new Float32Array(100),{sampleRate:4000}),/SAMPLE_RATE_INVALID/);
});
test("returns review-only boundary suggestions without auto-accepting",()=>{
 const pcm=new Float32Array(16000);for(let i=3200;i<11200;i++)pcm[i]=.6;
 const features=extractAcousticFrames(pcm,{sampleRate:16000});
 const suggestion=suggestSegmentBoundaries(features,{id:"u1",startMs:260,endMs:740});
 assert.equal(suggestion.accepted,false);
 assert.equal(suggestion.status,"REVIEW_SUGGESTION");
 assert.ok(suggestion.suggestion.startMs>=0);
 assert.ok(suggestion.suggestion.endMs<=1000);
 assert.match(suggestion.note,/not a phoneme recognition/);
});
test("reports overlapping annotation intervals separately",()=>{
 const features=extractAcousticFrames(new Float32Array(16000),{sampleRate:16000});
 const result=analyzeAnnotatedTimeline(features,[{id:"a",startMs:100,endMs:300},{id:"b",startMs:250,endMs:400}]);
 assert.equal(result.overlaps.length,1);
 assert.equal(result.overlaps[0].overlapMs,50);
 assert.equal(result.modelInference,false);
});
test("rejects malformed segment intervals",()=>{
 const features=extractAcousticFrames(new Float32Array(16000),{sampleRate:16000});
 assert.throws(()=>suggestSegmentBoundaries(features,{startMs:400,endMs:300}),/SEGMENT_RANGE_INVALID/);
});
