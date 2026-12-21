import test from "node:test";
import assert from "node:assert/strict";
import {analyzeDH54SingingContour} from "./dh54-singing-contour-timeline.mjs";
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
test("classifies stable long pitch as sustained candidate",()=>{
 const result=analyzeDH54SingingContour(frames());
 assert.ok(result.events.length>=1);
 assert.equal(result.events[0].eventType,"SUSTAINED_PITCH_CANDIDATE");
 assert.equal(result.modelInference,false);
});
test("identifies a periodic vibrato candidate",()=>{
 const result=analyzeDH54SingingContour(frames({mode:"vibrato"}));
 assert.ok(result.events.some(e=>e.eventType==="VIBRATO_CANDIDATE"));
});
test("identifies a gradual pitch glide candidate",()=>{
 const result=analyzeDH54SingingContour(frames({mode:"glide"}));
 assert.ok(result.events.some(e=>e.eventType==="PITCH_GLIDE_CANDIDATE"),JSON.stringify(result.events.map(e=>({type:e.eventType,range:e.pitchRangeSemitones,slope:e.slopeSemitonesPerSecond,duration:e.durationMs}))));
});
test("splits large pitch jumps into separate contour events",()=>{
 const result=analyzeDH54SingingContour(frames({mode:"step"}));
 assert.ok(result.events.length>=2);
 for(let i=1;i<result.events.length;i++)assert.ok(result.events[i].startMs>=result.events[i-1].endMs);
});
test("separates long unvoiced gaps into different phrases",()=>{
 const result=analyzeDH54SingingContour(frames({gap:true}));
 assert.ok(result.events.length>=2);
 assert.ok(result.gaps.length>=1);
});
test("rejects invalid F0 and configuration",()=>{
 const a=frames();a.frames[2].f0Hz=0;
 assert.throws(()=>analyzeDH54SingingContour(a),/F0_FRAME_INVALID/);
 assert.throws(()=>analyzeDH54SingingContour(frames(),{pitchJumpSemitones:0}),/OPTIONS_INVALID/);
});

test("rejects duplicate frame times, oversized timelines and invalid hop sizes",()=>{
 const duplicate=frames();duplicate.frames[1].centerMs=duplicate.frames[0].centerMs;
 assert.throws(()=>analyzeDH54SingingContour(duplicate),/FRAME_INVALID/);
 const tooLong=frames();tooLong.durationMs=600001;
 assert.throws(()=>analyzeDH54SingingContour(tooLong),/ANALYSIS_REQUIRED/);
 const badHop=frames();badHop.hopMs=0;
 assert.throws(()=>analyzeDH54SingingContour(badHop),/HOP_MS_INVALID/);
});
test("rejects null or malformed contour options",()=>{
 assert.throws(()=>analyzeDH54SingingContour(frames(),null),/OPTIONS_INVALID/);
 assert.throws(()=>analyzeDH54SingingContour(frames(),{dynamics:null}),/DYNAMICS_OPTIONS_INVALID/);
});

test("preserves source audio hash from DH-53/DH-42 analysis",()=>{
 const analysis=frames();analysis.sourceAudioSha256="d".repeat(64);
 const result=analyzeDH54SingingContour(analysis);
 assert.equal(result.sourceAudioSha256,"d".repeat(64));
});
