import test from "node:test";
import assert from "node:assert/strict";
import {analyzeSpectrum} from "./dh42-cpu-spectrum-core.mjs";
const tone=(hz,seconds=1,sr=16000,amp=.5)=>Float32Array.from({length:Math.floor(seconds*sr)},(_,i)=>amp*Math.sin(2*Math.PI*hz*i/sr));
test("STFT returns stable frames and fixed-size Mel vectors",()=>{const o=analyzeSpectrum(tone(220),{sampleRate:16000});assert.equal(o.modelInference,false);assert.ok(o.frames.length>90);assert.equal(o.frames[0].mel.length,40);assert.ok(o.frames.every(f=>f.mel.every(Number.isFinite)));assert.equal(o.nfft,1024)});
test("spectral centroid tracks higher pure tone",()=>{const mean=o=>o.frames.slice(10,70).reduce((s,f)=>s+f.spectralCentroidHz,0)/60;assert.ok(mean(analyzeSpectrum(tone(900),{sampleRate:16000}))>mean(analyzeSpectrum(tone(180),{sampleRate:16000}))*3)});
test("autocorrelation estimates stable voiced F0",()=>{const o=analyzeSpectrum(tone(220),{sampleRate:16000,minF0Hz:80,maxF0Hz:400}),v=o.frames.filter(f=>f.voiced),avg=v.reduce((s,f)=>s+f.f0Hz,0)/v.length;assert.ok(v.length>20);assert.ok(Math.abs(avg-220)<8,"estimated "+avg)});
test("silence is unvoiced and finite",()=>{const o=analyzeSpectrum(new Float32Array(16000),{sampleRate:16000});assert.ok(o.frames.every(f=>!f.voiced&&f.f0Hz===null&&Number.isFinite(f.rms)))});
test("rejects invalid FFT and Mel configuration",()=>{assert.throws(()=>analyzeSpectrum(tone(220),{sampleRate:16000,nfft:1000}),/NFFT_INVALID/);assert.throws(()=>analyzeSpectrum(tone(220),{sampleRate:16000,melBins:4}),/MEL_BINS_INVALID/)});
test("rejects frames larger than FFT window",()=>{assert.throws(()=>analyzeSpectrum(tone(220),{sampleRate:48000,frameMs:50,nfft:1024}),/NFFT_TOO_SMALL_FOR_FRAME/)});

test("chooses a valid default FFT size for 48 kHz browser audio",()=>{const out=analyzeSpectrum(tone(220,0.2,48000),{sampleRate:48000});assert.ok(out.nfft>=out.frameSize);assert.equal(out.nfft,2048)});
