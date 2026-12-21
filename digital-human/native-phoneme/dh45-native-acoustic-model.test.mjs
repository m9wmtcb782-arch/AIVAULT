import test from "node:test";
import assert from "node:assert/strict";
import {trainDH45FromManifest,inferDH45Frame,evaluateDH45} from "./dh45-native-acoustic-model.mjs";

function sample(id="recording-001",mode="singing") {
  return {schemaVersion:"1.0.0",sampleId:id,
    audio:{sha256:"a".repeat(64),durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
    rights:{basis:"original_recording",evidenceRef:"fixture-only",usageScope:"speech_model_training",consentConfirmed:true},
    recording:{language:"cmn-Hant-TW",speakerId:"speaker-fixture",mode,recordedOn:"2026-12-20"},
    transcript:{text:"你好"},
    annotation:{status:"approved",provenance:{annotatorId:"annotator-fixture",annotatedOn:"2026-12-20",reviewerId:"reviewer-fixture",reviewedOn:"2026-12-20"},
      units:[{startMs:0,endMs:500,text:"你",phone:"n",tone:3,confidence:1},{startMs:500,endMs:1000,text:"好",phone:"h",tone:3,confidence:1}]}
  };
}
function manifest(samples){return {schemaVersion:"1.0.0",samples};}
const features=[{timeMs:100,features:[1,0]},{timeMs:300,features:[0.9,0.1]},
  {timeMs:600,features:[0,1]},{timeMs:800,features:[0.1,0.9]}];
function fs(id="recording-001"){return {sampleId:id,audioSha256:"a".repeat(64),frames:features};}

test("trains frame classifier only from approved consented DH-39 samples",()=>{
  const model=trainDH45FromManifest(manifest([sample()]),[fs()],{epochs:120});
  assert.equal(model.training.frames,4);
  assert.deepEqual(model.labels,["h","n"]);
  assert.equal(model.training.singingFrames,4);
});
test("learns separable phone classes from frame features",()=>{
  const model=trainDH45FromManifest(manifest([sample("recording-001","speech")]),[fs()],{epochs:150});
  assert.equal(inferDH45Frame(model,[1,0],{minScore:.5,minMargin:.05}).phone,"n");
  assert.equal(inferDH45Frame(model,[0,1],{minScore:.5,minMargin:.05}).phone,"h");
});
test("rejects feature provenance mismatch",()=>{
  assert.throws(()=>trainDH45FromManifest(manifest([sample()]),[{...fs(),audioSha256:"b".repeat(64)}]),/provenance mismatch/);
});
test("rejects non-approved or non-training rights samples",()=>{
  const s=sample();s.annotation.status="draft";
  assert.throws(()=>trainDH45FromManifest(manifest([s]),[fs()]),/No approved, consented/);
});
test("rejects malformed or inconsistent feature dimensions",()=>{
  assert.throws(()=>trainDH45FromManifest(manifest([sample()]),[{...fs(),frames:[{timeMs:10,features:[1]},{timeMs:20,features:[1,2]}]}]),/finite feature vector/);
});
test("rejects too few phone classes",()=>{
  const s=sample();s.annotation.units[1].phone="n";
  assert.throws(()=>trainDH45FromManifest(manifest([s]),[fs()]),/two distinct phone classes/);
});
test("low-confidence predictions are explicitly rejected",()=>{
  const model=trainDH45FromManifest(manifest([sample()]),[fs()],{epochs:1});
  const result=inferDH45Frame(model,[.5,.5],{minScore:.99,minMargin:.99});
  assert.equal(result.status,"low_confidence");
  assert.equal(result.phone,null);
});
test("evaluation reports coverage and confusion without hiding rejected frames",()=>{
  const model=trainDH45FromManifest(manifest([sample()]),[fs()],{epochs:150});
  const result=evaluateDH45(model,[{features:[1,0],phone:"n"},{features:[0,1],phone:"h"}],{minScore:.5,minMargin:.05});
  assert.equal(result.frames,2);
  assert.ok(result.accuracy>=0.99);
  assert.ok(result.coverage>=0.99);
});
