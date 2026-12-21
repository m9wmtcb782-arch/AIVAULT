import test from "node:test";
import assert from "node:assert/strict";
import {createDH62PhoneSegmentCandidates} from "./dh62-frame-to-phone-candidates.mjs";

const hash="a".repeat(64);
function frame(index,timestampMs,phone="a",tone=1,confidence=.9,status="predicted"){
 return {index,timestampMs,phone:status==="predicted"?phone:null,tone:status==="predicted"?tone:null,
  candidate:{phone,tone},confidence,status};
}
function inference(frames,durationMs=frames.length*10){
 return {schema:"aivault.dh52.audio-file-inference.v1",sourceAudioSha256:hash,
  durationMs,frameCount:frames.length,frames,
  unresolvedFrames:frames.filter(item=>item.status==="unresolved").length};
}

test("groups consecutive DH52 predictions and estimates boundaries at frame midpoints",()=>{
 const result=createDH62PhoneSegmentCandidates(inference([
  frame(0,5),frame(1,15),frame(2,25),frame(3,35,"i",2),frame(4,45,"i",2)
 ],50));
 assert.equal(result.segments.length,2);
 assert.deepEqual([result.segments[0].startMs,result.segments[0].endMs],[0,30]);
 assert.deepEqual([result.segments[1].startMs,result.segments[1].endMs],[30,50]);
 assert.equal(result.segments[0].candidatePhone,"a");
 assert.equal(result.segments[1].candidatePhone,"i");
});

test("never emits aligned phone/tone fields and always requires human review",()=>{
 const result=createDH62PhoneSegmentCandidates(inference([frame(0,5),frame(1,15)],20));
 for(const segment of result.segments){
  assert.equal(segment.status,"candidate");
  assert.equal(segment.reviewRequired,true);
  assert.equal(Object.hasOwn(segment,"phone"),false);
  assert.equal(Object.hasOwn(segment,"tone"),false);
 }
 assert.equal(result.autoAligned,false);
 assert.equal(result.automaticAlignment,false);
 assert.equal(result.humanReviewRequired,true);
});

test("retains low-confidence frame candidates without approving them",()=>{
 const result=createDH62PhoneSegmentCandidates(inference([
  frame(0,5,"a",1,.9,"predicted"),
  frame(1,15,"a",1,.4,"unresolved")
 ],20),{minConfidence:.65});
 assert.equal(result.segments.length,1);
 assert.equal(result.segments[0].candidatePhone,"a");
 assert.equal(result.segments[0].reviewState,"low_confidence_candidate");
 assert.equal(result.segments[0].unresolvedFrameCount,1);
});

test("marks frames without candidate labels as unknown candidates",()=>{
 const frames=[
  {index:0,timestampMs:5,phone:null,tone:null,candidate:{phone:null,tone:null},confidence:.2,status:"unresolved"},
  {index:1,timestampMs:15,phone:null,tone:null,candidate:{phone:null,tone:null},confidence:.1,status:"unresolved"}
 ];
 const result=createDH62PhoneSegmentCandidates(inference(frames,20));
 assert.equal(result.segments.length,1);
 assert.equal(result.segments[0].candidatePhone,null);
 assert.equal(result.segments[0].reviewState,"unknown_candidate");
});

test("marks isolated one-frame runs as short_run",()=>{
 const result=createDH62PhoneSegmentCandidates(inference([
  frame(0,5,"a",1),frame(1,15,"i",2),frame(2,25,"a",1)
 ],30),{minSegmentFrames:2});
 assert.equal(result.segments.length,3);
 assert.ok(result.segments.every(segment=>segment.reviewState==="short_run"));
});

test("splits runs across large timestamp gaps",()=>{
 const result=createDH62PhoneSegmentCandidates(inference([
  frame(0,5),frame(1,15),frame(2,60),frame(3,70)
 ],80),{maxFrameGapMs:25});
 assert.equal(result.segments.length,2);
 assert.deepEqual(result.segments.map(segment=>segment.frameCount),[2,2]);
});

test("summarizes predicted and unresolved frames separately",()=>{
 const result=createDH62PhoneSegmentCandidates(inference([
  frame(0,5,"a",1,.9,"predicted"),
  frame(1,15,"a",1,.4,"unresolved"),
  frame(2,25,"i",2,.8,"predicted"),
  frame(3,35,"i",2,.8,"predicted")
 ],40));
 assert.deepEqual(result.summary,{candidateSegmentCount:2,highConfidenceCandidates:1,
  lowConfidenceCandidates:1,unknownCandidates:0,predictedFrames:3,unresolvedFrames:1,meanFrameConfidence:.725});
});

test("rejects wrong schema, malformed source hash and duration",()=>{
 assert.throws(()=>createDH62PhoneSegmentCandidates({...inference([frame(0,5)]),schema:"wrong"}),{code:"DH62_DH52_INFERENCE_REQUIRED"});
 assert.throws(()=>createDH62PhoneSegmentCandidates({...inference([frame(0,5)]),sourceAudioSha256:"bad"}),{code:"DH62_SOURCE_AUDIO_SHA256_INVALID"});
 assert.throws(()=>createDH62PhoneSegmentCandidates({...inference([frame(0,5)]),durationMs:0}),{code:"DH62_DURATION_INVALID"});
});

test("rejects inconsistent frame count, ordering and confidence",()=>{
 assert.throws(()=>createDH62PhoneSegmentCandidates({...inference([frame(0,5)]),frameCount:2}),{code:"DH62_FRAME_COUNT_INVALID"});
 assert.throws(()=>createDH62PhoneSegmentCandidates(inference([frame(0,10),frame(1,5)],20)),{code:"DH62_FRAME_TIMESTAMP_INVALID"});
 const bad=frame(0,5);bad.confidence=1.2;
 assert.throws(()=>createDH62PhoneSegmentCandidates(inference([bad],10)),{code:"DH62_FRAME_CONFIDENCE_INVALID"});
});

test("validates options and keeps machine output explicitly non-production",()=>{
 assert.throws(()=>createDH62PhoneSegmentCandidates(inference([frame(0,5)]),{minConfidence:2}),{code:"DH62_MIN_CONFIDENCE_INVALID"});
 assert.throws(()=>createDH62PhoneSegmentCandidates(inference([frame(0,5)]),{minSegmentFrames:0}),{code:"DH62_MIN_SEGMENT_FRAMES_INVALID"});
 assert.throws(()=>createDH62PhoneSegmentCandidates(inference([frame(0,5)]),{maxFrameGapMs:501}),{code:"DH62_MAX_FRAME_GAP_INVALID"});
 const result=createDH62PhoneSegmentCandidates(inference([frame(0,5)]));
 assert.equal(result.transcriptGenerated,false);
 assert.equal(result.uploaded,false);
 assert.equal(result.persisted,false);
});

test("rejects malformed candidate labels and inconsistent unresolved counts",()=>{
 const badCandidate=frame(0,5);badCandidate.candidate="not-an-object";
 assert.throws(()=>createDH62PhoneSegmentCandidates(inference([badCandidate],10)),{code:"DH62_CANDIDATE_INVALID"});
 const badTone=frame(0,5);badTone.candidate.tone=9;
 assert.throws(()=>createDH62PhoneSegmentCandidates(inference([badTone],10)),{code:"DH62_CANDIDATE_TONE_INVALID"});
 const wrongCount={...inference([frame(0,5,"a",1,.2,"unresolved")],10),unresolvedFrames:0};
 assert.throws(()=>createDH62PhoneSegmentCandidates(wrongCount),{code:"DH62_UNRESOLVED_FRAME_COUNT_INVALID"});
});
