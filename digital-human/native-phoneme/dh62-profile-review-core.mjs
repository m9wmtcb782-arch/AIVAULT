import {compileDH56MandarinVisemeMap} from "./dh56-mandarin-darkstar-profile-map.mjs";
const HASH64=/^[a-f0-9]{64}$/i;
const EVIDENCE_TYPES=new Set(["original_recording","explicit_consent","public_domain","licensed"]);
const REVIEW_METHODS=new Set(["human_audio_video_review","human_frame_annotation"]);
const APPROVAL_FIELDS=["reviewedBy","reviewedAt","evidenceRef","evidenceAudioSha256","evidenceSourceType","reviewMethod","rightsConfirmed","consentConfirmed"];
function fail(code,Type=TypeError){throw new Type(code);}
function normalizePhone(phone){return String(phone??"").normalize("NFC").trim().toLowerCase();}
function clearApproval(entry){
 for(const key of APPROVAL_FIELDS)delete entry[key];
}
function refreshMappingStatus(mappingSet){
 const hasApproved=(mappingSet.entries??[]).some(entry=>entry.status==="approved");
 mappingSet.mappingStatus=hasApproved?"HUMAN_REVIEWED_ENTRIES_PRESENT":"CANDIDATE_NOT_APPROVED";
}
function validateProfile(profile,bindingManifest){
 if(!profile||typeof profile!=="object"||Array.isArray(profile))fail("DH62_PROFILE_REQUIRED");
 const allowed=new Set(bindingManifest?.bindings?.map(x=>x?.channel).filter(Boolean)??[]);
 if(!allowed.size)fail("DH62_BINDING_MANIFEST_REQUIRED");
 for(const [channel,weight] of Object.entries(profile)){
  if(!allowed.has(channel))fail("DH62_PROFILE_CHANNEL_NOT_BOUND_"+channel);
  if(!Number.isFinite(weight)||weight<0||weight>1)fail("DH62_PROFILE_WEIGHT_INVALID_"+channel,RangeError);
 }
}
function validateApproval(evidence){
 if(!evidence||typeof evidence!=="object"||Array.isArray(evidence)||
  typeof evidence.reviewedBy!=="string"||!evidence.reviewedBy.trim()||
  typeof evidence.reviewedAt!=="string"||!Number.isFinite(Date.parse(evidence.reviewedAt))||
  typeof evidence.evidenceRef!=="string"||!evidence.evidenceRef.trim()||
  !HASH64.test(evidence.evidenceAudioSha256??"")||
  !EVIDENCE_TYPES.has(evidence.evidenceSourceType)||
  !REVIEW_METHODS.has(evidence.reviewMethod)||
  evidence.rightsConfirmed!==true||evidence.consentConfirmed!==true)
  fail("DH62_APPROVAL_EVIDENCE_INCOMPLETE");
}
export function updateDH62Profile(mappingSet,profileName,nextProfile,bindingManifest){
 if(!mappingSet?.profiles||!Object.hasOwn(mappingSet.profiles,profileName))fail("DH62_PROFILE_NOT_FOUND");
 validateProfile(nextProfile,bindingManifest);
 const old=JSON.stringify(mappingSet.profiles[profileName]);
 const next=JSON.stringify(nextProfile);
 let downgradedCount=0;
 if(old!==next){
  for(const entry of mappingSet.entries??[]){
   if(entry.viseme===profileName&&entry.status==="approved"){
    entry.status="candidate";clearApproval(entry);downgradedCount++;
   }
  }
 }
 mappingSet.profiles[profileName]={...nextProfile};
 refreshMappingStatus(mappingSet);
 return {profileName,changed:old!==next,downgradedCount};
}
export function approveDH62PhoneEntry(mappingSet,phone,evidence,bindingManifest,corpusManifest){
 const normalized=normalizePhone(phone);
 const entry=mappingSet?.entries?.find(item=>normalizePhone(item.phone)===normalized);
 if(!entry)fail("DH62_PHONE_ENTRY_NOT_FOUND");
 validateApproval(evidence);
 if(!mappingSet.profiles?.[entry.viseme])fail("DH62_ENTRY_PROFILE_NOT_FOUND");
 validateProfile(mappingSet.profiles[entry.viseme],bindingManifest);
 const before={...entry};
 Object.assign(entry,evidence,{status:"approved"});
 delete entry.rejectionReason;
 try{compileDH56MandarinVisemeMap(mappingSet,bindingManifest,{corpusManifest});}
 catch(error){Object.keys(entry).forEach(key=>delete entry[key]);Object.assign(entry,before);throw error;}
 refreshMappingStatus(mappingSet);
 return {phone:normalized,status:entry.status,viseme:entry.viseme};
}
export function rejectDH62PhoneEntry(mappingSet,phone,rejectionReason){
 const normalized=normalizePhone(phone);
 const entry=mappingSet?.entries?.find(item=>normalizePhone(item.phone)===normalized);
 if(!entry)fail("DH62_PHONE_ENTRY_NOT_FOUND");
 if(typeof rejectionReason!=="string"||!rejectionReason.trim())fail("DH62_REJECTION_REASON_REQUIRED");
 entry.status="rejected";entry.rejectionReason=rejectionReason.trim();clearApproval(entry);
 refreshMappingStatus(mappingSet);
 return {phone:normalized,status:entry.status};
}
export function validateDH62MappingExport(mappingSet,bindingManifest,corpusManifest){
 const compiled=compileDH56MandarinVisemeMap(mappingSet,bindingManifest,{corpusManifest});
 return {mappingSet:structuredClone(mappingSet),compiled,
  approvedCount:compiled.summary.approvedCount,candidateCount:compiled.summary.candidateCount,
  rejectedCount:compiled.summary.rejectedCount};
}

export function assignDH62ProfileToPhone(mappingSet,phone,profileName){
 const normalized=normalizePhone(phone);
 const entry=mappingSet?.entries?.find(item=>normalizePhone(item.phone)===normalized);
 if(!entry)fail("DH62_PHONE_ENTRY_NOT_FOUND");
 if(!Object.hasOwn(mappingSet.profiles??{},profileName))fail("DH62_PROFILE_NOT_FOUND");
 const changed=entry.viseme!==profileName;
 if(changed){entry.viseme=profileName;entry.status="candidate";delete entry.rejectionReason;clearApproval(entry);}
 refreshMappingStatus(mappingSet);
 return {phone:normalized,viseme:profileName,changed,status:entry.status};
}
