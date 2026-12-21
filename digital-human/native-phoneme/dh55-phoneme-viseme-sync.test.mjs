import test from "node:test";
import assert from "node:assert/strict";
import {createDH55PhonemeVisemeTimeline} from "./dh55-phoneme-viseme-sync.mjs";
import {analyzeDH54SingingContour} from "./dh54-singing-contour-timeline.mjs";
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

test("rejects mismatched singing duration/hash and overlapping pitch events",()=>{
 const duration=base();duration.singingTimeline.durationMs=900;
 assert.throws(()=>createDH55PhonemeVisemeTimeline(duration),/TIMELINE_DURATION_MISMATCH/);
 const hash=base();hash.singingTimeline.sourceAudioSha256="c".repeat(64);
 assert.throws(()=>createDH55PhonemeVisemeTimeline(hash),/SOURCE_AUDIO_HASH_MISMATCH/);
 const overlap=base();overlap.singingTimeline.events[1].startMs=400;
 assert.throws(()=>createDH55PhonemeVisemeTimeline(overlap),/PITCH_EVENT_RANGE_INVALID/);
});
test("bounds timeline, viseme map and score inputs",()=>{
 const long=base();long.durationMs=600001;long.singingTimeline.durationMs=600001;
 assert.throws(()=>createDH55PhonemeVisemeTimeline(long),/DURATION_INVALID/);
 const score=base();score.phoneSegments[0].meanScore=1.1;
 assert.throws(()=>createDH55PhonemeVisemeTimeline(score),/PHONE_SCORE_INVALID/);
 const many=base();many.visemeMap=Object.fromEntries(Array.from({length:513},(_,i)=>["p"+i,"v"+i]));
 assert.throws(()=>createDH55PhonemeVisemeTimeline(many),/VISEME_MAP_LIMIT_EXCEEDED/);
});
test("rejects null and excessive phone/event arrays",()=>{
 assert.throws(()=>createDH55PhonemeVisemeTimeline(null),/PHONE_SEGMENTS_REQUIRED/);
 const phones=base();phones.phoneSegments=Array(50001).fill(null);
 assert.throws(()=>createDH55PhonemeVisemeTimeline(phones),/PHONE_SEGMENTS_REQUIRED/);
 const events=base();events.singingTimeline.events=Array(50001).fill(null);
 assert.throws(()=>createDH55PhonemeVisemeTimeline(events),/SINGING_TIMELINE_REQUIRED/);
});

test("accepts DH-47 forced-alignment segments without explicit status",()=>{
 const input=base();
 delete input.phoneSegments[0].status;
 input.phoneSegments[0].char="你";input.phoneSegments[0].pinyin="ni3";input.phoneSegments[0].tone=3;input.phoneSegments[0].tokenIndex=0;
 input.phoneSegments[1].status="aligned";
 const result=createDH55PhonemeVisemeTimeline(input);
 assert.equal(result.phonemes[0].status,"resolved");
 assert.equal(result.phonemes[0].viseme,"open");
 assert.equal(result.phonemes[0].char,"你");
 assert.equal(result.phonemes[0].tone,3);
 assert.equal(result.phonemes[1].status,"resolved");
});

test("integrates DH-54 pitch contour output with DH-47 phone segments",()=>{
 const analysis={durationMs:1000,sampleRate:16000,frameMs:25,hopMs:10,sourceAudioSha256:sha,
  frames:Array.from({length:98},(_,i)=>({startMs:i*10,centerMs:i*10+12.5,rms:.2,spectralFlux:.01,
   f0Hz:220,f0Confidence:.95,voiced:true}))};
 const singingTimeline=analyzeDH54SingingContour(analysis);
 const input=base();input.singingTimeline=singingTimeline;
 const result=createDH55PhonemeVisemeTimeline(input);
 assert.equal(result.sourceAudioSha256,sha);
 assert.ok(result.phonemes[0].pitchEvents.length>0);
 assert.ok(result.frames.some(frame=>frame.pitchEventType!==null));
});
