import test from "node:test";
import assert from "node:assert/strict";
import {createDH54SingingTimeline} from "./dh54-singing-timeline-fusion.mjs";
function features(){
 const durationMs=1000,frames=[];
 for(let i=0;i<100;i++){
  const centerMs=i*10+12.5;
  frames.push({centerMs,rms:.2,spectralFlux:i===49?.8:.01,
   f0Hz:220+8*Math.sin(2*Math.PI*5*centerMs/1000),f0Confidence:.96,voiced:true});
 }
 return {durationMs,frames};
}
const phones=[
 {phone:"ni3",status:"resolved",startMs:0,endMs:500,meanScore:.93},
 {phone:"hao3",status:"resolved",startMs:500,endMs:1000,meanScore:.91}
];
test("fuses phone segments with DH51 pitch, sustain, vibrato and boundary review",()=>{
 const result=createDH54SingingTimeline({features:features(),phoneSegments:phones});
 assert.equal(result.method,"DH54_PHONE_PROSODY_NOTE_TIMELINE_FUSION");
 assert.equal(result.phoneCount,2);assert.equal(result.phones[0].phone,"ni3");
 assert.equal(result.phones[0].prosody.pitch.voicedFrames,49);
 assert.equal(result.phones[0].prosody.sustain.candidate,true);
 assert.equal(result.acceptedAutomatically,false);
 assert.equal(result.notesInferred,false);
});
test("links caller-supplied note events without claiming automatic transcription",()=>{
 const result=createDH54SingingTimeline({features:features(),phoneSegments:phones,
  noteEvents:[{id:"n1",startMs:200,endMs:700,midi:57,source:"TEST_FIXTURE"}]});
 assert.equal(result.noteEventCount,1);
 assert.equal(result.phones[0].noteEvents[0].id,"n1");
 assert.equal(result.phones[1].noteEvents[0].overlapMs,200);
 assert.equal(result.notesInferred,false);
});
test("attaches CTC beam candidates but explicitly leaves timestamps unaligned",()=>{
 const logits=[[0,5,0],[0,5,0],[5,0,0],[0,0,5]];
 const result=createDH54SingingTimeline({features:features(),phoneSegments:phones,ctcLogits:logits},
  {ctcLabels:["blank","ni3","hao3"],blankIndex:0,beamWidth:4,topK:2});
 assert.ok(result.ctcCandidates.length>0);
 assert.equal(result.ctcCandidates[0].status,"SEQUENCE_CANDIDATE_NOT_TIME_ALIGNED");
 assert.equal(result.ctcCandidates[0].timestampAlignment,null);
 assert.equal(result.ctcForcedAlignment,false);
});
test("preserves unresolved phone intervals for human review",()=>{
 const input=[{phone:null,status:"unresolved",startMs:0,endMs:300},{phone:"hao3",status:"resolved",startMs:300,endMs:1000}];
 const result=createDH54SingingTimeline({features:features(),phoneSegments:input});
 assert.equal(result.summary.unresolvedPhones,1);
 assert.equal(result.phones[0].phone,null);
});
test("rejects invalid phone ranges, notes and missing CTC labels",()=>{
 assert.throws(()=>createDH54SingingTimeline({features:features(),phoneSegments:[{phone:"x",startMs:500,endMs:400}]}),/PHONE_SEGMENT_INVALID/);
 assert.throws(()=>createDH54SingingTimeline({features:features(),phoneSegments:phones,noteEvents:[{startMs:100,endMs:50}]}),/NOTE_EVENT_INVALID/);
 assert.throws(()=>createDH54SingingTimeline({features:features(),phoneSegments:phones,ctcLogits:[[0,1],[1,0]]},{ctcLabels:["blank"]}),/labels length/);
});
test("requires timestamped DH42 feature frames",()=>{
 assert.throws(()=>createDH54SingingTimeline({features:{durationMs:1000,frames:[]},phoneSegments:phones}),/SPECTRUM_FEATURES_REQUIRED/);
});
