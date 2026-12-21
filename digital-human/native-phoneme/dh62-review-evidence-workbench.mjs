/**
 * DH-62 — explicit human-review evidence workbench.
 * Creates local review decisions; it does not verify evidence authenticity or rights.
 */
const HASH64 = /^[a-f0-9]{64}$/i;
const EVIDENCE_TYPES = new Set(["original_recording","explicit_consent","public_domain","licensed"]);
const REVIEW_METHODS = new Set(["human_audio_video_review","human_frame_annotation"]);
const DECISIONS = new Set(["approve","reject","needs_review"]);
function fail(code){throw new TypeError(code);}
function clean(value){return typeof value==="string"?value.trim():"";}

export function createDH62ReviewDecision({
  mappingSet, phone, decision, reviewerId, reviewedAt, evidenceRef,
  evidenceAudioSha256, expectedAudioSha256, evidenceSourceType, reviewMethod,
  rightsConfirmed, consentConfirmed, rejectionReason
}={}){
  if(!mappingSet||!Array.isArray(mappingSet.entries))fail("DH62_MAPPING_SET_REQUIRED");
  const normalized=clean(phone).normalize("NFC").toLowerCase();
  const index=mappingSet.entries.findIndex(entry=>clean(entry.phone).normalize("NFC").toLowerCase()===normalized);
  if(index<0)fail("DH62_PHONE_NOT_FOUND");
  if(!DECISIONS.has(decision))fail("DH62_DECISION_INVALID");
  const original=mappingSet.entries[index];
  if(original.status==="rejected"&&decision!=="needs_review")fail("DH62_REJECTED_ENTRY_REQUIRES_REOPEN");
  const next={...original};
  if(decision==="needs_review"){
    next.status="candidate";
    next.sourceType="linguistic_hypothesis";
    delete next.reviewedBy;delete next.reviewedAt;delete next.evidenceRef;
    delete next.evidenceAudioSha256;delete next.evidenceSourceType;
    delete next.reviewMethod;delete next.rightsConfirmed;delete next.consentConfirmed;
    delete next.rejectionReason;
  }else if(decision==="reject"){
    if(!clean(reviewerId)||!clean(reviewedAt)||!Number.isFinite(Date.parse(reviewedAt))||!clean(rejectionReason))
      fail("DH62_REJECTION_EVIDENCE_INCOMPLETE");
    next.status="rejected";
    next.rejectionReason=clean(rejectionReason);
    next.reviewedBy=clean(reviewerId);
    next.reviewedAt=new Date(reviewedAt).toISOString();
    delete next.evidenceRef;delete next.evidenceAudioSha256;delete next.evidenceSourceType;
    delete next.reviewMethod;delete next.rightsConfirmed;delete next.consentConfirmed;
  }else{
    if(!clean(reviewerId)||!clean(reviewedAt)||!Number.isFinite(Date.parse(reviewedAt))||
       !clean(evidenceRef)||!HASH64.test(evidenceAudioSha256??"")||
       !HASH64.test(expectedAudioSha256??"")||
       evidenceAudioSha256.toLowerCase()!==expectedAudioSha256.toLowerCase()||
       !EVIDENCE_TYPES.has(evidenceSourceType)||!REVIEW_METHODS.has(reviewMethod)||
       rightsConfirmed!==true||consentConfirmed!==true)
      fail("DH62_APPROVAL_EVIDENCE_INCOMPLETE_OR_AUDIO_HASH_MISMATCH");
    next.status="approved";
    next.sourceType=evidenceSourceType;
    next.reviewedBy=clean(reviewerId);
    next.reviewedAt=new Date(reviewedAt).toISOString();
    next.evidenceRef=clean(evidenceRef);
    next.evidenceAudioSha256=evidenceAudioSha256.toLowerCase();
    next.evidenceSourceType=evidenceSourceType;
    next.reviewMethod=reviewMethod;
    next.rightsConfirmed=true;
    next.consentConfirmed=true;
    next.reviewEvidenceStatus="DECLARATIONS_ONLY";
    delete next.rejectionReason;
  }
  const entries=mappingSet.entries.slice();
  entries[index]=next;
  return {
    mappingSet:{...mappingSet,entries},
    decision:{phone:normalized,decision,reviewEvidenceStatus:decision==="approve"?"DECLARATIONS_ONLY":"HUMAN_REVIEW_DECLARED"},
    limitations:["Evidence authenticity is not independently verified.","Rights and consent are reviewer declarations, not legal verification.","The audio hash only proves byte identity, not that the evidence supports the phoneme decision."]
  };
}

export function createDH62ReviewBundle({mappingSet,sourceAudioSha256,createdAt,createdBy}={}){
  if(!mappingSet||!Array.isArray(mappingSet.entries))fail("DH62_MAPPING_SET_REQUIRED");
  if(!HASH64.test(sourceAudioSha256??""))fail("DH62_SOURCE_AUDIO_HASH_REQUIRED");
  if(!clean(createdAt)||!Number.isFinite(Date.parse(createdAt))||!clean(createdBy))
    fail("DH62_BUNDLE_PROVENANCE_REQUIRED");
  const entries=mappingSet.entries.map(entry=>({...entry}));
  const entryEvidenceAudioSha256=[];
  for(const entry of entries){
    if(entry.status!=="approved")continue;
    if(!HASH64.test(entry.evidenceAudioSha256??"")||
       !clean(entry.evidenceRef)||!clean(entry.reviewedBy)||
       !clean(entry.reviewedAt)||!EVIDENCE_TYPES.has(entry.evidenceSourceType)||
       !REVIEW_METHODS.has(entry.reviewMethod)||
       entry.rightsConfirmed!==true||entry.consentConfirmed!==true){
      fail("DH62_APPROVED_ENTRY_EVIDENCE_INCOMPLETE_"+entry.phone);
    }
    entryEvidenceAudioSha256.push({
      phone:clean(entry.phone),
      evidenceRef:clean(entry.evidenceRef),
      evidenceAudioSha256:entry.evidenceAudioSha256.toLowerCase()
    });
  }
  return {
    schema:"aivault.dh62.review-bundle.v1",
    createdAt:new Date(createdAt).toISOString(),
    createdBy:clean(createdBy),
    sourceAudioSha256:sourceAudioSha256.toLowerCase(),
    reviewSessionAudioSha256:sourceAudioSha256.toLowerCase(),
    entryEvidenceAudioSha256,
    mappingSet:{...mappingSet,entries},
    verificationLevel:"DECLARATIONS_ONLY",
    independentlyVerified:false
  };
}
