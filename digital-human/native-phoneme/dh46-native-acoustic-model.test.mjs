import test from "node:test";
import assert from "node:assert/strict";
import {trainDH46FromManifest,inferDH46Frame} from "./dh46-native-acoustic-model.mjs";

const hash="a".repeat(64),otherHash="b".repeat(64);
function frame(centerMs,mel0,mel1){return {centerMs,mel:Array.from({length:40},(_,i)=>i===0?mel0:i===1?mel1:0),rms:.1,spectralCentroidHz:1000,spectralFlux:.2,f0Hz:180,f0Confidence:.8,voiced:true}}
function sample(id="sample-001",sha=hash){return {schemaVersion:"1.0.0",sampleId:id,
 audio:{sha256:sha,durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
 rights:{basis:"original_recording",evidenceRef:"fixture-only",usageScope:"speech_model_training",consentConfirmed:true},
 recording:{language:"cmn-Hant-TW",speakerId:"speaker-fixture-01",mode:"speech",recordedOn:"2026-12-20"},
 transcript:{text:"你好"},annotation:{status:"approved",provenance:{annotatorId:"annotator-01",annotatedOn:"2026-12-20",reviewerId:"reviewer-01",reviewedOn:"2026-12-20"},
 units:[{startMs:0,endMs:400,text:"你",phone:"n",tone:3,confidence:1},{startMs:400,endMs:1000,text:"好",phone:"h",tone:3,confidence:1}]}}}
const manifest=s=>({schemaVersion:"1.0.0",datasetId:"fixture-dh46",samples:s});
function train(){const s=sample();const frames=[frame(100,1,0),frame(200,1,0),frame(500,0,1),frame(700,0,1)];
 return trainDH46FromManifest(manifest([s]),[{sampleId:s.sampleId,audioSha256:hash,frames}],{epochs:80,learningRate:.03})}
test("trains an AIVAULT-owned CPU MLP from DH-39 labels and DH-42 frames",()=>{const m=train();assert.equal(m.schema,"aivault.dh46.native-acoustic-model.v1");assert.deepEqual(m.labels,["h","n"]);assert.equal(m.training.frames,4);assert.equal(m.training.sourceAudioSha256[0],hash);assert.equal(Object.hasOwn(m.training,"sourceSpeakerIds"),false)});
test("infers a frame phone class with ranked candidates",()=>{const m=train();const p=inferDH46Frame(m,frame(100,1,0));assert.ok(["n","h"].includes(p.phone));assert.equal(p.candidates.length,2);assert.ok(p.score>0&&p.score<=1)});
test("rejects a feature record whose audio hash does not match the rights-gated sample",()=>{const s=sample();assert.throws(()=>trainDH46FromManifest(manifest([s]),[{sampleId:s.sampleId,audioSha256:otherHash,frames:[frame(100,1,0)]}]),/AUDIO_HASH_MISMATCH/)});
test("rejects duplicate feature sample IDs",()=>{const s=sample();const r={sampleId:s.sampleId,audioSha256:hash,frames:[frame(100,1,0)]};assert.throws(()=>trainDH46FromManifest(manifest([s]),[r,r]),/DUPLICATE_FEATURE_SAMPLE_ID/)});
test("rejects an empty rights-cleared training set",()=>{const s=sample();s.rights.usageScope="evaluation_only";assert.throws(()=>trainDH46FromManifest(manifest([s]),[{sampleId:s.sampleId,audioSha256:hash,frames:[frame(100,1,0)]}]),/NO_APPROVED_RIGHTS_CLEARED/)});
test("rejects fewer than two phone classes",()=>{const s=sample();s.annotation.units[1].phone="n";assert.throws(()=>trainDH46FromManifest(manifest([s]),[{sampleId:s.sampleId,audioSha256:hash,frames:[frame(100,1,0),frame(500,1,0)]}]),/AT_LEAST_TWO_PHONE_CLASSES/)});
test("rejects overlapping phone intervals at the DH-39 manifest boundary",()=>{const s=sample();s.annotation.units[1].startMs=300;assert.throws(()=>trainDH46FromManifest(manifest([s]),[{sampleId:s.sampleId,audioSha256:hash,frames:[frame(350,1,0)]}]),/DH-39 manifest validation failed/)});
test("rejects malformed Mel vectors",()=>{const s=sample();const f=frame(100,1,0);f.mel.pop();assert.throws(()=>trainDH46FromManifest(manifest([s]),[{sampleId:s.sampleId,audioSha256:hash,frames:[f]}]),/40_MEL_BINS/)});
