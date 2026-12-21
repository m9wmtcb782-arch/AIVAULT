import test from "node:test";
import assert from "node:assert/strict";
import { analyzeDH49SyllableTimeline } from "./dh49-syllable-pitch-timeline.mjs";

const hash="a".repeat(64);
function fixture({labels=["n","i","h","ao"],f0=[200,210,220,240],conf=[.9,.9,.9,.9],duration=400}={}) {
 const segments=labels.map((label,i)=>({
  segmentIndex:i,type:"phone",label,startMs:i*80,endMs:(i+1)*80,durationMs:80,
  status:"DECODED"
 }));
 const frames=Array.from({length:16},(_,i)=>({
  centerMs:12.5+i*25,voiced:true,
  f0Hz:f0[i]??f0[Math.min(3,Math.floor(i/4))],
  f0Confidence:conf[Math.min(3,Math.floor(i/4))]
 }));
 return {
  sequence:{schema:"aivault.dh48.phone-sequence.v1",segments,sourceAudioSha256:hash},
  acoustic:{durationMs:duration,frames,sourceAudioSha256:hash},
  plan:[{syllableId:"s1",text:"你",tone:3,phones:["n","i"],nucleusPhones:["i"]},
        {syllableId:"s2",text:"好",tone:3,phones:["h","ao"],nucleusPhones:["ao"]}]
 };
}

test("groups phone segments into syllables using the explicit pronunciation plan",()=>{
 const f=fixture(),r=analyzeDH49SyllableTimeline(f.sequence,f.acoustic,f.plan);
 assert.equal(r.status,"ANALYZED");
 assert.deepEqual(r.syllables.map(s=>s.text),["你","好"]);
 assert.deepEqual(r.syllables.map(s=>s.lexicalTone),[3,3]);
 assert.equal(r.syllables[0].startMs,0);
 assert.equal(r.syllables[0].endMs,160);
});

test("keeps lexical tone separate from observed acoustic pitch contour",()=>{
 const f=fixture({f0:[180,190,205,220,240,260,260,260,250,240,230,220,210,200,190,180]});
 const r=analyzeDH49SyllableTimeline(f.sequence,f.acoustic,f.plan);
 assert.equal(r.syllables[0].lexicalTone,3);
 assert.equal(r.syllables[0].observedPitch.contour,"RISING");
 assert.match(r.toneInterpretation,/No lexical tone classification/);
});

test("reports sustained vowel nucleus duration without changing phone labels",()=>{
 const f=fixture();
 f.sequence.segments[1].durationMs=240;f.sequence.segments[1].endMs=240;
 f.sequence.segments[2].startMs=240;f.sequence.segments[2].endMs=320;
 f.sequence.segments[3].startMs=320;f.sequence.segments[3].endMs=400;
 f.acoustic.durationMs=400;
 const r=analyzeDH49SyllableTimeline(f.sequence,f.acoustic,f.plan,{sustainThresholdMs:180});
 assert.equal(r.syllables[0].nucleusDurationMs,240);
 assert.equal(r.syllables[0].sustainedNucleus,true);
});

test("retains syllable for review when predicted phones mismatch the plan",()=>{
 const f=fixture();f.sequence.segments[0].label="m";
 const r=analyzeDH49SyllableTimeline(f.sequence,f.acoustic,f.plan);
 assert.equal(r.syllables[0].status,"REQUIRES_REVIEW");
 assert.equal(r.syllables[0].reason,"PHONE_PLAN_MISMATCH");
});

test("reports missing F0 evidence instead of inventing pitch",()=>{
 const f=fixture({conf:[0,0,0,0]});
 const r=analyzeDH49SyllableTimeline(f.sequence,f.acoustic,f.plan);
 assert.equal(r.syllables[0].observedPitch.contour,"UNAVAILABLE");
 assert.equal(r.syllables[0].observedPitch.medianF0Hz,null);
});

test("preserves pause segments and flags unassigned phone predictions",()=>{
 const f=fixture();
 f.sequence.segments[2].startMs=190;f.sequence.segments[2].endMs=270;
 f.sequence.segments[3].startMs=270;f.sequence.segments[3].endMs=350;
 f.sequence.segments.splice(2,0,{segmentIndex:9,type:"pause",label:"sil",startMs:160,endMs:190,durationMs:30});
 f.sequence.segments.push({segmentIndex:10,type:"phone",label:"x",startMs:350,endMs:400,durationMs:50,status:"DECODED"});
 f.acoustic.durationMs=400;
 const r=analyzeDH49SyllableTimeline(f.sequence,f.acoustic,f.plan);
 assert.equal(r.pauses.length,1);
 assert.deepEqual(r.unassignedPhoneSegments,[10]);
 assert.equal(r.status,"REQUIRES_REVIEW");
});

test("validates rights-linked audio hash, plan and time metadata",()=>{
 const f=fixture();
 assert.throws(()=>analyzeDH49SyllableTimeline(f.sequence,f.acoustic,f.plan,{sourceAudioSha256:"bad"}),/SOURCE_AUDIO_SHA256_INVALID/);
 assert.throws(()=>analyzeDH49SyllableTimeline(f.sequence,f.acoustic,[{...f.plan[0],tone:9}]),/SYLLABLE_PLAN_INVALID/);
 const broken=structuredClone(f.sequence);broken.segments[1].startMs=20;
 assert.throws(()=>analyzeDH49SyllableTimeline(broken,f.acoustic,f.plan),/PHONE_SEGMENT_TIMELINE_INVALID/);
});
