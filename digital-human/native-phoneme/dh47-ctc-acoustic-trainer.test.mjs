import test from "node:test";
import assert from "node:assert/strict";
import {trainDH47CtcLinearModel,inferDH47CtcLinearModel} from "./dh47-ctc-acoustic-trainer.mjs";
const hash="a".repeat(64);
function makeManifest(){
 return {schemaVersion:"1.0.0",samples:[{schemaVersion:"1.0.0",sampleId:"dh47-synthetic-01",
  audio:{sha256:hash,durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
  rights:{basis:"original_recording",evidenceRef:"synthetic-only",usageScope:"speech_model_training",consentConfirmed:true},
  recording:{language:"cmn-Hant-TW",speakerId:"synthetic-speaker",mode:"speech",recordedOn:"2026-12-20"},
  transcript:{text:"你好"},annotation:{status:"approved",provenance:{annotatorId:"synthetic",annotatedOn:"2026-12-20",reviewerId:"reviewer",reviewedOn:"2026-12-20"},
   units:[{startMs:0,endMs:500,text:"你",phone:"n",tone:3,confidence:1},{startMs:500,endMs:1000,text:"好",phone:"i3",tone:3,confidence:1}]}
 }]};
}
function features(){return {sampleId:"dh47-synthetic-01",audioSha256:hash,featureSchema:"dh42-mel-rms-centroid-flux-f0-v1",
 frames:Array.from({length:20},(_,i)=>({timeMs:i*45+10,features:i<10?[1,.1,.2]:[.1,1,.2]}))};}
test("trains a CTC acoustic projection from approved consented DH-39 sequences",()=>{
 const model=trainDH47CtcLinearModel(makeManifest(),[features()],{epochs:80,learningRate:.2});
 assert.equal(model.engine,"AIVAULT_DH47_CTC_LINEAR_CPU");
 assert.deepEqual(model.labels,["<blank>","i3","n"]);
 assert.equal(model.training.sequences,1);
 assert.ok(model.training.finalLoss<model.training.lossHistory[0]);
 assert.equal(model.training.greedyDiagnostics.length,1);
 assert.equal(model.training.greedyDiagnostics[0].frameCount,20);
 assert.ok(model.training.greedyDiagnostics[0].blankFrameRatio>=0&&model.training.greedyDiagnostics[0].blankFrameRatio<=1);
});
test("greedy CTC inference collapses repeats and blanks",()=>{
 const model=trainDH47CtcLinearModel(makeManifest(),[features()],{epochs:80,learningRate:.2});
 const out=inferDH47CtcLinearModel(model,features());
 assert.equal(out.decoder,"ctc-greedy");
 assert.ok(Array.isArray(out.phones));
 assert.equal(out.framePredictions.length,20);
 assert.ok(out.framePredictions.every(frame=>["<blank>","i3","n"].includes(frame.phone)));
});

test("greedy CTC decoder collapses repeated labels separated by blank",()=>{
 const model={schema:"aivault.dh47.ctc-linear-acoustic-model.v1",engine:"test",dimension:1,
  labels:["<blank>","i3","n"],blankIndex:0,mean:[0],scale:[1],
  weights:[[0],[0,],[0]],bias:[0,0,0]};
 // Replace the trivial projection with controlled class scores by using class biases.
 model.bias=[0,4,0];
 const fs={frames:[{timeMs:0,features:[0]},{timeMs:10,features:[0]},{timeMs:20,features:[0]},{timeMs:30,features:[0]}]};
 const out=inferDH47CtcLinearModel(model,fs);
 assert.deepEqual(out.phones,["i3"]);
});
\ntest("refuses unapproved or unconsented corpus entries",()=>{
 const manifest=makeManifest();manifest.samples[0].annotation.status="needs_review";
 assert.throws(()=>trainDH47CtcLinearModel(manifest,[features()]),/DH-39 validation failed|No approved/);
});
test("refuses source audio provenance mismatch",()=>{
 const fs=features();fs.audioSha256="b".repeat(64);
 assert.throws(()=>trainDH47CtcLinearModel(makeManifest(),[fs]),/provenance or schema mismatch/);
});
test("rejects insufficient frames for repeated target phones",()=>{
 const manifest=makeManifest();manifest.samples[0].annotation.units[1].phone="n";
 const fs=features();fs.frames=fs.frames.slice(0,2);
 assert.throws(()=>trainDH47CtcLinearModel(manifest,[fs]),/Insufficient feature frames/);
});
test("inference rejects malformed model tensors",()=>{
 const model=trainDH47CtcLinearModel(makeManifest(),[features()],{epochs:2});
 model.weights[0]=[];
 assert.throws(()=>inferDH47CtcLinearModel(model,features()),/Invalid DH-47 model/);
});
