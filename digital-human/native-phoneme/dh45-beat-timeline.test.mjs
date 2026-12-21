import test from "node:test";
import assert from "node:assert/strict";
import {analyzeBeatTimeline} from "./dh45-beat-timeline.mjs";
function pulseSpectrum({durationMs=12000,hopMs=20,beatMs=500,offsetMs=100}={}){
 const frames=[];
 for(let t=0;t<durationMs;t+=hopMs){
  const phase=((t-offsetMs)%beatMs+beatMs)%beatMs;
  const d=Math.min(phase,beatMs-phase);
  const flux=d<=hopMs?1:0.01;
  frames.push({centerMs:t,spectralFlux:flux});
 }
 return {durationMs,hopMs,frames};
}
test("estimates tempo from a synthetic periodic onset train",()=>{
 const r=analyzeBeatTimeline(pulseSpectrum());
 assert.ok(Math.abs(r.tempo.bpm-120)<=1);
 assert.ok(r.tempo.confidence>.5);
 assert.ok(r.beats.length>15);
 assert.equal(r.meter.status,"not_inferred");
 assert.equal(r.modelInference,false);
});
test("keeps low-energy material explicitly low confidence",()=>{
 const s=pulseSpectrum();
 s.frames=s.frames.map(f=>({...f,spectralFlux:0}));
 const r=analyzeBeatTimeline(s);
 assert.equal(r.tempo.bpm,null);
 assert.equal(r.tempo.status,"low_confidence");
 assert.equal(r.beats.length,0);
});
test("returns alternative tempo candidates for half/double-time review",()=>{
 const r=analyzeBeatTimeline(pulseSpectrum({beatMs:1000}),{minBpm:50,maxBpm:180});
 assert.ok(r.tempo.candidates.length>0);
 assert.ok(r.tempo.candidates.every(c=>c.bpm>=50&&c.bpm<=180));
});
test("returns an explicit insufficient-data result for very short clips",()=>{
 for(const count of [0,1,7]){
  const r=analyzeBeatTimeline({durationMs:count*20,hopMs:20,frames:Array.from({length:count},(_,i)=>({centerMs:i*20,spectralFlux:0}))});
  assert.equal(r.tempo.status,"insufficient_data");
  assert.equal(r.tempo.bpm,null);
  assert.deepEqual(r.beats,[]);
 }
});
test("rejects malformed frames and invalid bpm bounds",()=>{
 const s=pulseSpectrum();
 s.frames[2].centerMs=s.frames[1].centerMs;
 assert.throws(()=>analyzeBeatTimeline(s),/SPECTRUM_FRAME_INVALID/);
 assert.throws(()=>analyzeBeatTimeline(pulseSpectrum(),{minBpm:20}),/BPM_RANGE_INVALID/);
});
