import test from "node:test";
import assert from "node:assert/strict";
import {adaptDH40AnnotationToDH55Segments} from "./dh60-dh40-annotation-adapter.mjs";
const hash="9".repeat(64);
function doc(){return {schemaVersion:"1.0.0",audio:{sha256:hash,durationMs:1000},rights:{basis:"NOT_DECLARED",consentConfirmed:false},annotation:{status:"draft",units:[
 {id:"a",startMs:0,endMs:250,text:"你",phone:"n",tone:3,confidence:.9,kind:"phoneme"},
 {id:"b",startMs:250,endMs:500,text:"好",phone:"h",tone:3,confidence:.8,kind:"phoneme"},
 {id:"c",startMs:500,endMs:1000,text:"",phone:"",tone:null,confidence:null,kind:"phoneme"}]}};}
test("converts DH40 units to DH55 phone segments without changing boundaries",()=>{
 const out=adaptDH40AnnotationToDH55Segments({annotationDocument:doc(),expectedAudioSha256:hash,expectedDurationMs:1000});
 assert.equal(out.phoneSegments.length,3);assert.equal(out.phoneSegments[0].phone,"n");
 assert.equal(out.phoneSegments[0].status,"resolved");assert.equal(out.phoneSegments[1].meanScore,.8);
 assert.equal(out.phoneSegments[2].status,"unresolved");assert.equal(out.sourceAudioSha256,hash);
 assert.equal(out.rightsStatus.consentConfirmed,false);
});
test("rejects wrong source audio hash or duration",()=>{
 assert.throws(()=>adaptDH40AnnotationToDH55Segments({annotationDocument:doc(),expectedAudioSha256:"a".repeat(64),expectedDurationMs:1000}),/AUDIO_HASH_MISMATCH/);
 assert.throws(()=>adaptDH40AnnotationToDH55Segments({annotationDocument:doc(),expectedAudioSha256:hash,expectedDurationMs:900}),/AUDIO_DURATION_MISMATCH/);
});
test("rejects overlapping, unordered or invalid phoneme units",()=>{
 const a=doc();a.annotation.units[1].startMs=200;
 assert.throws(()=>adaptDH40AnnotationToDH55Segments({annotationDocument:a,expectedAudioSha256:hash,expectedDurationMs:1000}),/UNIT_RANGE_INVALID/);
 const b=doc();b.annotation.units[0].tone=7;
 assert.throws(()=>adaptDH40AnnotationToDH55Segments({annotationDocument:b,expectedAudioSha256:hash,expectedDurationMs:1000}),/TONE_INVALID/);
 const c=doc();c.annotation.units[0].confidence=2;
 assert.throws(()=>adaptDH40AnnotationToDH55Segments({annotationDocument:c,expectedAudioSha256:hash,expectedDurationMs:1000}),/CONFIDENCE_INVALID/);
});
test("rejects non-phoneme units and invalid documents",()=>{
 const a=doc();a.annotation.units[0].kind="word";
 assert.throws(()=>adaptDH40AnnotationToDH55Segments({annotationDocument:a,expectedAudioSha256:hash,expectedDurationMs:1000}),/UNIT_RANGE_INVALID/);
 assert.throws(()=>adaptDH40AnnotationToDH55Segments({annotationDocument:{},expectedAudioSha256:hash,expectedDurationMs:1000}),/DH40_DOCUMENT_INVALID/);
});
