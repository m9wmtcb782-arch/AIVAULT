import test from "node:test";
import assert from "node:assert/strict";
import {analyzeDH53Pcm} from "./dh53-pcm-analysis-pipeline.mjs";
test("integrates harmonic and transient stems with DH42 features and source provenance",()=>{
 const sampleRate=16000,pcm=Float32Array.from({length:sampleRate},(_,i)=>.3*Math.sin(2*Math.PI*220*i/sampleRate));
 const result=analyzeDH53Pcm({sampleId:"dh53.integration.001",audioSha256:"a".repeat(64),pcm,sampleRate});
 assert.equal(result.modelInference,false);assert.equal(result.voiceIsolation,false);
 assert.equal(result.sampleId,"dh53.integration.001");assert.equal(result.audioSha256,"a".repeat(64));
 assert.equal(result.sourceAudioSha256,"a".repeat(64));
 assert.equal(result.features.harmonicLike.sourceAudioSha256,"a".repeat(64));
 assert.equal(result.features.transientLike.sourceAudioSha256,"a".repeat(64));
 assert.ok(result.features.harmonicLike.frames.length>80);
 assert.ok(result.features.transientLike.frames.length>80);
 assert.equal(result.separation.harmonicPcm.length,pcm.length);
});
test("requires stable source provenance before processing",()=>{
 const pcm=new Float32Array(16000);
 assert.throws(()=>analyzeDH53Pcm({sampleId:"",audioSha256:"a".repeat(64),pcm,sampleRate:16000}),/SAMPLE_ID_REQUIRED/);
 assert.throws(()=>analyzeDH53Pcm({sampleId:"sample",audioSha256:"bad",pcm,sampleRate:16000}),/SHA256_REQUIRED/);
});

test("pins declared sample rate over nested option overrides",()=>{
 const sampleRate=16000,pcm=Float32Array.from({length:sampleRate},(_,i)=>.2*Math.sin(2*Math.PI*330*i/sampleRate));
 const result=analyzeDH53Pcm({sampleId:"dh53.sr.001",audioSha256:"c".repeat(64),pcm,sampleRate,
  separationOptions:{sampleRate:48000},featureOptions:{sampleRate:48000}});
 assert.equal(result.sampleRate,16000);
 assert.equal(result.features.harmonicLike.sampleRate,16000);
 assert.equal(result.features.transientLike.sampleRate,16000);
});
