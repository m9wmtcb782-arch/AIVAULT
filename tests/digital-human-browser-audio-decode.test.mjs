import test from 'node:test';
import assert from 'node:assert/strict';
import { convertDecodedAudioToMonoPcm, decodeAudioBlobToMonoPcm } from '../digital-human/browser-audio-decode.mjs';

function audioBuffer({sampleRate=16000,channels=[new Float32Array(1600)],duration=channels[0].length/sampleRate}={}){
 return {sampleRate,numberOfChannels:channels.length,duration,getChannelData(index){return channels[index];}};
}
test('copies mono PCM when source and target sample rates match',()=>{
 const source=Float32Array.from([-.5,0,.5,1]);
 const result=convertDecodedAudioToMonoPcm(audioBuffer({channels:[source]}),{targetSampleRate:16000});
 assert.deepEqual([...result.pcm],[-.5,0,.5,1]);
 assert.equal(result.resampler,'DIRECT_COPY');
});
test('downmixes stereo to mono and resamples to target rate',()=>{
 const left=new Float32Array(4800).fill(.4),right=new Float32Array(4800).fill(-.2);
 const result=convertDecodedAudioToMonoPcm(audioBuffer({sampleRate:48000,channels:[left,right]}),{targetSampleRate:16000});
 assert.equal(result.pcm.length,1600);
 assert.ok(Math.abs(result.pcm[500]-.1)<.015);
 assert.equal(result.sourceChannels,2);
 assert.equal(result.resampler,'WINDOWED_SINC_CPU');
});
test('preserves approximate sine wave amplitude and frequency after resampling',()=>{
 const rate=48000,n=9600,frequency=440;
 const source=new Float32Array(n);
 for(let i=0;i<n;i++)source[i]=.6*Math.sin(2*Math.PI*frequency*i/rate);
 const result=convertDecodedAudioToMonoPcm(audioBuffer({sampleRate:rate,channels:[source]}),{targetSampleRate:16000});
 assert.equal(result.pcm.length,3200);
 const crossings=[];for(let i=1;i<result.pcm.length;i++)if(result.pcm[i-1]<=0&&result.pcm[i]>0)crossings.push(i);
 const estimated=(crossings.length-1)*16000/(crossings.at(-1)-crossings[0]);
 assert.ok(Math.abs(estimated-frequency)<5);
});
test('rejects excessive duration, unsupported channels and sample rates',()=>{
 assert.throws(()=>convertDecodedAudioToMonoPcm(audioBuffer({duration:301}),{targetSampleRate:16000}),/300 秒/);
 assert.throws(()=>convertDecodedAudioToMonoPcm(audioBuffer({channels:Array.from({length:9},()=>new Float32Array(100))}),{targetSampleRate:16000}),/聲道數/);
 assert.throws(()=>convertDecodedAudioToMonoPcm(audioBuffer({sampleRate:4000}),{targetSampleRate:16000}),/來源取樣率/);
});
test('rejects malformed source samples and invalid target sample rate',()=>{
 const bad=new Float32Array([0,Number.NaN]);
 assert.throws(()=>convertDecodedAudioToMonoPcm(audioBuffer({channels:[bad]}),{targetSampleRate:16000}),/非有限/);
 assert.throws(()=>convertDecodedAudioToMonoPcm(audioBuffer(),{targetSampleRate:1000}),/目標取樣率/);
});
test('decodes a Blob-like input locally and always closes AudioContext',async()=>{
 let closed=false;
 const Factory=class{
  constructor(){this.state='running';}
  async decodeAudioData(){return audioBuffer();}
  async close(){closed=true;this.state='closed';}
 };
 const blob={size:12,async arrayBuffer(){return new ArrayBuffer(12);}};
 const result=await decodeAudioBlobToMonoPcm(blob,{AudioContextFactory:Factory,targetSampleRate:16000});
 assert.equal(result.decodeEngine,'WEB_AUDIO_DECODE_AUDIO_DATA');
 assert.equal(result.audioPersisted,false);
 assert.equal(result.pcm.length,1600);
 assert.equal(closed,true);
});
test('rejects oversize blob and unsupported browser decoder',async()=>{
 await assert.rejects(()=>decodeAudioBlobToMonoPcm({size:50*1024*1024,arrayBuffer:async()=>new ArrayBuffer(0)},{AudioContextFactory:class{}}),/40 MB/);
 await assert.rejects(()=>decodeAudioBlobToMonoPcm({size:1,arrayBuffer:async()=>new ArrayBuffer(1)},{AudioContextFactory:null}),/Web Audio/);
});
