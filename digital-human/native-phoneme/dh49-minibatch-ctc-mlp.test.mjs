import test from "node:test";
import assert from "node:assert/strict";
import {trainDH49CtcMlp,inferDH49CtcMlp} from "./dh49-minibatch-ctc-mlp.mjs";
const hash="c".repeat(64);
function manifest(){return {schemaVersion:"1.0.0",samples:[{schemaVersion:"1.0.0",sampleId:"dh49-synthetic-01",
 audio:{sha256:hash,durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
 rights:{basis:"original_recording",evidenceRef:"synthetic-only",usageScope:"speech_model_training",consentConfirmed:true},
 recording:{language:"cmn-Hant-TW",speakerId:"synthetic-speaker",mode:"speech",recordedOn:"2026-12-20"},
 transcript:{text:"你好"},annotation:{status:"approved",provenance:{annotatorId:"synthetic",annotatedOn:"2026-12-20",reviewerId:"reviewer",reviewedOn:"2026-12-20"},
 units:[{startMs:0,endMs:500,text:"你",phone:"n",tone:3,confidence:1},{startMs:500,endMs:1000,text:"好",phone:"i3",tone:3,confidence:1}]}}]};}
function features(){return {sampleId:"dh49-synthetic-01",audioSha256:hash,featureSchema:"dh42-mel-rms-centroid-flux-f0-v1",
 frames:Array.from({length:20},(_,i)=>({timeMs:i*45+10,features:i<10?[1,.1,.2]:[.1,1,.2]}))};}
test("trains a CPU tanh MLP with CTC and Adam",()=>{
 const m=trainDH49CtcMlp(manifest(),[features()],{epochs:40,hiddenSize:8,learningRate:.003});
 assert.equal(m.engine,"AIVAULT_DH49_CTC_MLP_CPU");assert.equal(m.training.optimizer,"adam");
 assert.equal(m.training.greedyDiagnostics.length,1);assert.ok(Number.isFinite(m.training.finalLoss));
});
test("inference returns timestamped per-frame phone scores",()=>{
 const m=trainDH49CtcMlp(manifest(),[features()],{epochs:3,hiddenSize:8});
 const out=inferDH49CtcMlp(m,features());assert.equal(out.frameCount,20);assert.equal(out.framePredictions.length,20);
 assert.ok(out.framePredictions.every(f=>Number.isFinite(f.timeMs)&&f.scores.length===m.labels.length));
});
test("refuses samples without approved consent",()=>{
 const x=manifest();x.samples[0].annotation.status="needs_review";
 assert.throws(()=>trainDH49CtcMlp(x,[features()]),/DH-39 validation failed|No approved/);
});
test("refuses feature provenance mismatch",()=>{
 const fs=features();fs.audioSha256="d".repeat(64);
 assert.throws(()=>trainDH49CtcMlp(manifest(),[fs]),/provenance\/schema mismatch/);
});
test("rejects malformed model dimensions at inference",()=>{
 const m=trainDH49CtcMlp(manifest(),[features()],{epochs:2,hiddenSize:8});m.w2[0]=[];
 assert.throws(()=>inferDH49CtcMlp(m,features()),/Invalid DH-49 model tensors/);
});

function twoSampleData(){
 const m=manifest(),second=structuredClone(m.samples[0]);
 second.sampleId="dh49-synthetic-02";second.audio.sha256="d".repeat(64);second.recording.speakerId="synthetic-speaker-2";
 second.annotation.units=[{startMs:0,endMs:500,text:"你",phone:"n",tone:3,confidence:1},{startMs:500,endMs:1000,text:"好",phone:"i3",tone:3,confidence:1}];
 m.samples.push(second);
 const f1=features(),f2=structuredClone(f1);f2.sampleId=second.sampleId;f2.audioSha256=second.audio.sha256;
 f2.frames=f2.frames.map((f,i)=>({...f,features:i<10?[.8,.2,.1]:[.2,.8,.1]}));
 return {m,sets:[f1,f2]};
}
test("mini-batch training records deterministic batches and learning-rate schedule",()=>{
 const {m,sets}=twoSampleData();
 const model=trainDH49CtcMlp(m,sets,{epochs:4,hiddenSize:8,batchSize:2,shuffleSeed:29,learningRate:.002,lrDecay:.9,minLearningRate:.0005});
 assert.equal(model.training.batchSize,2);assert.equal(model.training.batchCounts.length,4);
 assert.deepEqual(model.training.batchCounts,[1,1,1,1]);
 const expectedRates=[.002,.0018,.00162,.001458];
 model.training.learningRateSchedule.epochLearningRates.forEach((rate,i)=>assert.ok(Math.abs(rate-expectedRates[i])<1e-12));
 assert.equal(model.training.shuffle,"deterministic-per-epoch");
});
test("same seed and inputs produce deterministic model weights",()=>{
 const {m,sets}=twoSampleData(),opts={epochs:3,hiddenSize:6,batchSize:1,shuffleSeed:7};
 const a=trainDH49CtcMlp(m,sets,opts),b=trainDH49CtcMlp(m,sets,opts);
 assert.deepEqual(a.w1,b.w1);assert.deepEqual(a.w2,b.w2);assert.deepEqual(a.training.lossHistory,b.training.lossHistory);
});
test("rejects invalid mini-batch size",()=>{
 assert.throws(()=>trainDH49CtcMlp(manifest(),[features()],{batchSize:0}),/batchSize must be 1..256/);
});
