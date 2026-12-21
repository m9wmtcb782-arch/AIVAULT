import test from "node:test";
import assert from "node:assert/strict";
import {separateHarmonicPercussiveCpu} from "./dh53-cpu-hpss-preprocessor.mjs";
const tone=(hz,seconds=1,sr=16000,amp=.5)=>Float32Array.from({length:Math.floor(seconds*sr)},(_,i)=>amp*Math.sin(2*Math.PI*hz*i/sr));
const rms=x=>Math.sqrt(x.reduce((s,v)=>s+v*v,0)/x.length);
const energy=x=>x.reduce((s,v)=>s+v*v,0);
test("steady sinusoid is predominantly assigned to harmonic stem",()=>{
 const input=tone(220,1,16000,.4),out=separateHarmonicPercussiveCpu(input,{sampleRate:16000});
 assert.equal(out.modelInference,false);assert.equal(out.acceptedAutomatically,false);
 assert.ok(out.harmonic.length===input.length);assert.ok(out.percussive.length===input.length);
 assert.ok(energy(out.harmonic)>energy(out.percussive)*2);
 assert.ok(out.diagnostics.reconstructionResidualRms<1e-4);
});
test("isolated broadband impulse is predominantly assigned to percussive stem",()=>{
 const input=new Float32Array(16000);input[8000]=.9;
 const out=separateHarmonicPercussiveCpu(input,{sampleRate:16000});
 assert.ok(energy(out.percussive)>energy(out.harmonic)*1.5);
 assert.ok(out.diagnostics.reconstructionResidualRms<1e-4);
});
test("complementary masks approximately reconstruct mixed harmonic and transient input",()=>{
 const input=tone(330,0.7,16000,.25);input[4200]+=.8;input[9000]-=.6;
 const out=separateHarmonicPercussiveCpu(input,{sampleRate:16000,nfft:1024,hopSize:256});
 const sum=Float32Array.from(input,(v,i)=>out.harmonic[i]+out.percussive[i]);
 assert.ok(rms(Float32Array.from(input,(v,i)=>v-sum[i]))<1e-4);
});
test("supports 48 kHz PCM and explicit kernel settings",()=>{
 const input=tone(440,.25,48000,.2);
 const out=separateHarmonicPercussiveCpu(input,{sampleRate:48000,nfft:2048,hopSize:512,harmonicKernel: nine(),percussiveKernel: nine()});
 assert.equal(out.sampleRate,48000);assert.equal(out.nfft,2048);assert.equal(out.frameCount,Math.floor(input.length/512)+1);
});
function nine(){return  nineValue;}
const nineValue=9;
test("rejects invalid PCM, sample rate, frame geometry and excessive duration",()=>{
 assert.throws(()=>separateHarmonicPercussiveCpu([0,1],{sampleRate:16000}),/MONO_FLOAT_PCM/);
 assert.throws(()=>separateHarmonicPercussiveCpu(new Float32Array(100),{sampleRate:4000}),/SAMPLE_RATE/);
 assert.throws(()=>separateHarmonicPercussiveCpu(new Float32Array(100),{sampleRate:16000,nfft:1000}),/NFFT/);
 assert.throws(()=>separateHarmonicPercussiveCpu(new Float32Array(100),{sampleRate:16000,hopSize:600}),/HOP_SIZE/);
 assert.throws(()=>separateHarmonicPercussiveCpu(new Float32Array(100),{sampleRate:16000,harmonicKernel:8}),/HARMONICKERNEL/);
 assert.throws(()=>separateHarmonicPercussiveCpu(new Float32Array(16000),{sampleRate:16000,maxDurationSec:.5}),/DURATION_LIMIT/);
});
test("rejects non-finite and out-of-range PCM samples",()=>{
 const bad=new Float32Array(100);bad[4]=Number.NaN;
 assert.throws(()=>separateHarmonicPercussiveCpu(bad,{sampleRate:16000}),/PCM_SAMPLE_INVALID/);
 const clipped=new Float32Array(100);clipped[2]=1.2;
 assert.throws(()=>separateHarmonicPercussiveCpu(clipped,{sampleRate:16000}),/PCM_SAMPLE_INVALID/);
});

test("bounds HPSS STFT working set and raw PCM length",()=>{
 assert.throws(()=>separateHarmonicPercussiveCpu(new Float32Array(16000),{
  sampleRate:16000,nfft:4096,hopSize:1
 }),/STFT_CELL_LIMIT/);
 assert.throws(()=>separateHarmonicPercussiveCpu(new Float32Array(2000001),{
  sampleRate:96000
 }),/PCM_SAMPLE_LIMIT/);
 assert.throws(()=>separateHarmonicPercussiveCpu(new Float32Array(10),null),/OPTIONS_INVALID/);
});
