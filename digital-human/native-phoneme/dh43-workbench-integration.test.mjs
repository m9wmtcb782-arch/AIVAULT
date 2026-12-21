import test from "node:test";
import assert from "node:assert/strict";
import { mixAudioBufferToMono, analyzeWorkbenchAudio } from "./dh43-workbench-integration.mjs";

function makeBuffer({channels=1,sampleRate=16000,seconds=1,frequency=220}={}) {
  const length=Math.floor(sampleRate*seconds);
  const data=Array.from({length:channels},(_,c)=>Float32Array.from({length},(_,i)=>.35*Math.sin(2*Math.PI*frequency*i/sampleRate)+(c?.05:0)));
  return {numberOfChannels:channels,sampleRate,length,duration:length/sampleRate,getChannelData(index){return data[index]}};
}
test("mixes channels locally into a mono Float32Array",()=>{
 const mono=mixAudioBufferToMono(makeBuffer({channels:2}));
 assert.equal(mono.length,16000);assert.ok(mono.some(x=>Math.abs(x)>.1));
});
test("rejects malformed and empty audio buffers",()=>{
 assert.throws(()=>mixAudioBufferToMono(null),/AUDIO_BUFFER_REQUIRED/);
 assert.throws(()=>mixAudioBufferToMono(makeBuffer({seconds:0})),/AUDIO_BUFFER_EMPTY/);
});
test("integrates DH-41 timing and DH-42 spectrum into one result",()=>{
 const b=makeBuffer(),r=analyzeWorkbenchAudio(b,[{id:"a",startMs:100,endMs:300,text:"測",phone:"ts"}]);
 assert.equal(r.method,"DH41_DH42_WORKBENCH_PIPELINE");
 assert.ok(r.summary.timingFrames>0);assert.ok(r.summary.spectrumFrames>0);
 assert.equal(r.summary.melBins,40);assert.equal(r.modelInference,false);assert.equal(r.uploaded,false);
});
test("enforces mobile CPU duration guard and does not allow raising the hard cap",()=>{
 assert.throws(()=>analyzeWorkbenchAudio(makeBuffer({seconds:2}),[],{maxDurationMs:1000}),/AUDIO_DURATION_LIMIT_EXCEEDED/);
 assert.throws(()=>analyzeWorkbenchAudio(makeBuffer({seconds:21}),[],{maxDurationMs:30000}),/MAX_DURATION_LIMIT_EXCEEDED/);
});
test("rejects invalid channel count",()=>{
 assert.throws(()=>mixAudioBufferToMono(makeBuffer({channels:9})),/CHANNEL_COUNT_UNSUPPORTED/);
});

test("binds DH42 spectrum output to the local source audio hash",()=>{
 const hash="a".repeat(64);
 const result=analyzeWorkbenchAudio(makeBuffer(),[],{sourceAudioSha256:hash});
 assert.equal(result.spectrum.sourceAudioSha256,hash);
});
test("rejects malformed source audio hashes",()=>{
 assert.throws(()=>analyzeWorkbenchAudio(makeBuffer(),[],{sourceAudioSha256:"not-a-hash"}),/SOURCE_AUDIO_SHA256_INVALID/);
});
