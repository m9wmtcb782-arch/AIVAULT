import test from "node:test";
import assert from "node:assert/strict";
import { compileDH44Corpus, trainDH44FromManifest, inferDH44 } from "./dh44-native-pronunciation-model.mjs";

function sample({status="approved",usageScope="speech_model_training",sampleId="fixture-audio-001"}={}){
  return {
    schemaVersion:"1.0.0",sampleId,
    audio:{sha256:"a".repeat(64),durationMs:3000,sampleRateHz:16000,channels:1,container:"wav"},
    rights:{basis:"original_recording",evidenceRef:"TEST_FIXTURE_ONLY",
      usageScope,consentConfirmed:true},
    recording:{language:"cmn-Hant-TW",speakerId:"speaker-fixture-01",
      mode:"speech",recordedOn:"2026-12-20"},
    transcript:{text:"音樂快樂"},
    annotation:{status,provenance:{annotatorId:"annotator-fixture-01",
      annotatedOn:"2026-12-20",reviewerId:"reviewer-fixture-01",reviewedOn:"2026-12-20"},
      units:[
        {startMs:0,endMs:500,text:"音",phone:"in",pinyin:"yin",tone:1,confidence:1},
        {startMs:500,endMs:1000,text:"樂",phone:"ve",pinyin:"yue",tone:4,confidence:1},
        {startMs:1000,endMs:1500,text:"快",phone:"k",pinyin:"kuai",tone:4,confidence:1},
        {startMs:1500,endMs:2000,text:"樂",phone:"l",pinyin:"le",tone:4,confidence:1}
      ]}
  };
}
function manifest(samples){return {schemaVersion:"1.0.0",datasetId:"aivault-native-speech-corpus",samples}}

test("only approved, consented samples with training rights enter training",()=>{
  const result=compileDH44Corpus(manifest([sample(),sample({status:"draft",sampleId:"fixture-audio-002"})]));
  assert.equal(result.examples.length,1);
  assert.equal(result.rejectedSamples[0].reason,"NOT_APPROVED");
});
test("rejects a sample without explicit model-training scope",()=>{
  assert.throws(()=>compileDH44Corpus(manifest([sample({usageScope:"transcription_only"})])),/No approved, rights-cleared training samples/);
});
test("trains from the AIVAULT-owned DH-39 manifest",()=>{
  const {model}=trainDH44FromManifest(manifest([sample()]),{epochs:24});
  assert.equal(model.training.source,"approved-aivault-dh39-corpus");
  assert.equal(model.training.examples,1);
  assert.ok(Object.keys(model.weights).length>0);
});
test("retains source audio hashes but does not retain speaker identifiers",()=>{
  const {model}=trainDH44FromManifest(manifest([sample()]));
  assert.deepEqual(model.training.sourceAudioSha256,["a".repeat(64)]);
  assert.equal(Object.hasOwn(model.training,"sourceSpeakerIds"),false);
});
test("learns context-dependent readings for a polyphonic character",()=>{
  const {model}=trainDH44FromManifest(manifest([sample()]),{epochs:24});
  assert.deepEqual(inferDH44(model,"音樂").tokens.map(x=>x.pinyin),["yin1","yue4"]);
  assert.deepEqual(inferDH44(model,"快樂").tokens.map(x=>x.pinyin),["kuai4","le4"]);
});
test("returns DH-37 phone units and refuses unknown characters",()=>{
  const {model}=trainDH44FromManifest(manifest([sample()]));
  const result=inferDH44(model,"音樂世");
  assert.deepEqual(result.tokens[0].phonemes,["in"]);
  assert.equal(result.tokens[2].status,"unresolved");
  assert.equal(result.complete,false);
});
test("does not mistake a single phone label for a complete Pinyin syllable",()=>{
  const data=sample();delete data.annotation.units[0].pinyin;
  assert.throws(()=>compileDH44Corpus(manifest([data])),/Pinyin syllable base/);
});
test("preserves punctuation as silence and whitespace as pause",()=>{
  const {model}=trainDH44FromManifest(manifest([sample()]));
  const result=inferDH44(model,"音樂，快樂");
  assert.equal(result.tokens[2].pinyin,"sil");
  assert.equal(result.tokens[2].status,"resolved");
  assert.equal(inferDH44(model,"音 樂").tokens[1].pinyin,"sp");
});
test("rejects mismatched transcript and annotation units",()=>{
  const data=sample();data.annotation.units.pop();
  assert.throws(()=>compileDH44Corpus(manifest([data])),/exactly one reviewed unit/);
});
