import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePcmAudio, validatePcmAnalysis } from '../digital-human/pcm-audio-analysis.mjs';

test('analyzes silence and reports no reliable pitch',()=>{
 const pcm=new Float32Array(4096);
 const result=analyzePcmAudio({pcm,sampleRate:16000});
 assert.equal(result.version,'aivault-pcm-analysis-v1');
 assert.equal(result.summary.peak,0);
 assert.equal(result.summary.medianPitchHz,null);
 assert.equal(validatePcmAnalysis(result).valid,true);
});
test('estimates a stable sine-wave pitch approximately',()=>{
 const sampleRate=16000,frequency=200,pcm=new Float32Array(8192);
 for(let i=0;i<pcm.length;i++) pcm[i]=.5*Math.sin(2*Math.PI*frequency*i/sampleRate);
 const result=analyzePcmAudio({pcm,sampleRate},{frameSize:2048,hopSize:512,minPitchHz:80,maxPitchHz:350});
 assert.ok(Math.abs(result.summary.medianPitchHz-frequency)<4);
 assert.ok(result.summary.voicedRatio>.8);
});
test('reports frame timing, RMS and peak within bounds',()=>{
 const pcm=new Float32Array(2048);for(let i=0;i<pcm.length;i++)pcm[i]=i%2?.25:-.25;
 const result=analyzePcmAudio({pcm,sampleRate:16000},{frameSize:512,hopSize:256});
 assert.equal(result.frames[0].startSeconds,0);
 assert.ok(result.frames[0].rms>0);
 assert.equal(result.frames[0].peak,.25);
 assert.ok(result.frames[0].zeroCrossingRate>0);
});
test('rejects unsupported PCM, invalid sample rate and invalid frame sizes',()=>{
 assert.throws(()=>analyzePcmAudio({pcm:[0,1],sampleRate:16000}),/Float32Array/);
 assert.throws(()=>analyzePcmAudio({pcm:new Float32Array(20),sampleRate:1000}),/sampleRate/);
 assert.throws(()=>analyzePcmAudio({pcm:new Float32Array(2048),sampleRate:16000},{frameSize:1000}),/2 次方/);
});
test('rejects non-finite or out-of-range PCM samples',()=>{
 const pcm=new Float32Array([0,0,1.5]);
 assert.throws(()=>analyzePcmAudio({pcm,sampleRate:16000}),/正規化/);
 const bad=new Float32Array([0,Number.NaN]);
 assert.throws(()=>analyzePcmAudio({pcm:bad,sampleRate:16000}),/有限/);
});
test('enforces bounded analysis output and exposes honest capability limits',()=>{
 const pcm=new Float32Array(4096);
 const result=analyzePcmAudio({pcm,sampleRate:16000});
 assert.ok(result.frames.length>0);
 assert.ok(result.limitations.includes('NO_SPEECH_RECOGNITION_OR_PHONEME_ALIGNMENT'));
 assert.equal(result.provenance.audioBytesStored,false);
});
