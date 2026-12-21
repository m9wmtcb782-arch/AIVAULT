import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {updateDH62Profile,approveDH62PhoneEntry,rejectDH62PhoneEntry,validateDH62MappingExport,assignDH62ProfileToPhone} from "./dh62-profile-review-core.mjs";
const mapping=JSON.parse(readFileSync(new URL("./dh56-mandarin-darkstar-candidate-map.json",import.meta.url),"utf8"));
const binding=JSON.parse(readFileSync(new URL("./dh57-dark-star-channel-bindings.json",import.meta.url),"utf8"));
function approval(overrides={}){return {reviewedBy:"reviewer-fixture",reviewedAt:"2026-12-21T00:00:00Z",evidenceRef:"fixture-audio-01",evidenceAudioSha256:"a".repeat(64),evidenceSourceType:"user_supplied",reviewMethod:"human_audio_video_review",rightsConfirmed:true,consentConfirmed:true,...overrides};}
function approvedSet(){const set=structuredClone(mapping);approveDH62PhoneEntry(set,"b",approval(),binding);return set;}
test("approves only with complete human review, audio hash, rights and consent evidence",()=>{
 const set=structuredClone(mapping);
 assert.throws(()=>approveDH62PhoneEntry(set,"b",approval({rightsConfirmed:false}),binding),/APPROVAL_EVIDENCE_INCOMPLETE/);
 assert.throws(()=>approveDH62PhoneEntry(set,"b",approval({consentConfirmed:false}),binding),/APPROVAL_EVIDENCE_INCOMPLETE/);
 assert.throws(()=>approveDH62PhoneEntry(set,"b",approval({evidenceAudioSha256:"bad"}),binding),/APPROVAL_EVIDENCE_INCOMPLETE/);
 const result=approveDH62PhoneEntry(set,"b",approval(),binding);
 assert.equal(result.status,"approved");
 assert.equal(set.mappingStatus,"HUMAN_REVIEWED_ENTRIES_PRESENT");
 assert.equal(validateDH62MappingExport(set,binding).approvedCount,1);
});
test("rejects unbound or out-of-range profile weights",()=>{
 const set=structuredClone(mapping);
 assert.throws(()=>updateDH62Profile(set,"bilabial_closure",{not_a_channel:.5},binding),/PROFILE_CHANNEL_NOT_BOUND/);
 assert.throws(()=>updateDH62Profile(set,"bilabial_closure",{face_mpb_up:1.5},binding),/PROFILE_WEIGHT_INVALID/);
});
test("changing a profile automatically downgrades every approved entry that relied on it",()=>{
 const set=structuredClone(mapping);
 approveDH62PhoneEntry(set,"b",approval(),binding);
 approveDH62PhoneEntry(set,"p",approval({evidenceRef:"fixture-audio-02"}),binding);
 const result=updateDH62Profile(set,"bilabial_closure",{...set.profiles.bilabial_closure,face_mpb_up:.7},binding);
 assert.equal(result.downgradedCount,2);
 assert.equal(set.entries.find(x=>x.phone==="b").status,"candidate");
 assert.equal(set.entries.find(x=>x.phone==="p").status,"candidate");
 assert.equal("reviewedBy" in set.entries.find(x=>x.phone==="b"),false);
 assert.equal(validateDH62MappingExport(set,binding).approvedCount,0);
 assert.equal(set.mappingStatus,"CANDIDATE_NOT_APPROVED");
});
test("rejection requires a reason and clears approval metadata",()=>{
 const set=approvedSet();
 assert.throws(()=>rejectDH62PhoneEntry(set,"b"," "),/REJECTION_REASON_REQUIRED/);
 rejectDH62PhoneEntry(set,"b","reviewed visual fit is not acceptable");
 const entry=set.entries.find(x=>x.phone==="b");
 assert.equal(entry.status,"rejected");assert.equal(entry.rejectionReason,"reviewed visual fit is not acceptable");
 assert.equal("reviewedBy" in entry,false);
});
test("export emits only approved entries while retaining candidate and rejected audit states",()=>{
 const set=structuredClone(mapping);
 approveDH62PhoneEntry(set,"b",approval(),binding);
 rejectDH62PhoneEntry(set,"p","candidate does not match observed closure");
 const out=validateDH62MappingExport(set,binding);
 assert.equal(out.approvedCount,1);assert.equal(out.candidateCount,set.entries.length-2);assert.equal(out.rejectedCount,1);
 assert.deepEqual(out.compiled.visemeMap,{b:"bilabial_closure"});
});

test("changing a phone's viseme assignment returns an approved entry to candidate",()=>{
 const set=approvedSet();
 const result=assignDH62ProfileToPhone(set,"b","vowel_a");
 const entry=set.entries.find(x=>x.phone==="b");
 assert.equal(result.changed,true);assert.equal(entry.viseme,"vowel_a");assert.equal(entry.status,"candidate");
 assert.equal("reviewedBy" in entry,false);
});
