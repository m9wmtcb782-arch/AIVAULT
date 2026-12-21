import test from "node:test";
import assert from "node:assert/strict";
import {analyzeDH54SingingContour} from "./dh54-singing-contour-timeline.mjs";
const sha="b".repeat(64);
function frames({mode="stable",durationMs=1200,gap=false}={}){
 const out=[];
 for(let t=0;t<durationMs-20;t+=10){
  let hz=220,voiced=true;
  if(mode==="vibrato")hz=220*Math.pow(2,(45*Math.sin(2*Math.PI*5*t/1000))/1200);
  if(mode==="glide")hz=220*Math.pow(2,(7*t/1000)/12);
  if(mode==="step"&&t>=600)hz=440;
  if(gap&&t>=500&&t<700)voiced=false;
  out.push({startMs:t,centerMs:t+12.5,rms:voiced?.2:0,spectralFlux:.01,f0Hz:voiced?hz:null,
   f0Confidence:voiced?.95:0,voiced});
 }
 return {schemaVersion:"1.0.0",method:"CPU_STFT_MEL_AUTOCORRELATION",sampleRate:16000,
  frameMs:25,hopMs:10,durationMs,frames:out};
}
const run=(options={})=>analyzeDH54SingingContour(frames(options),{sourceAudioSha256:sha,...options});
test("classifies stable long pitch as sustained candidate",()=>{
 const result=run();assert.ok(result.events.length>=1);
 assert.equal(result.events[0].eventType,"SUSTAINED_PITCH_CANDIDATE");
 assert.equal(result.modelInference,false);assert.equal(result.sourceAudioSha256,sha);
});
test("identifies a periodic vibrato candidate",()=>assert.ok(run({mode:"vibrato"}).events.some(e=>e.eventType==="VIBRATO_CANDIDATE")));
test("identifies a gradual pitch glide candidate",()=>assert.ok(run({mode:"glide"}).events.some(e=>e.eventType==="PITCH_GLIDE_CANDIDATE")));
test("splits large pitch jumps into separate contour events",()=>assert.ok(run({mode:"step"}).events.length>=2));
test("separates long unvoiced gaps into different phrases",()=>{
 const result=run({gap:true});assert.ok(result.events.length>=2);assert.ok(result.gaps.length>=1);
});
test("rejects invalid F0 and configuration",()=>{
 const a=frames();a.frames[2].f0Hz=0;
 assert.throws(()=>analyzeDH54SingingContour(a,{sourceAudioSha256:sha}),/F0_FRAME_INVALID/);
 assert.throws(()=>run({pitchJumpSemitones:0}),/OPTIONS_INVALID/);
});
test("requires a source-audio SHA256 for downstream provenance binding",()=>{
 assert.throws(()=>analyzeDH54SingingContour(frames()),/SOURCE_AUDIO_SHA256_REQUIRED/);
});

test("rejects duplicate or non-increasing acoustic frame timestamps",()=>{
 const a=frames();a.frames[2].centerMs=a.frames[1].centerMs;
 assert.throws(()=>analyzeDH54SingingContour(a),/FRAME_INVALID/);
});