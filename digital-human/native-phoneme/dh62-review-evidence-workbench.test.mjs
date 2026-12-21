import test from "node:test";
import assert from "node:assert/strict";
import {createDH62ReviewDecision,createDH62ReviewBundle} from "./dh62-review-evidence-workbench.mjs";
const hash="a".repeat(64),other="b".repeat(64);
const fixture=()=>({schemaVersion:"1.0.0",mappingSetId:"fixture",entries:[
 {phone:"b",viseme:"bilabial_closure",status:"candidate",sourceType:"linguistic_hypothesis",rationale:"candidate only"}
]});
const approval={mappingSet:fixture(),phone:"b",decision:"approve",reviewerId:"reviewer-01",
 reviewedAt:"2026-12-21T03:00:00Z",evidenceRef:"annotation://fixture/1",
 evidenceAudioSha256:hash,expectedAudioSha256:hash,evidenceSourceType:"explicit_consent",
 reviewMethod:"human_audio_video_review",rightsConfirmed:true,consentConfirmed:true};

test("DH62 requires a human declaration and matching audio hash before approval",()=>{
 const result=createDH62ReviewDecision(approval);
 const entry=result.mappingSet.entries[0];
 assert.equal(entry.status,"approved");
 assert.equal(entry.reviewEvidenceStatus,"DECLARATIONS_ONLY");
 assert.equal(entry.evidenceAudioSha256,hash);
 assert.equal(result.limitations.length,3);
});
test("DH62 rejects missing reviewer, rights, consent, evidence, or mismatched audio",()=>{
 for(const patch of [
  {reviewerId:""},{rightsConfirmed:false},{consentConfirmed:false},{evidenceRef:""},
  {evidenceAudioSha256:other},{expectedAudioSha256:other},{reviewMethod:"automatic_model"}
 ])assert.throws(()=>createDH62ReviewDecision({...approval,...patch}),/DH62_APPROVAL_EVIDENCE/);
});
test("DH62 can record a rejection with a reason and reopen it only to candidate review",()=>{
 const rejected=createDH62ReviewDecision({...approval,decision:"reject",rejectionReason:"Observed mouth shape does not match"});
 assert.equal(rejected.mappingSet.entries[0].status,"rejected");
 assert.throws(()=>createDH62ReviewDecision({...approval,mappingSet:rejected.mappingSet}),/REJECTED_ENTRY_REQUIRES_REOPEN/);
 const reopened=createDH62ReviewDecision({mappingSet:rejected.mappingSet,phone:"b",decision:"needs_review"});
 assert.equal(reopened.mappingSet.entries[0].status,"candidate");
 assert.equal("rejectionReason" in reopened.mappingSet.entries[0],false);
});
test("DH62 does not mutate the original registry",()=>{
 const input=fixture(),result=createDH62ReviewDecision({...approval,mappingSet:input});
 assert.equal(input.entries[0].status,"candidate");
 assert.equal(result.mappingSet.entries[0].status,"approved");
});
test("DH62 exports declaration-only bundles with distinct per-entry corpus audio hashes",()=>{
 const base=fixture();
 base.entries.push({phone:"a",viseme:"vowel_a",status:"candidate",sourceType:"linguistic_hypothesis",rationale:"candidate only"});
 const approvedB=createDH62ReviewDecision({...approval,mappingSet:base}).mappingSet;
 const approvedBoth=createDH62ReviewDecision({
  ...approval,mappingSet:approvedB,phone:"a",evidenceRef:"annotation://fixture/2",
  evidenceAudioSha256:other,expectedAudioSha256:other
 }).mappingSet;
 const bundle=createDH62ReviewBundle({
  mappingSet:approvedBoth,sourceAudioSha256:hash,
  createdAt:"2026-12-21T03:01:00Z",createdBy:"reviewer-01"
 });
 assert.equal(bundle.verificationLevel,"DECLARATIONS_ONLY");
 assert.equal(bundle.independentlyVerified,false);
 assert.equal(bundle.entryEvidenceAudioSha256.length,2);
 assert.deepEqual(new Set(bundle.entryEvidenceAudioSha256.map(item=>item.evidenceAudioSha256)),new Set([hash,other]));
 assert.equal(bundle.reviewSessionAudioSha256,hash);
 const invalid=structuredClone(approvedBoth);
 invalid.entries[1].evidenceAudioSha256="not-a-hash";
 assert.throws(()=>createDH62ReviewBundle({
  mappingSet:invalid,sourceAudioSha256:hash,
  createdAt:"2026-12-21T03:01:00Z",createdBy:"reviewer-01"
 }),/APPROVED_ENTRY_EVIDENCE_INCOMPLETE/);
});
