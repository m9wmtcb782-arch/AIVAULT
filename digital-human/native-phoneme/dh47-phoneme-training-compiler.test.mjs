import test from "node:test";
import assert from "node:assert/strict";
import {compilePhonemeTrainingFrames} from "./dh47-phoneme-training-compiler.mjs";
function fixture({seconds=1,confidence=.95,rights=true,status="approved"}={}){
 const sampleRate=16000,length=seconds*sampleRate,pcm=Float32Array.from({length},(_,i)=>.25*Math.sin(2*Math.PI*220*i/sampleRate));
 const sha="b".repeat(64);
 const corpusSample={schemaVersion:"1.0.0",sampleId:"sample-001",audio:{sha256:sha,durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},rights:{basis:rights?"original_recording":"NOT_DECLARED",evidenceRef:rights?"consent-record-01":"",usageScope:rights?"local model training":"",consentConfirmed:rights},recording:{speakerId:"speaker-anon-01",mode:"singing"},transcript:{text:"你"},annotation:{status,provenance:{annotatorId:"annotator-01",reviewerId:"reviewer-01",annotatedOn:"2026-12-20",reviewedOn:"2026-12-21"},units:[{startMs:100,endMs:900,text:"你",phone:"n",tone:3,confidence}]}};
 return {pcm,sampleRate,audioSha256:sha,corpusSample,phoneInventory:["sil","n","i"]};
}
test("compiles approved rights-cleared annotations into log-Mel phone targets",()=>{const f=fixture(),r=compilePhonemeTrainingFrames(f);assert.ok(r.frames.length>0);assert.equal(r.featureSpec.type,"LOG_MEL");assert.equal(r.frames[0].target.phone,"n");assert.equal(r.frames[0].target.tone,3);assert.equal(r.modelTraining,false);assert.equal(r.audioUploaded,false)});
test("rejects absent rights or consent declarations",()=>{const f=fixture({rights:false});assert.throws(()=>compilePhonemeTrainingFrames(f),/RIGHTS_OR_CONSENT_NOT_CONFIRMED/)});
test("rejects unapproved annotations and missing reviewer provenance",()=>{const a=fixture({status:"needs_review"});assert.throws(()=>compilePhonemeTrainingFrames(a),/ANNOTATION_NOT_APPROVED/);const b=fixture();delete b.corpusSample.annotation.provenance.reviewerId;assert.throws(()=>compilePhonemeTrainingFrames(b),/REVIEWER_PROVENANCE_REQUIRED/)});
test("rejects audio hash, sample rate, duration and inventory mismatch",()=>{const a=fixture();a.audioSha256="c".repeat(64);assert.throws(()=>compilePhonemeTrainingFrames(a),/AUDIO_HASH_MISMATCH/);const b=fixture();b.sampleRate=22050;assert.throws(()=>compilePhonemeTrainingFrames(b),/AUDIO_DURATION_MISMATCH|SAMPLE_RATE_MISMATCH/);const c=fixture();c.phoneInventory=["sil","i"];assert.throws(()=>compilePhonemeTrainingFrames(c),/PHONE_NOT_IN_INVENTORY/)});
test("rejects a sample when all candidate frames are below the confidence threshold",()=>{const f=fixture({confidence:.4});assert.throws(()=>compilePhonemeTrainingFrames({...f,minAnnotationConfidence:.8}),/NO_ELIGIBLE_TRAINING_FRAMES/)});
test("rejects rights scopes that do not include model training and invalid dates",()=>{const a=fixture();a.corpusSample.rights.usageScope="transcription only";assert.throws(()=>compilePhonemeTrainingFrames(a),/RIGHTS_OR_CONSENT_NOT_CONFIRMED/);const b=fixture();b.corpusSample.annotation.provenance.annotatedOn="2026-02-31";assert.throws(()=>compilePhonemeTrainingFrames(b),/REVIEW_DATE_REQUIRED/) });
test("rejects PII-like speaker IDs and overlapping annotations",()=>{const a=fixture();a.corpusSample.recording.speakerId="speaker-email-01";assert.throws(()=>compilePhonemeTrainingFrames(a),/POTENTIAL_DIRECT_IDENTIFIER/);const b=fixture();b.corpusSample.annotation.units.push({...b.corpusSample.annotation.units[0],startMs:800,endMs:950});assert.throws(()=>compilePhonemeTrainingFrames(b),/ANNOTATION_TIME_INVALID/)});

test("assigns an exact adjacent-interval boundary to only the following phone",()=>{
 const f=fixture();
 f.corpusSample.transcript.text="你好";
 f.corpusSample.annotation.units=[
  {startMs:100,endMs:500,text:"你",phone:"n",tone:3,confidence:.95},
  {startMs:500,endMs:900,text:"好",phone:"i",tone:3,confidence:.95}
 ];
 const r=compilePhonemeTrainingFrames({...f,frameMs:20,hopMs:10,boundaryGuardMs:0});
 const boundary=r.frames.find(frame=>frame.timeMs===500);
 assert.equal(boundary?.target.phone,"i");
});
