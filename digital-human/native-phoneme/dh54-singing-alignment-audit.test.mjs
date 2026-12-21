import test from "node:test";
import assert from "node:assert/strict";
import { auditDH54SingingAlignment, DH54_SCHEMA } from "./dh54-singing-alignment-audit.mjs";

const hash = "a".repeat(64);
function fixtures() {
  const alignment = {schema:"aivault.dh47.forced-alignment.v1",sourceAudioSha256:hash,segments:[
    {phone:"ㄋ",startMs:100,endMs:300,text:"你"},
    {phone:"ㄧ",startMs:300,endMs:500,text:"你"}
  ]};
  const frames = Array.from({length:60},(_,i)=>({
    centerMs:50+i*10, voiced:true, f0Hz:220, f0Confidence:0.9
  }));
  const singing = {schema:"aivault.dh49.native-singing-analysis.v1",sourceAudioSha256:hash,
    sampleRate:16000,frameMs:40,hopMs:10,frames,notes:[]};
  return {alignment,singing};
}

test("DH54 emits an evidence audit and preserves all supplied boundaries",()=>{
  const {alignment,singing}=fixtures();
  const result=auditDH54SingingAlignment(alignment,singing);
  assert.equal(result.schema,DH54_SCHEMA);
  assert.equal(result.segmentCount,2);
  assert.equal(result.segments[0].startMs,100);
  assert.equal(result.segments[0].endMs,300);
  assert.equal(result.boundaryPolicy,"ORIGINAL_DH47_START_END_TIMESTAMPS_ARE_PRESERVED; NO_AUTOMATIC_BOUNDARY_MOVEMENT");
});
test("stable voiced evidence is labelled as consistency, not proof",()=>{
  const {alignment,singing}=fixtures();
  const result=auditDH54SingingAlignment(alignment,singing);
  assert.equal(result.segments[0].audit.status,"EVIDENCE_CONSISTENT_NOT_PROOF_OF_ALIGNMENT");
});
test("low voiced coverage is diagnostic and does not misclassify unvoiced consonants",()=>{
  const {alignment,singing}=fixtures();
  singing.frames=singing.frames.map(f=>({...f,voiced:false,f0Hz:null}));
  const result=auditDH54SingingAlignment(alignment,singing);
  assert.equal(result.segments[0].audit.voicedCoverageRatio,0);
  assert.equal(result.segments[0].audit.status,"EVIDENCE_CONSISTENT_NOT_PROOF_OF_ALIGNMENT");
});
test("pitch discontinuity is a review cue, not an automatic correction",()=>{
  const {alignment,singing}=fixtures();
  singing.frames=singing.frames.map(f=>({...f,f0Hz:f.centerMs<300?220:440}));
  const result=auditDH54SingingAlignment(alignment,singing);
  assert.ok(result.segments[0].audit.reviewReasons.includes("END_BOUNDARY_PITCH_DISCONTINUITY"));
  assert.equal(result.segments[0].endMs,300);
});
test("crossing note events are recorded as review cues",()=>{
  const {alignment,singing}=fixtures();
  singing.notes=[{startMs:250,endMs:350,midi:60,frequencyHz:261.63}];
  const result=auditDH54SingingAlignment(alignment,singing);
  assert.equal(result.segments[0].audit.crossingNoteEventCount,1);
  assert.ok(result.segments[0].audit.reviewReasons.includes("NOTE_EVENT_CROSSES_PHONE_BOUNDARY"));
});
test("mismatched source audio hashes are rejected",()=>{
  const {alignment,singing}=fixtures();
  singing.sourceAudioSha256="b".repeat(64);
  assert.throws(()=>auditDH54SingingAlignment(alignment,singing),{code:"DH54_SOURCE_AUDIO_HASH_MISMATCH"});
});
test("invalid non-monotonic frame times are rejected",()=>{
  const {alignment,singing}=fixtures();
  singing.frames[2].centerMs=singing.frames[1].centerMs;
  assert.throws(()=>auditDH54SingingAlignment(alignment,singing),{code:"DH54_FRAME_TIME_INVALID_2"});
});
test("invalid boundary window is rejected",()=>{
  const {alignment,singing}=fixtures();
  assert.throws(()=>auditDH54SingingAlignment(alignment,singing,{boundaryWindowMs:5}),{code:"DH54_BOUNDARY_WINDOW_INVALID"});
});

test("sparse boundary evidence is explicitly flagged for manual review",()=>{
  const {alignment,singing}=fixtures();
  singing.frames=singing.frames.filter(f=>f.centerMs<80||f.centerMs>520);
  const result=auditDH54SingingAlignment(alignment,singing,{boundaryWindowMs:20,minimumBoundaryFrames:4});
  assert.ok(result.segments[0].audit.reviewReasons.includes("INSUFFICIENT_START_BOUNDARY_FRAMES"));
});
