import test from 'node:test';
import assert from 'node:assert/strict';
import { extractLogMelFeatures, classifyLogMelFrames } from '../digital-human/logmel-phoneme-runtime.mjs';

function pcm(samples=1600,rate=16000){return {pcm:new Float32Array(samples).fill(.2),sampleRate:rate};}
test('extracts bounded log-mel features with stable dimensions and timestamps',()=>{
 const result=extractLogMelFeatures(pcm(),{frameSize:400,hopSize:160,fftSize:512,nMels:40});
 assert.equal(result.version,'aivault-logmel-features-v1');
 assert.deepEqual(result.shape,[9,40]);
 assert.equal(result.features.length,360);
 assert.equal(result.frames[0].startSeconds,0);
 assert.ok(result.frames.at(-1).endSeconds<=.1);
});
test('silence produces finite floor-valued log-mel features',()=>{
 const result=extractLogMelFeatures({pcm:new Float32Array(8000),sampleRate:16000});
 assert.ok([...result.features].every(Number.isFinite));
 assert.ok([...result.features].every(v=>v<0));
});
test('rejects invalid PCM, frame parameters and oversized frame count',()=>{
 assert.throws(()=>extractLogMelFeatures({pcm:[0,1],sampleRate:16000}),/Float32Array/);
 assert.throws(()=>extractLogMelFeatures(pcm(),{frameSize:400,fftSize:256}),/fftSize/);
 assert.throws(()=>extractLogMelFeatures(pcm(4_800_000),{frameSize:128,hopSize:40}),/30000/);
});
test('model adapter merges adjacent identical frame labels with timestamps',async()=>{
 const features=extractLogMelFeatures(pcm(1600),{frameSize:400,hopSize:160,fftSize:512,nMels:20});
 const labels=['sil','a','i'];
 const model={async infer(){const logits=new Float32Array(features.frameCount*3);for(let f=0;f<features.frameCount;f++){logits[f*3]=0;logits[f*3+1]=f<4?5:0;logits[f*3+2]=f<4?0:5;}return logits;}};
 const result=await classifyLogMelFrames(features,model,{labels,confidenceThreshold:.5});
 assert.equal(result.recognitionStatus,'MODEL_INFERENCE_EXECUTED');
 assert.equal(result.phonemes.length,2);
 assert.equal(result.phonemes[0].symbol,'a');
 assert.equal(result.phonemes[1].symbol,'i');
 assert.ok(result.phonemes[0].end<=result.phonemes[1].end);
});
test('rejects absent model, invalid label map and malformed logits',async()=>{
 const features=extractLogMelFeatures(pcm(800),{frameSize:400,hopSize:160,fftSize:512,nMels:20});
 await assert.rejects(()=>classifyLogMelFrames(features,null,{labels:['sil','a']}),/model.infer/);
 await assert.rejects(()=>classifyLogMelFrames(features,{infer:async()=>new Float32Array(1)},{labels:['sil','a']}),/labels.length/);
 await assert.rejects(()=>classifyLogMelFrames(features,{infer:async()=>new Float32Array(2)},{labels:['sil','a']}),/logits/);
});
test('rejects non-finite model logits and confidence threshold outside bounds',async()=>{
 const features=extractLogMelFeatures(pcm(800),{frameSize:400,hopSize:160,fftSize:512,nMels:20});
 await assert.rejects(()=>classifyLogMelFrames(features,{infer:async()=>new Float32Array(features.frameCount*2).fill(NaN)},{labels:['sil','a']}),/非有限/);
 await assert.rejects(()=>classifyLogMelFrames(features,{infer:async()=>new Float32Array(features.frameCount*2)},{labels:['sil','a'],confidenceThreshold:2}),/confidenceThreshold/);
});
