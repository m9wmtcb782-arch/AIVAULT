import test from "node:test";
import assert from "node:assert/strict";
import {analyzeAudioChunks} from "./dh44-chunked-analysis-core.mjs";
function tone({seconds=5,sampleRate=16000,channels=1,hz=220}={}){
 const length=Math.floor(seconds*sampleRate);
 return Array.from({length:channels},(_,c)=>Float32Array.from({length},(_,i)=>.3*Math.sin(2*Math.PI*hz*i/sampleRate)+c*.01));
}
test("multi-chunk analysis has ordered frame centers and progress",async()=>{
 const progress=[];
 const r=await analyzeAudioChunks({channels:tone(),sampleRate:16000,chunkSeconds:1},{onProgress:p=>progress.push(p),yieldControl:async()=>{}});
 assert.equal(r.summary.chunks,5);
 assert.ok(r.timing.frames.length>490);
 assert.ok(r.spectrum.frames.length>240);
 const c=r.spectrum.frames.map(x=>x.centerMs);
 for(let i=1;i<c.length;i++)assert.equal(Number((c[i]-c[i-1]).toFixed(6)),20);
 const tc=r.timing.frames.map(x=>x.centerMs);
 for(let i=1;i<tc.length;i++)assert.equal(Number((tc[i]-tc[i-1]).toFixed(6)),10);
 assert.equal(progress.length,5);
 assert.equal(progress.at(-1).progress,100);
 assert.equal(r.modelInference,false);
 assert.equal(r.uploaded,false);
});
test("suggestions stay review-only and overlaps are detected",async()=>{
 const r=await analyzeAudioChunks({channels:tone({seconds:2}),sampleRate:16000,segments:[{id:"a",startMs:300,endMs:700},{id:"b",startMs:650,endMs:900}]},{yieldControl:async()=>{}});
 assert.equal(r.timeline.suggestions.length,2);
 assert.ok(r.timeline.suggestions.every(x=>x.accepted===false));
 assert.equal(r.timeline.overlaps.length,1);
});
test("cancellation is observed between chunks",async()=>{
 let yields=0;
 await assert.rejects(()=>analyzeAudioChunks({channels:tone(),sampleRate:16000,chunkSeconds:1},{isCancelled:()=>yields>=1,yieldControl:async()=>{yields++}}),{name:"AbortError"});
 assert.equal(yields,1);
});
test("hard duration and channel limits cannot be raised",async()=>{
 await assert.rejects(()=>analyzeAudioChunks({channels:tone({seconds:2}),sampleRate:16000,maxDurationMs:30000}),/MAX_DURATION_LIMIT_EXCEEDED/);
 await assert.rejects(()=>analyzeAudioChunks({channels:tone({seconds:1,channels:9}),sampleRate:16000}),/CHANNELS_INVALID/);
});
test("mismatched channel lengths are rejected",async()=>{
 const c=tone({seconds:1});
 c.push(new Float32Array(10));
 await assert.rejects(()=>analyzeAudioChunks({channels:c,sampleRate:16000}),/CHANNEL_DATA_INVALID/);
});
test("supports high-rate PCM with adaptive FFT sizing",async()=>{
 const r=await analyzeAudioChunks({channels:tone({seconds:.5,sampleRate:192000}),sampleRate:192000,chunkSeconds:.25},{yieldControl:async()=>{}});
 assert.equal(r.spectrum.nfft,8192);
 assert.ok(r.spectrum.frames.length>20);
 const c=r.spectrum.frames.map(x=>x.centerMs);
 for(let i=1;i<c.length;i++)assert.equal(Number((c[i]-c[i-1]).toFixed(6)),20);
});

test("attaches a bounded beat timeline and handles short clips",async()=>{
 const normal=await analyzeAudioChunks({channels:tone({seconds:2}),sampleRate:16000},{yieldControl:async()=>{}});
 assert.ok(normal.beatTimeline);
 assert.equal(normal.beatTimeline.modelInference,false);
 const short=await analyzeAudioChunks({channels:tone({seconds:.1}),sampleRate:16000},{yieldControl:async()=>{}});
 assert.equal(short.beatTimeline.tempo.status,"insufficient_data");
 assert.equal(short.beatTimeline.tempo.bpm,null);
});
