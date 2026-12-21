import test from "node:test";
import assert from "node:assert/strict";
import { trainDH44FromManifest } from "./dh44-native-pronunciation-model.mjs";
import { evaluateDH45FromManifest } from "./dh45-native-model-evaluation.mjs";

function sample({sampleId="training-001",text="音樂快樂",sha="a".repeat(64),speakerId="speaker-train-01",status="approved",scope="speech_model_training",pinyins=["yin1","yue4","kuai4","le4"]}={}){
 const chars=Array.from(text);
 return {
  schemaVersion:"1.0.0",sampleId,
  audio:{sha256:sha,durationMs:3000,sampleRateHz:16000,channels:1,container:"wav"},
  rights:{basis:"original_recording",evidenceRef:"FIXTURE_ONLY",usageScope:scope,consentConfirmed:true},
  recording:{language:"cmn-Hant-TW",speakerId,mode:"speech",recordedOn:"2026-12-20"},
  transcript:{text},
  annotation:{status,provenance:{annotatorId:"annotator-fixture",annotatedOn:"2026-12-20",
   reviewerId:"reviewer-fixture",reviewedOn:"2026-12-20"},
   units:chars.map((char,i)=>({startMs:i*500,endMs:(i+1)*500,text:char,phone:"fixture-phone",pinyin:pinyins[i].slice(0,-1),tone:Number(pinyins[i].slice(-1)),confidence:1}))}
 };
}
const manifest=samples=>({schemaVersion:"1.0.0",datasetId:"aivault-dh45-fixture",samples});
function trainedModel(){return trainDH44FromManifest(manifest([sample()]),{epochs:24}).model}
function heldout(options={}){return sample({sampleId:"heldout-001",text:"音樂",sha:"b".repeat(64),speakerId:"speaker-heldout-01",scope:"speech_model_evaluation",pinyins:["yin1","yue4"],...options})}

test("evaluates a rights-cleared held-out manifest and reports metrics",()=>{
 const report=evaluateDH45FromManifest(trainedModel(),manifest([heldout()]));
 assert.equal(report.totalCharacters,2);
 assert.equal(report.characterAccuracy,1);
 assert.equal(report.exactSentenceAccuracy,1);
 assert.equal(report.leakageCheck,"PASSED_SAMPLE_AND_AUDIO_HASH_DISJOINTNESS");
 assert.equal(report.speakerIndependent,null);
 assert.equal(report.speakerIndependenceStatus,"NOT_VERIFIED_MODEL_DOES_NOT_RETAIN_SPEAKER_IDENTIFIERS");
 assert.equal(report.rightsGate,"DH39_APPROVED_EVALUATION_SCOPE");
});
test("rejects sample-ID leakage from training",()=>{
 assert.throws(()=>evaluateDH45FromManifest(trainedModel(),manifest([
  heldout({sampleId:"training-001"})
 ])),/evaluation leakage: sample/);
});
test("rejects source-audio hash leakage from training",()=>{
 assert.throws(()=>evaluateDH45FromManifest(trainedModel(),manifest([
  heldout({sha:"a".repeat(64)})
 ])),/evaluation leakage: audio hash/);
});
test("does not claim speaker overlap was checked when training IDs are omitted",()=>{
 const report=evaluateDH45FromManifest(trainedModel(),manifest([heldout()]));
 assert.equal(report.speakerOverlap,null);
 assert.equal(report.speakerOverlapStatus,"NOT_CHECKED_MODEL_OMITS_SPEAKER_IDENTIFIERS");
 assert.equal(report.speakerIndependent,null);
 assert.equal(report.speakerIndependenceStatus,"NOT_VERIFIED_MODEL_DOES_NOT_RETAIN_SPEAKER_IDENTIFIERS");
});
test("rejects duplicate held-out audio hashes",()=>{
 const first=heldout();
 assert.throws(()=>evaluateDH45FromManifest(trainedModel(),manifest([first,heldout({sampleId:"heldout-002"})])),/duplicate held-out audio hash/);
});
test("unseen characters count as unresolved errors",()=>{
 const row=heldout({text:"音樂世",pinyins:["yin1","yue4","shi4"]});
 const report=evaluateDH45FromManifest(trainedModel(),manifest([row]));
 assert.equal(report.totalCharacters,3);
 assert.equal(report.correctCharacters,2);
 assert.equal(report.unresolvedCharacters,1);
 assert.equal(report.exactSentenceAccuracy,0);
});
test("requires approved evaluation rights and consent",()=>{
 assert.throws(()=>evaluateDH45FromManifest(trainedModel(),manifest([
  heldout({scope:"transcription_only"})
 ])),/No approved, consented, evaluation-scoped/);
 assert.throws(()=>evaluateDH45FromManifest(trainedModel(),manifest([
  heldout({status:"draft"})
 ])),/No approved, consented, evaluation-scoped/);
});
test("rejects invalid transcript-to-annotation alignment",()=>{
 const row=heldout();row.annotation.units.pop();
 assert.throws(()=>evaluateDH45FromManifest(trainedModel(),manifest([row])),/one reviewed unit per Han character/);
});
test("DH-44 training provenance includes audio hashes but does not retain speaker identifiers",()=>{
 const model=trainedModel();
 assert.deepEqual(model.training.sourceAudioSha256,["a".repeat(64)]);
 assert.equal(Object.hasOwn(model.training,"sourceSpeakerIds"),false);
});

test("rejects duplicate held-out sample IDs",()=>{
 const first=heldout();
 assert.throws(()=>evaluateDH45FromManifest(trainedModel(),manifest([
  first,heldout({sampleId:first.sampleId,sha:"c".repeat(64)})
 ])),/duplicate held-out sample/);
});
test("rejects malformed held-out audio hashes",()=>{
 assert.throws(()=>evaluateDH45FromManifest(trainedModel(),manifest([
  heldout({sha:"not-a-sha256"})
 ])),/requires sourceAudioSha256/);
});
