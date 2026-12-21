import test from "node:test";
import assert from "node:assert/strict";
import {trainDH48CtcMlp,inferDH48CtcMlp} from "./dh48-ctc-mlp-acoustic-model.mjs";
const hash="c".repeat(64);
function manifest(){return {schemaVersion:"1.0.0",samples:[{schemaVersion:"1.0.0",sampleId:"dh48-synthetic-01",
 audio:{sha256:hash,durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
 rights:{basis:"original_recording",evidenceRef:"synthetic-only",usageScope:"speech_model_training",consentConfirmed:true},
 recording:{language:"cmn-Hant-TW",speakerId:"synthetic-speaker",mode:"speech",recordedOn:"2026-12-20"},
 transcript:{text:"你好"},annotation:{status:"approved",provenance:{annotatorId:"synthetic",annotatedOn:"2026-12-20",reviewerId:"reviewer",reviewedOn:"2026-12-20"},
 units:[{startMs:0,endMs:500,text:"你",phone:"n",tone:3,confidence:1},{startMs:500,endMs:1000,text:"好",phone:"i3",tone:3,confidence:1}]}}]};}
function features(){return {sampleId:"dh48-synthetic-01",audioSha256:hash,featureSchema:"dh42-mel-rms-centroid-flux-f0-v1",
 frames:Array.from({length:20},(_,i)=>({timeMs:i*45+10,features:i<10?[1,.1,.2]:[.1,1,.2]}))};}
test("trains a CPU tanh MLP with CTC and Adam",()=>{
 const m=trainDH48CtcMlp(manifest(),[features()],{epochs:40,hiddenSize:8,learningRate:.003});
 assert.equal(m.engine,"AIVAULT_DH48_CTC_MLP_CPU");assert.equal(m.training.optimizer,"adam");
 assert.equal(m.training.greedyDiagnostics.length,1);assert.ok(Number.isFinite(m.training.finalLoss));
});
test("inference returns timestamped per-frame phone scores",()=>{
 const m=trainDH48CtcMlp(manifest(),[features()],{epochs:3,hiddenSize:8});
 const out=inferDH48CtcMlp(m,features());assert.equal(out.frameCount,20);assert.equal(out.framePredictions.length,20);
 assert.ok(out.framePredictions.every(f=>Number.isFinite(f.timeMs)&&f.scores.length===m.labels.length));
});
test("refuses samples without approved consent",()=>{
 const x=manifest();x.samples[0].annotation.status="needs_review";
 assert.throws(()=>trainDH48CtcMlp(x,[features()]),/DH-39 validation failed|No approved/);
});
test("refuses feature provenance mismatch",()=>{
 const fs=features();fs.audioSha256="d".repeat(64);
 assert.throws(()=>trainDH48CtcMlp(manifest(),[fs]),/provenance\/schema mismatch/);
});
test("rejects malformed model dimensions at inference",()=>{
 const m=trainDH48CtcMlp(manifest(),[features()],{epochs:2,hiddenSize:8});m.w2[0]=[];
 assert.throws(()=>inferDH48CtcMlp(m,features()),/Invalid DH-48 model tensors/);
});
