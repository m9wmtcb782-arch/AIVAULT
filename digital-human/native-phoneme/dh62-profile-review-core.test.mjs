import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {updateDH62Profile,approveDH62PhoneEntry,rejectDH62PhoneEntry,validateDH62MappingExport,assignDH62ProfileToPhone} from "./dh62-profile-review-core.mjs";
const mapping=JSON.parse(readFileSync(new URL("./dh56-mandarin-darkstar-candidate-map.json",import.meta.url),"utf8"));
const binding=JSON.parse(readFileSync(new URL("./dh57-dark-star-channel-bindings.json",import.meta.url),"utf8"));
function corpusFixture(){
 const phones=["b","p"];
 return {schemaVersion:"1.0.0",datasetId:"aivault-test-corpus",samples:phones.map((phone,index)=>({
  schemaVersion:"1.0.0",sampleId:"rights-cleared-fixture-sample-"+phone,
  audio:{sha256:(index===0?"a":"b").repeat(64),durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
  rights:{basis:"explicit_consent",evidenceRef:"consent-evidence-fixture-"+phone,
   usageScope:"digital-human-viseme-calibration",consentConfirmed:true},
  recording:{language:"cmn-Hant-TW",speakerId:"speaker-fixture-0"+(index+1),mode:"singing",recordedOn:"2026-12-21"},
  transcript:{text:phone==="b"?"爸":"怕"},
  annotation:{status:"approved",units:[{startMs:0,endMs:200,text:phone==="b"?"爸":"怕",phone,tone:4,confidence:1}],
   provenance:{annotatorId:"annotator-fixture-01",annotatedOn:"2026-12-21",reviewerId:"reviewer-fixture-01",reviewedOn:"2026-12-21"}}
 }))};
}
function approval(phone="b",overrides={}){
 return {reviewedBy:"reviewer-fixture-01",reviewedAt:"2026-12-21T00:00:00Z",
  evidenceRef:"rights-cleared-fixture-sample-"+phone,evidenceAudioSha256:(phone==="b"?"a":"b").repeat(64),
  evidenceSourceType:"explicit_consent",reviewMethod:"human_audio_video_review",
  rightsConfirmed:true,consentConfirmed:true,...overrides};
}
function approvedSet(){
 const set=structuredClone(mapping),corpus=corpusFixture();
 approveDH62PhoneEntry(set,"b",approval("b"),binding,corpus);return {set,corpus};
}
test("requires a matching approved DH-39 corpus sample before approval",()=>{
 const set=structuredClone(mapping),evidence=approval("b");
 assert.throws(()=>approveDH62PhoneEntry(set,"b",evidence,binding),/DH56_APPROVED_CORPUS_REQUIRED/);
 assert.throws(()=>approveDH62PhoneEntry(set,"b",approval("b",{rightsConfirmed:false}),binding,corpusFixture()),/APPROVAL_EVIDENCE_INCOMPLETE/);
 const badCorpus=corpusFixture();badCorpus.samples[0].audio.sha256="c".repeat(64);
 assert.throws(()=>approveDH62PhoneEntry(set,"b",evidence,binding,badCorpus),/CORPUS_AUDIO_HASH_MISMATCH/);
 assert.equal(set.entries.find(x=>x.phone==="b").status,"candidate");
});
test("approves only when corpus phone, hash, annotation, reviewer, rights and usage scope match",()=>{
 const set=structuredClone(mapping),corpus=corpusFixture();
 const result=approveDH62PhoneEntry(set,"b",approval("b"),binding,corpus);
 assert.equal(result.status,"approved");
 assert.equal(set.mappingStatus,"HUMAN_REVIEWED_ENTRIES_PRESENT");
 assert.equal(validateDH62MappingExport(set,binding,corpus).approvedCount,1);
});
test("changing a profile downgrades all approved entries that relied on it",()=>{
 const set=structuredClone(mapping),corpus=corpusFixture();
 approveDH62PhoneEntry(set,"b",approval("b"),binding,corpus);
 approveDH62PhoneEntry(set,"p",approval("p"),binding,corpus);
 const result=updateDH62Profile(set,"bilabial_closure",{...set.profiles.bilabial_closure,face_mpb_up:.7},binding);
 assert.equal(result.downgradedCount,2);
 assert.equal(set.entries.find(x=>x.phone==="b").status,"candidate");
 assert.equal(set.entries.find(x=>x.phone==="p").status,"candidate");
 assert.equal("reviewedBy" in set.entries.find(x=>x.phone==="b"),false);
 assert.equal(validateDH62MappingExport(set,binding,corpus).approvedCount,0);
 assert.equal(set.mappingStatus,"CANDIDATE_NOT_APPROVED");
});
test("rejection requires a reason and clears approval metadata",()=>{
 const {set,corpus}=approvedSet();
 assert.throws(()=>rejectDH62PhoneEntry(set,"b"," "),/REJECTION_REASON_REQUIRED/);
 rejectDH62PhoneEntry(set,"b","reviewed visual fit is not acceptable");
 const entry=set.entries.find(x=>x.phone==="b");
 assert.equal(entry.status,"rejected");assert.equal(entry.rejectionReason,"reviewed visual fit is not acceptable");
 assert.equal("reviewedBy" in entry,false);
 assert.equal(validateDH62MappingExport(set,binding,corpus).approvedCount,0);
});
test("export preserves audit states while DH-56 compiler emits only corpus-backed approved entries",()=>{
 const set=structuredClone(mapping),corpus=corpusFixture();
 approveDH62PhoneEntry(set,"b",approval("b"),binding,corpus);
 rejectDH62PhoneEntry(set,"p","candidate does not match observed closure");
 const out=validateDH62MappingExport(set,binding,corpus);
 assert.equal(out.approvedCount,1);assert.equal(out.rejectedCount,1);
 assert.deepEqual(out.compiled.visemeMap,{b:"bilabial_closure"});
});
test("reassigning a phone profile returns an approved entry to candidate",()=>{
 const {set,corpus}=approvedSet();
 const result=assignDH62ProfileToPhone(set,"b","vowel_a");
 const entry=set.entries.find(x=>x.phone==="b");
 assert.equal(result.changed,true);assert.equal(entry.viseme,"vowel_a");assert.equal(entry.status,"candidate");
 assert.equal("reviewedBy" in entry,false);
 assert.equal(validateDH62MappingExport(set,binding,corpus).approvedCount,0);
});
test("rejects unbound and out-of-range profile weights",()=>{
 const set=structuredClone(mapping);
 assert.throws(()=>updateDH62Profile(set,"bilabial_closure",{not_a_channel:.5},binding),/PROFILE_CHANNEL_NOT_BOUND/);
 assert.throws(()=>updateDH62Profile(set,"bilabial_closure",{face_mpb_up:1.5},binding),/PROFILE_WEIGHT_INVALID/);
});
