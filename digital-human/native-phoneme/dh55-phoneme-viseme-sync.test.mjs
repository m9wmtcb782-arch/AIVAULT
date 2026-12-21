import test from "node:test";
import assert from "node:assert/strict";
import {createDH55PhonemeVisemeTimeline} from "./dh55-phoneme-viseme-sync.mjs";
const sha="b".repeat(64);
const base=()=>({durationMs:1000,frameRate:30,sourceAudioSha256:sha,
 phoneSegments:[
  {phone:"a",status:"resolved",startMs:0,endMs:350,meanScore:.94},
  {phone:"i",status:"resolved",startMs:350,endMs:700,meanScore:.91},
  {phone:null,status:"unresolved",startMs:700,endMs:900,meanScore:.2}
 ],
 singingTimeline:{durationMs:1000,events:[
  {id:"pitch-1",startMs:0,endMs:500,eventType:"SUSTAINED_PITCH_CANDIDATE",medianF0Hz:220},
  {id:"pitch-2",startMs:500,endMs:900,eventType:"VIBRATO_CANDIDATE",medianF0Hz:224}
 ]},
 visemeMap:{a:"open",i:"wide"}});
test("creates frame-rate viseme timeline with pitch event overlays",()=>{
 const result=createDH55PhonemeVisemeTimeline(base());
 assert.equal(result.frameCount,30);assert.equal(result.frames[0].viseme,"open");
 assert.equal(result.frames[12].viseme,"wide");assert.equal(result.frames[22].phonemeStatus,"unresolved");
 assert.equal(result.frames[22].viseme,null);assert.equal(result.frames[22].pitchEventType,"VIBRATO_CANDIDATE");
 assert.equal(result.summary.mappedVisemes,2);assert.equal(result.summary.unresolvedPhones,1);
 assert.equal(result.automaticBoundaryCorrection,false);
});
test("preserves exact supplied phone boundaries and marks inherited alignment for review",()=>{
 const input=base(),result=createDH55PhonemeVisemeTimeline(input);
 assert.equal(result.phonemes[0].startMs,0);assert.equal(result.phonemes[0].endMs,350);
 assert.equal(result.phonemes[0].pitchEvents[0].overlapMs,350);
 assert.equal(result.alignmentStatus,"INHERITED_ALIGNMENT_REQUIRES_REVIEW");
});
test("reports resolved phone without mapping as unmapped rather than inventing a viseme",()=>{
 const input=base();delete input.visemeMap.a;
 const result=createDH55PhonemeVisemeTimeline(input);
 assert.equal(result.phonemes[0].mappingStatus,"unmapped");assert.equal(result.frames[0].viseme,null);
});
test("rejects overlapping or out-of-range phone segments",()=>{
 const input=base();input.phoneSegments[1].startMs=300;
 assert.throws(()=>createDH55PhonemeVisemeTimeline(input),/PHONE_SEGMENT_RANGE_INVALID/);
 const out=base();out.phoneSegments[2].endMs=1100;
 assert.throws(()=>createDH55PhonemeVisemeTimeline(out),/PHONE_SEGMENT_RANGE_INVALID/);
});
test("rejects invalid source hash, frame rate and missing maps",()=>{
 const a=base();a.sourceAudioSha256="bad";
 assert.throws(()=>createDH55PhonemeVisemeTimeline(a),/SHA256_REQUIRED/);
 const b=base();b.frameRate=120;
 assert.throws(()=>createDH55PhonemeVisemeTimeline(b),/FRAME_RATE_INVALID/);
 const c=base();c.visemeMap=null;
 assert.throws(()=>createDH55PhonemeVisemeTimeline(c),/VISEME_MAP_REQUIRED/);
});

test("rejects overlapping pitch events instead of dropping frame overlays",()=>{
 const input=base();input.singingTimeline.events[1].startMs=400;
 assert.throws(()=>createDH55PhonemeVisemeTimeline(input),/PITCH_EVENT_RANGE_INVALID/);
});