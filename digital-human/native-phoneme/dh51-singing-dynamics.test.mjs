import test from "node:test";
import assert from "node:assert/strict";
import {analyzeSingingSegment,suggestSingingPhoneBoundaries,analyzeSingingTimeline} from "./dh51-singing-dynamics.mjs";
function makeFeatures({durationMs=1200,rateHz=0,extentCents=0,transitions=false}={}){
 const frames=[];
 for(let t=10;t<=durationMs;t+=10){
  const phase=2*Math.PI*rateHz*t/1000;
  const f0Hz=220*Math.pow(2,(extentCents*Math.sin(phase))/1200);
  let rms=.25,flux=.01;
  if(transitions){rms=t<300?.08:t<700?.45:.12;flux=(Math.abs(t-300)<=5||Math.abs(t-700)<=5)?.8:.01;}
  frames.push({centerMs:t,rms,spectralFlux:flux,f0Hz,f0Confidence:.96,voiced:true});
 }
 return {durationMs,frames};
}
test("detects sustained voiced note and estimates vibrato candidate",()=>{
 const features=makeFeatures({rateHz:5,extentCents:35});
 const result=analyzeSingingSegment(features,{id:"sustain-001",phone:"a",startMs:100,endMs:1100});
 assert.equal(result.sustain.candidate,true);
 assert.equal(result.vibrato.status,"VIBRATO_CANDIDATE");
 assert.ok(Math.abs(result.vibrato.rateHz-5)<.4);
 assert.ok(result.vibrato.extentPeakToPeakCents>20);
 assert.equal(result.accepted,false);
});
test("does not claim vibrato for stable flat pitch",()=>{
 const result=analyzeSingingSegment(makeFeatures(),{startMs:100,endMs:1100});
 assert.notEqual(result.vibrato.status,"VIBRATO_CANDIDATE");
 assert.equal(result.vibrato.rateHz,null);
});
test("requires enough voiced coverage for sustained-note candidate",()=>{
 const features=makeFeatures();
 features.frames=features.frames.map((f,i)=>({...f,voiced:i%3===0}));
 const result=analyzeSingingSegment(features,{startMs:100,endMs:1100});
 assert.equal(result.sustain.candidate,false);
});
test("suggests feature transitions but never auto-accepts boundaries",()=>{
 const result=suggestSingingPhoneBoundaries(makeFeatures({transitions:true}),{id:"phone-1",startMs:300,endMs:700},{searchWindowMs:80});
 assert.equal(result.accepted,false);
 assert.ok(Math.abs(result.suggestion.startMs-300)<=20);
 assert.ok(Math.abs(result.suggestion.endMs-700)<=20);
});
test("timeline returns separate dynamics and boundary review outputs",()=>{
 const result=analyzeSingingTimeline(makeFeatures({rateHz:5,extentCents:30}),[{id:"a",phone:"a",startMs:100,endMs:1100}]);
 assert.equal(result.segmentCount,1);assert.equal(result.modelInference,false);assert.equal(result.acceptedAutomatically,false);
 assert.equal(result.dynamics.length,1);assert.equal(result.boundaries.length,1);
});
test("rejects invalid feature frames and segment ranges",()=>{
 assert.throws(()=>analyzeSingingSegment({durationMs:100,frames:[]},{startMs:0,endMs:50}),/FEATURES_REQUIRED/);
 assert.throws(()=>analyzeSingingSegment(makeFeatures(),{startMs:1000,endMs:500}),/SEGMENT_RANGE_INVALID/);
 assert.throws(()=>suggestSingingPhoneBoundaries(makeFeatures(),{startMs:0,endMs:100},{searchWindowMs:10}),/SEARCH_WINDOW_INVALID/);
});

test("bounds feature timelines and rejects duplicate timestamps",()=>{
 const duplicate=makeFeatures();
 duplicate.frames[5]={...duplicate.frames[5],centerMs:duplicate.frames[4].centerMs};
 assert.throws(()=>analyzeSingingSegment(duplicate,{startMs:100,endMs:500}),/FEATURE_FRAME_INVALID/);
 assert.throws(()=>analyzeSingingSegment(makeFeatures({durationMs:600001}),{startMs:100,endMs:500}),/FEATURES_REQUIRED/);
});
test("rejects overlapping or unsorted timeline segments and invalid options",()=>{
 const features=makeFeatures();
 assert.throws(()=>analyzeSingingTimeline(features,[
  {startMs:100,endMs:600},{startMs:500,endMs:900}
 ]),/SEGMENTS_OVERLAP_OR_UNSORTED/);
 assert.throws(()=>analyzeSingingSegment(features,{startMs:100,endMs:500},null),/OPTIONS_INVALID/);
});
