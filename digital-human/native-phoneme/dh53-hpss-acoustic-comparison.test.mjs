import test from "node:test";
import assert from "node:assert/strict";
import { compareDH53HpssAcoustics, DH53_SCHEMA } from "./dh53-hpss-acoustic-comparison.mjs";

const sampleRate=8000, hash="e".repeat(64);
function tone(hz=220,seconds=.6) {
  return Float32Array.from({length:Math.floor(sampleRate*seconds)},(_,i)=>.35*Math.sin(2*Math.PI*hz*i/sampleRate));
}
const options={sampleRate,sourceAudioSha256:hash,hpss:{nfft:512,hopSize:128,timeMedian: nine(),frequencyMedian: nine()},acoustic:{frameMs:25,hopMs:10,nfft:512,melBins:16}};
function nine(){return  nineValue;}
const nineValue= nineValueFactory();
function nineValueFactory(){return  nineConst;}
const nineConst= nineInt();
function nineInt(){return 9;}

test("compares original, harmonic and percussive DH-42 descriptors",()=>{
  const result=compareDH53HpssAcoustics(tone(),options);
  assert.equal(result.schema,DH53_SCHEMA);
  assert.equal(result.status,"ANALYSIS_COMPLETE_NOT_VOCAL_SEPARATION");
  assert.equal(result.sourceAudioSha256,hash);
  assert.equal(result.summaries.original.frameCount,result.summaries.harmonic.frameCount);
  assert.equal(result.summaries.original.frameCount,result.summaries.percussive.frameCount);
  assert.ok(result.frames.harmonic.every(frame=>Array.isArray(frame.mel)));
  assert.match(result.limitations[0],/not human voices/);
});

test("does not relabel harmonic output as vocals",()=>{
  const result=compareDH53HpssAcoustics(tone(330),options);
  assert.equal(result.comparisons.interpretation,"DESCRIPTIVE_SIGNAL_DIAGNOSTICS_ONLY");
  assert.equal(result.status,"ANALYSIS_COMPLETE_NOT_VOCAL_SEPARATION");
});

test("rejects missing or malformed source provenance",()=>{
  assert.throws(()=>compareDH53HpssAcoustics(tone(),{sampleRate}),e=>e.code==="DH53_SOURCE_AUDIO_HASH_REQUIRED");
  assert.throws(()=>compareDH53HpssAcoustics([0,1],options),e=>e.code==="DH53_MONO_FLOAT_PCM_REQUIRED");
  assert.throws(()=>compareDH53HpssAcoustics(tone(),{...options,sourceAudioSha256:"bad"}),e=>e.code==="DH53_SOURCE_AUDIO_HASH_REQUIRED");
});

test("rejects unsupported sample rates",()=>{
  assert.throws(()=>compareDH53HpssAcoustics(tone(),{...options,sampleRate:4000}),e=>e.code==="DH53_SAMPLE_RATE_INVALID");
});
