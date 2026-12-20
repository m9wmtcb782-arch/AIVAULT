import test from "node:test";
import assert from "node:assert/strict";
import { compileDH41Corpus, trainDH41, inferDH41 } from "./dh41-anpe-training.mjs";

function sample({status="approved",usageScope="speech_model_training"}={}){
  return {
    schemaVersion:"1.0.0",sampleId:"fixture-audio-001",
    audio:{sha256:"a".repeat(64),durationMs:3000,sampleRateHz:16000,channels:1,container:"wav"},
    rights:{basis:"original_recording",evidenceRef:"TEST_FIXTURE_ONLY",
      usageScope,consentConfirmed:true},
    recording:{language:"cmn-Hant-TW",speakerId:"speaker-fixture-01",
      mode:"speech",recordedOn:"2026-12-20"},
    transcript:{text:"音樂快樂"},
    annotation:{status,provenance:{annotatorId:"annotator-fixture-01",
      annotatedOn:"2026-12-20",reviewerId:"reviewer-fixture-01",reviewedOn:"2026-12-20"},
      units:[
        {startMs:0,endMs:500,text:"音",phone:"yin",tone:1,confidence:1},
        {startMs:500,endMs:1000,text:"樂",phone:"yue",tone:4,confidence:1},
        {startMs:1000,endMs:1500,text:"快",phone:"kuai",tone:4,confidence:1},
        {startMs:1500,endMs:2000,text:"樂",phone:"le",tone:4,confidence:1}
      ]}
  };
}
function manifest(samples){return {schemaVersion:"1.0.0",datasetId:"aivault-native-speech-corpus",samples}}

test("only approved, consented samples with training rights enter training",()=>{
  const result=compileDH41Corpus(manifest([sample(),sample({status:"draft"})]));
  assert.equal(result.examples.length,1);
  assert.equal(result.rejectedSamples[0].reason,"NOT_APPROVED");
});
test("rejects a sample without explicit model-training scope",()=>{
  assert.throws(()=>compileDH41Corpus(manifest([sample({usageScope:"transcription_only"})])),/No approved, rights-cleared training samples/);
});
test("trains from the AIVAULT-owned DH-39 manifest",()=>{
  const compiled=compileDH41Corpus(manifest([sample()]));
  const model=trainDH41(compiled.examples,{epochs:24});
  assert.equal(model.training.source,"approved-aivault-dh39-corpus");
  assert.equal(model.training.examples,1);
  assert.ok(Object.keys(model.weights).length>0);
});
test("learns context-dependent readings for a polyphonic character",()=>{
  const compiled=compileDH41Corpus(manifest([sample()]));
  const model=trainDH41(compiled.examples,{epochs:24});
  assert.deepEqual(inferDH41(model,"音樂").tokens.map(x=>x.pinyin),["yin1","yue4"]);
  assert.deepEqual(inferDH41(model,"快樂").tokens.map(x=>x.pinyin),["kuai4","le4"]);
});
test("returns DH-37 phone units and refuses unknown characters",()=>{
  const model=trainDH41(compileDH41Corpus(manifest([sample()])).examples);
  const result=inferDH41(model,"音樂世");
  assert.deepEqual(result.tokens[0].phonemes,["", "in"]); // corrected below by runtime parser contract
  assert.equal(result.tokens[2].status,"unresolved");
  assert.equal(result.complete,false);
});
test("rejects mismatched transcript and annotation units",()=>{
  const data=sample();data.annotation.units.pop();
  assert.throws(()=>compileDH41Corpus(manifest([data])),/exactly one reviewed unit/);
});
