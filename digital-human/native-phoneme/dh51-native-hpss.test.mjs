import test from "node:test";
import assert from "node:assert/strict";
import {separateDH51Hpss,DH51_SCHEMA} from "./dh51-native-hpss.mjs";
const hash="d".repeat(64),sr=8000;
const tone=(hz=220,seconds=1)=>Float32Array.from({length:Math.floor(sr*seconds)},(_,i)=>.4*Math.sin(2*Math.PI*hz*i/sr));
test("separates a sustained tone into finite harmonic/percussive components",()=>{
 const out=separateDH51Hpss(tone(),{sampleRate:sr,sourceAudioSha256:hash,nfft:512});
 assert.equal(out.schema,DH51_SCHEMA);assert.equal(out.harmonic.length,sr);
 assert.ok(out.harmonic.every(Number.isFinite));assert.ok(out.percussive.every(Number.isFinite));
 assert.ok(out.diagnostics.harmonicEnergyShare>0);
});
test("harmonic and percussive estimates reconstruct the input",()=>{
 const input=tone(330,.7),out=separateDH51Hpss(input,{sampleRate:sr,sourceAudioSha256:hash,nfft:512});
 assert.ok(out.diagnostics.reconstructionRelativeRmse<1e-5);
 for(let i=0;i<input.length;i++)assert.ok(Math.abs(out.harmonic[i]+out.percussive[i]-input[i])<1e-4);
});
test("reports bounded masks and provenance",()=>{
 const out=separateDH51Hpss(tone(110,.3),{sampleRate:sr,sourceAudioSha256:hash,nfft:512});
 assert.ok(out.diagnostics.harmonicMaskMean>=0&&out.diagnostics.harmonicMaskMean<=1);
 assert.ok(out.diagnostics.percussiveMaskMean>=0&&out.diagnostics.percussiveMaskMean<=1);
 assert.equal(out.sourceAudioSha256,hash);
 assert.equal(out.interpretation,"HARMONIC_PERCUSSIVE_COMPONENTS_NOT_VOCAL_AND_INSTRUMENTAL_STEMS");
});
test("rejects missing provenance, stereo buffers and malformed options",()=>{
 assert.throws(()=>separateDH51Hpss(tone(),{sampleRate:sr}),e=>e.code==="DH51_SOURCE_AUDIO_HASH_REQUIRED");
 assert.throws(()=>separateDH51Hpss([0,1],{sampleRate:sr,sourceAudioSha256:hash}),e=>e.code==="DH51_MONO_FLOAT_PCM_REQUIRED");
 assert.throws(()=>separateDH51Hpss(tone(),{sampleRate:sr,sourceAudioSha256:hash,nfft:500}),e=>e.code==="DH51_NFFT_INVALID");
 assert.throws(()=>separateDH51Hpss(tone(),{sampleRate:sr,sourceAudioSha256:hash,timeMedian:4}),e=>e.code==="DH51_TIMEMEDIAN_MUST_BE_ODD_3_TO_31");
});
test("rejects NaN, excessive duration and invalid sample rate",()=>{
 const bad=new Float32Array([0,NaN]);
 assert.throws(()=>separateDH51Hpss(bad,{sampleRate:sr,sourceAudioSha256:hash}),e=>e.code==="DH51_PCM_SAMPLE_INVALID");
 assert.throws(()=>separateDH51Hpss(tone(220,31),{sampleRate:sr,sourceAudioSha256:hash}),e=>e.code==="DH51_DURATION_LIMIT_30_SECONDS");
 assert.throws(()=>separateDH51Hpss(new Float32Array(10),{sampleRate:4000,sourceAudioSha256:hash}),e=>e.code==="DH51_SAMPLE_RATE_INVALID");
});
test("keeps exact source identity and analysis metadata",()=>{
 const out=separateDH51Hpss(tone(440,.2),{sampleRate:sr,sourceAudioSha256:hash,nfft:512,hopSize:128});
 assert.equal(out.nfft,512);assert.equal(out.hopSize,128);assert.equal(out.sampleRate,sr);
 assert.ok(out.frameCount>0);assert.ok(out.diagnostics.reconstructionRmse<1e-5);
});
