import test from "node:test";
import assert from "node:assert/strict";
import {trainDH47TransitionsFromManifest,decodeDH47PhoneSequence} from "./dh47-native-phone-sequence-decoder.mjs";

const sha="c".repeat(64);
function sample(id,phones,usageScope="speech_model_training"){
 const durationMs=phones.length*100;
 return {schemaVersion:"1.0.0",sampleId:id,audio:{sha256:sha,durationMs,sampleRateHz:16000,channels:1,container:"wav"},
 rights:{basis:"original_recording",evidenceRef:"fixture",usageScope,consentConfirmed:true},
 recording:{language:"cmn-Hant-TW",speakerId:"speaker-fixture",mode:"speech",recordedOn:"2026-12-20"},
 transcript:{text:"fixture"},annotation:{status:"approved",provenance:{annotatorId:"annotator",annotatedOn:"2026-12-20",reviewerId:"reviewer",reviewedOn:"2026-12-20"},
 units:phones.map((phone,i)=>({startMs:i*100,endMs:(i+1)*100,text:"字",phone,tone:1,confidence:1}))}};
}
const manifest=samples=>({schemaVersion:"1.0.0",datasetId:"dh47-fixture",samples});
const emissions=(phones)=>phones.map((pair,i)=>({centerMs:10+i*10,candidates:pair.map(([phone,score])=>({phone,score}))}));
test("trains smoothed transition probabilities only from approved rights-cleared DH39 sequences",()=>{
 const model=trainDH47TransitionsFromManifest(manifest([sample("sample-001",["a","b","b"]),sample("sample-002",["a","b"])]));
 assert.deepEqual(model.labels,["a","b"]);assert.equal(model.training.sequenceCount,2);
 assert.ok(model.startProbability.a>model.startProbability.b);assert.ok(model.transitionProbability.a.b>0);
});
test("Viterbi decodes frame emissions into a continuous phone path and segments",()=>{
 const model=trainDH47TransitionsFromManifest(manifest([sample("sample-001",["a","b","b","b"])]));
 const result=decodeDH47PhoneSequence(model,emissions([[["a",.9],["b",.1]],[["a",.45],["b",.55]],[["a",.1],["b",.9]],[["a",.1],["b",.9]]]));
 assert.deepEqual(result.phones,["a","b","b","b"]);assert.equal(result.segments.length,2);
 assert.deepEqual(result.segments.map(x=>x.phone),["a","b"]);assert.equal(result.segments[0].endMs,result.segments[1].startMs);
});
test("rejects corpora with no rights-cleared training sequences",()=>{
 const s=sample("sample-001",["a","b"],"evaluation_only");
 assert.throws(()=>trainDH47TransitionsFromManifest(manifest([s])),/NO_APPROVED_RIGHTS_CLEARED/);
});
test("rejects invalid and non-monotonic frame times",()=>{
 const model=trainDH47TransitionsFromManifest(manifest([sample("sample-001",["a","b"])]));
 assert.throws(()=>decodeDH47PhoneSequence(model,[{centerMs:10,candidates:[{phone:"a",score:.8}]},{centerMs:10,candidates:[{phone:"b",score:.8}]}]),/STRICTLY_INCREASE/);
});
test("rejects phone labels absent from the trained transition vocabulary",()=>{
 const model=trainDH47TransitionsFromManifest(manifest([sample("sample-001",["a","b"])]));
 assert.throws(()=>decodeDH47PhoneSequence(model,[{centerMs:10,candidates:[{phone:"z",score:.9}]}]),/UNKNOWN_PHONE/);
});
test("rejects unreviewed corpus manifests before transition training",()=>{
 const s=sample("sample-001",["a","b"]);s.annotation.status="draft";
 assert.throws(()=>trainDH47TransitionsFromManifest(manifest([s])),/NO_APPROVED_RIGHTS_CLEARED/);
});
