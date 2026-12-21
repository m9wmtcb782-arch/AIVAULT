import test from "node:test";
import assert from "node:assert/strict";
import { trainDH46FromManifest } from "./dh46-native-acoustic-model.mjs";
import { trainDH48CTCFromManifest, inferDH48CTCFrame } from "./dh48-native-ctc-training.mjs";

const hash="a".repeat(64),wrongHash="b".repeat(64);
function frame(centerMs,a,b){return {centerMs,mel:Array.from({length:40},(_,i)=>i===0?a:i===1?b:0),rms:.1,spectralCentroidHz:1000,spectralFlux:.2,f0Hz:180,f0Confidence:.8}}
function sample(){return {schemaVersion:"1.0.0",sampleId:"sample-001",
 audio:{sha256:hash,durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
 rights:{basis:"original_recording",evidenceRef:"fixture-only",usageScope:"speech_model_training",consentConfirmed:true},
 recording:{language:"cmn-Hant-TW",speakerId:"speaker-fixture-01",mode:"speech",recordedOn:"2026-12-20"},
 transcript:{text:"你好"},annotation:{status:"approved",provenance:{annotatorId:"annotator-01",annotatedOn:"2026-12-20",reviewerId:"reviewer-01",reviewedOn:"2026-12-20"},
 units:[{startMs:0,endMs:400,text:"你",phone:"n",tone:3,confidence:1},{startMs:400,endMs:1000,text:"好",phone:"h",tone:3,confidence:1}]}}}
const manifest=samples=>({schemaVersion:"1.0.0",datasetId:"fixture-dh48b",samples});
const frames=[frame(100,1,0),frame(250,1,0),frame(550,0,1),frame(800,0,1)];
function features(audioSha256=hash){return [{sampleId:"sample-001",audioSha256,frames}]}
function acoustic(){const s=sample();return trainDH46FromManifest(manifest([s]),features(),{epochs:25,learningRate:.02})}

test("fine-tunes DH46 MLP with sequence-level CTC loss from rights-cleared DH39/DH42 data",()=>{
 const s=sample(),base=acoustic();
 const model=trainDH48CTCFromManifest(manifest([s]),features(),base,{epochs:3,learningRate:.001});
 assert.equal(model.schema,"aivault.dh48b.native-ctc-acoustic-model.v1");
 assert.equal(model.labels[0],"<blank>");
 assert.deepEqual(model.labels.slice(1),base.labels);
 assert.equal(model.training.sequenceCount,1);
 assert.equal(model.training.sourceSampleIds[0],s.sampleId);
 assert.equal(model.training.epochLosses.length,3);
 assert.ok(model.training.epochLosses.every(Number.isFinite));
 assert.notDeepEqual(model.w2,base.w2);
});

test("exports frame emissions including the explicit CTC blank class",()=>{
 const model=trainDH48CTCFromManifest(manifest([sample()]),features(),acoustic(),{epochs:1});
 const current=frames[0].mel.concat(Math.log1p(.1),Math.log1p(1000)/10,.2,Math.log1p(180)/10,.8);\n const next=frames[1].mel.concat(Math.log1p(.1),Math.log1p(1000)/10,.2,Math.log1p(180)/10,.8);\n const result=inferDH48CTCFrame(model,[...Array(45).fill(0),...current,...next]);
 assert.equal(result.blankIndex,0);
 assert.equal(result.candidates.length,3);
 assert.ok(Math.abs(result.candidates.reduce((sum,x)=>sum+x.score,0)-1)<1e-9);
});

test("rejects DH42 feature records with an audio hash mismatch",()=>{
 const s=sample();assert.throws(()=>trainDH48CTCFromManifest(manifest([s]),features(wrongHash),acoustic()),/AUDIO_HASH_MISMATCH/);
});

test("rejects non-monotonic feature frame centers",()=>{
 const s=sample(),bad=features();bad[0].frames[2].centerMs=bad[0].frames[1].centerMs;
 assert.throws(()=>trainDH48CTCFromManifest(manifest([s]),bad,acoustic()),/STRICTLY_INCREASE/);
});

test("rejects targets whose repeated labels cannot fit available CTC frames",()=>{
 const s=sample();s.annotation.units[1].phone="n";
 const twoFrames=features();twoFrames[0].frames=twoFrames[0].frames.slice(0,2);
 assert.throws(()=>trainDH48CTCFromManifest(manifest([s]),twoFrames,acoustic()),/INSUFFICIENT_DH42_FRAMES/);
});

test("rejects non-consented or evaluation-only records before training",()=>{
 const s=sample();s.rights.usageScope="evaluation_only";
 assert.throws(()=>trainDH48CTCFromManifest(manifest([s]),features(),acoustic()),/NO_APPROVED_RIGHTS_CLEARED/);
});
