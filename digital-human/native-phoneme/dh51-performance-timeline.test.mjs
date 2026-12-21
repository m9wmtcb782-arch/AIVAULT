import test from "node:test";
import assert from "node:assert/strict";
import { compileDH51PerformanceTimeline } from "./dh51-performance-timeline.mjs";

const hash="b".repeat(64);
function fixture(){
 return {schema:"aivault.dh50.rhythm-alignment.v1",sourceAudioSha256:hash,
  syllables:[
   {syllableId:"s1",text:"你",acousticStartMs:0,acousticEndMs:180,status:"SCHEDULED",beatMatch:"WITHIN_TOLERANCE",
    phoneEvents:[
     {phone:"n",expectedPhone:"n",viseme:"REST",visemeStatus:"MAPPED",startMs:0,endMs:60},
     {phone:"i",expectedPhone:"i",viseme:"OPEN",visemeStatus:"MAPPED",startMs:60,endMs:180}
    ]},
   {syllableId:"s2",text:"好",acousticStartMs:180,acousticEndMs:400,status:"SCHEDULED",beatMatch:"WITHIN_TOLERANCE",
    phoneEvents:[
     {phone:"h",expectedPhone:"h",viseme:"OPEN",visemeStatus:"MAPPED",startMs:180,endMs:240},
     {phone:"ao",expectedPhone:"ao",viseme:"ROUND",visemeStatus:"MAPPED",startMs:240,endMs:400}
    ]}
  ]};
}

test("compiles phone cues into ordered renderer-neutral viseme events",()=>{
 const r=compileDH51PerformanceTimeline(fixture());
 assert.equal(r.status,"COMPILED");
 assert.equal(r.eventCount,4);
 assert.deepEqual(r.tracks[0].events.map(e=>e.viseme),["REST","OPEN","OPEN","ROUND"]);
 assert.equal(r.tracks[0].events[2].startMs,180);
});

test("preserves source phone times and limits blend envelopes to cue duration",()=>{
 const f=fixture(),r=compileDH51PerformanceTimeline(f,{blendInMs:100,blendOutMs:100});
 const first=r.tracks[0].events[0];
 assert.equal(first.startMs,0);
 assert.equal(first.endMs,60);
 assert.equal(first.blendInMs,30);
 assert.equal(first.blendOutMs,30);
});

test("marks unresolved visemes and upstream review states without fabricating cues",()=>{
 const f=fixture();
 f.syllables[0].phoneEvents[0].viseme="UNMAPPED";
 f.syllables[0].phoneEvents[0].visemeStatus="REQUIRES_MAPPING";
 f.syllables[1].status="REQUIRES_REVIEW";
 const r=compileDH51PerformanceTimeline(f);
 assert.equal(r.unmappedCount,1);
 assert.equal(r.reviewCount,1);
 assert.equal(r.status,"REQUIRES_REVIEW");
 assert.equal(r.tracks[0].events[0].viseme,"UNMAPPED");
});

test("retains stable source hash and explicit non-renderer status",()=>{
 const r=compileDH51PerformanceTimeline(fixture());
 assert.equal(r.sourceAudioSha256,hash);
 assert.equal(r.rendererStatus,"NOT_CONNECTED");
 assert.match(r.limitations.join(" "),/does not modify GLB morph targets/);
});

test("rejects malformed source hashes and overlapping phone intervals",()=>{
 const f=fixture();
 assert.throws(()=>compileDH51PerformanceTimeline(f,{sourceAudioSha256:"bad"}),/SHA256_INVALID/);
 const overlap=fixture();overlap.syllables[0].phoneEvents[1].startMs=40;
 assert.throws(()=>compileDH51PerformanceTimeline(overlap),/PHONE_EVENT_INVALID/);
});

test("rejects invalid blend values and preserves empty timelines",()=>{
 const f=fixture();
 assert.throws(()=>compileDH51PerformanceTimeline(f,{blendInMs:500}),/BLEND_DURATION_INVALID/);
 const empty={schema:"aivault.dh50.rhythm-alignment.v1",syllables:[]};
 const r=compileDH51PerformanceTimeline(empty);
 assert.equal(r.eventCount,0);
 assert.equal(r.durationMs,0);
});
