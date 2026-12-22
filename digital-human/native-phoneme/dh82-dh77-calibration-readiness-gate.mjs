/**
 * DH-82: readiness gate between human annotation audit (DH-81) and DH-77.
 * Validates caller-supplied labelled calibration/holdout pairs against audit evidence.
 * Does not choose thresholds or mutate DH-76/DH-74.
 */
const finite=Number.isFinite;
const LABELS=new Set(["SAME_PERFORMANCE","DIFFERENT_PERFORMANCE"]);
function assert(ok,code){if(!ok)throw new TypeError(code);}
function nonEmpty(v){return typeof v==="string"&&v.trim().length>0;}
function validatePartition(pairs,name){
 assert(Array.isArray(pairs)&&pairs.length>0,name+"_PAIRS_REQUIRED");
 const ids=new Set(),groups=new Set();
 const rows=pairs.map(p=>{
  assert(p&&nonEmpty(p.pairId),name+"_PAIR_ID_INVALID");
  const id=p.pairId.trim();assert(!ids.has(id),name+"_PAIR_ID_DUPLICATE");ids.add(id);
  assert(typeof p.duplicate==="boolean",name+"_LABEL_INVALID");
  assert(finite(p.distance)&&p.distance>=0,name+"_DISTANCE_INVALID");
  const candidateKind=p.candidateKind??"DTW_FEATURE_DISTANCE";
  assert(candidateKind==="DTW_FEATURE_DISTANCE"||candidateKind==="EXACT_SOURCE_HASH_MATCH",name+"_CANDIDATE_KIND_INVALID");
  assert(candidateKind!=="EXACT_SOURCE_HASH_MATCH",name+"_EXACT_HASH_EXCLUDED_FROM_DTW_CALIBRATION");
  assert(Array.isArray(p.sourceGroupIds)&&p.sourceGroupIds.length===(p.duplicate?1:2),name+"_GROUPS_INVALID");
  const local=new Set();
  for(const raw of p.sourceGroupIds){assert(nonEmpty(raw),name+"_GROUP_ID_INVALID");const g=raw.trim();assert(!local.has(g),name+"_GROUP_DUPLICATE");local.add(g);groups.add(g);}
  return {...p,pairId:id,candidateKind,sourceGroupIds:[...local].sort()};
 });
 return {rows,ids,groups};
}
function resolvedLabel(evidence){
 if(evidence.adjudicationStatus==="ADJUDICATED_BY_HUMAN"){
  return LABELS.has(evidence.finalAdjudicatedLabel)?evidence.finalAdjudicatedLabel:null;
 }
 const labels=new Set(evidence.reviewerLabels.map(x=>x.label));
 if(labels.size===1&&LABELS.has([...labels][0]))return [...labels][0];
 return null;
}
export function assessDh82CalibrationReadiness({
 auditReport,calibrationPairs,holdoutPairs,policy
}={}){
 assert(auditReport?.schema==="DH81_ANNOTATION_QUALITY_AUDIT_V1","DH81_AUDIT_REQUIRED");
 assert(auditReport.status==="DESCRIPTIVE_QUALITY_AUDIT_NOT_GROUND_TRUTH","DH81_AUDIT_STATUS_INVALID");
 assert(Array.isArray(auditReport.pairEvidence),"DH81_PAIR_EVIDENCE_REQUIRED");
 assert(policy&&Number.isInteger(policy.minimumPairCount)&&policy.minimumPairCount>=2,"MINIMUM_PAIR_COUNT_REQUIRED");
 assert(Number.isInteger(policy.minimumUniqueSourceGroupCount)&&policy.minimumUniqueSourceGroupCount>=2,"MINIMUM_SOURCE_GROUP_COUNT_REQUIRED");
 assert(finite(policy.minimumDecisiveAgreementRate)&&policy.minimumDecisiveAgreementRate>=0&&policy.minimumDecisiveAgreementRate<=1,"MINIMUM_DECISIVE_AGREEMENT_INVALID");
 assert(finite(policy.minimumCohenKappa)&&policy.minimumCohenKappa>=-1&&policy.minimumCohenKappa<=1,"MINIMUM_COHEN_KAPPA_INVALID");
 assert(finite(policy.maximumPendingAdjudicationRate)&&policy.maximumPendingAdjudicationRate>=0&&policy.maximumPendingAdjudicationRate<=1,"MAXIMUM_PENDING_RATE_INVALID");

 const calibration=validatePartition(calibrationPairs,"CALIBRATION");
 const holdout=validatePartition(holdoutPairs,"HOLDOUT");
 for(const id of calibration.ids)assert(!holdout.ids.has(id),"PAIR_ID_CROSSES_SPLITS");
 for(const group of calibration.groups)assert(!holdout.groups.has(group),"SOURCE_GROUP_LEAKAGE");
 const evidenceById=new Map();
 for(const evidence of auditReport.pairEvidence){
  assert(nonEmpty(evidence.pairId),"DH81_PAIR_EVIDENCE_PAIR_ID_INVALID");
  const evidenceId=evidence.pairId.trim();
  assert(!evidenceById.has(evidenceId),"DH81_PAIR_EVIDENCE_DUPLICATE");
  assert(Array.isArray(evidence.sourceGroupIds)&&evidence.sourceGroupIds.length>0,"DH81_PAIR_EVIDENCE_GROUPS_INVALID");
  const evidenceGroups=evidence.sourceGroupIds.map(g=>{assert(nonEmpty(g),"DH81_PAIR_EVIDENCE_GROUP_ID_INVALID");return g.trim();});
  assert(new Set(evidenceGroups).size===evidenceGroups.length,"DH81_PAIR_EVIDENCE_GROUP_DUPLICATE");
  assert(Array.isArray(evidence.reviewerLabels)&&evidence.reviewerLabels.length>=2,"DH81_PAIR_EVIDENCE_REVIEWERS_INVALID");
  const reviewerIds=new Set();
  for(const rating of evidence.reviewerLabels){
   assert(rating&&nonEmpty(rating.reviewerId)&&(LABELS.has(rating.label)||rating.label==="UNCERTAIN"),"DH81_PAIR_EVIDENCE_RATING_INVALID");
   const reviewerId=rating.reviewerId.trim();
   assert(!reviewerIds.has(reviewerId),"DH81_PAIR_EVIDENCE_REVIEWER_DUPLICATE");
   reviewerIds.add(reviewerId);
  }
  assert(["NONE","PENDING_ADJUDICATION","ADJUDICATED_BY_HUMAN"].includes(evidence.adjudicationStatus),"DH81_PAIR_EVIDENCE_ADJUDICATION_STATUS_INVALID");
  assert(evidence.finalAdjudicatedLabel==null||LABELS.has(evidence.finalAdjudicatedLabel),"DH81_PAIR_EVIDENCE_FINAL_LABEL_INVALID");
  assert(evidence.adjudicationStatus==="ADJUDICATED_BY_HUMAN"||evidence.finalAdjudicatedLabel==null,"DH81_PAIR_EVIDENCE_FINAL_LABEL_WITHOUT_ADJUDICATION");
  assert(evidence.adjudicationStatus!=="ADJUDICATED_BY_HUMAN"||LABELS.has(evidence.finalAdjudicatedLabel),"DH81_ADJUDICATED_FINAL_LABEL_REQUIRED");
  const evidenceCandidateKind=evidence.candidateKind??"DTW_FEATURE_DISTANCE";
  assert(evidenceCandidateKind==="DTW_FEATURE_DISTANCE"||evidenceCandidateKind==="EXACT_SOURCE_HASH_MATCH","DH81_PAIR_EVIDENCE_CANDIDATE_KIND_INVALID");
  evidenceById.set(evidenceId,{...evidence,pairId:evidenceId,candidateKind:evidenceCandidateKind,sourceGroupIds:evidenceGroups,reviewerLabels:evidence.reviewerLabels.map(r=>({...r,reviewerId:r.reviewerId.trim()}))});
 }
 const all=[...calibration.rows,...holdout.rows];
 const allPairIds=new Set(all.map(pair=>pair.pairId));
 const missing=[],mismatch=[],unresolved=[],distanceMismatch=[];
 for(const pair of all){
  const evidence=evidenceById.get(pair.pairId);
  if(!evidence){missing.push(pair.pairId);continue;}
  if(JSON.stringify([...evidence.sourceGroupIds].sort())!==JSON.stringify(pair.sourceGroupIds)||evidence.candidateKind!==pair.candidateKind){mismatch.push(pair.pairId);continue;}
  if(!finite(evidence.pairDistance)||evidence.pairDistance<0){distanceMismatch.push(pair.pairId);continue;}
  if(evidence.pairDistance!==pair.distance){distanceMismatch.push(pair.pairId);continue;}
  const label=resolvedLabel(evidence);
  if(label===null){unresolved.push(pair.pairId);continue;}
  const expected=pair.duplicate?"SAME_PERFORMANCE":"DIFFERENT_PERFORMANCE";
  if(label!==expected)mismatch.push(pair.pairId);
 }
 const blockedReasons=[];
 if(evidenceById.size!==auditReport.pairCount)blockedReasons.push("DH81_PAIR_EVIDENCE_COUNT_MISMATCH");
 if(evidenceById.size!==all.length||[...evidenceById.keys()].some(id=>!allPairIds.has(id)))blockedReasons.push("DH81_AUDIT_PAIR_SET_MISMATCH");
 if([...evidenceById.values()].some(e=>e.candidateKind==="EXACT_SOURCE_HASH_MATCH"))blockedReasons.push("DH81_EXACT_HASH_EVIDENCE_NOT_ALLOWED");
 if(auditReport.pairCount<policy.minimumPairCount)blockedReasons.push("AUDIT_PAIR_COUNT_BELOW_POLICY");
 if(auditReport.uniqueSourceGroupCount<policy.minimumUniqueSourceGroupCount)blockedReasons.push("AUDIT_SOURCE_GROUP_COUNT_BELOW_POLICY");
 const decisiveCount=auditReport.rawAgreement?.decisiveAgreementPairs;
 const decisiveRate=Number.isInteger(decisiveCount)&&decisiveCount>=0&&decisiveCount<=auditReport.pairCount?decisiveCount/auditReport.pairCount:NaN;
 if(!finite(decisiveRate)||decisiveRate<policy.minimumDecisiveAgreementRate)blockedReasons.push("DECISIVE_AGREEMENT_BELOW_POLICY");
 const kappas=(auditReport.cohenKappa||[]).map(x=>x.kappa);
 if(!kappas.length||kappas.some(x=>!finite(x))||Math.min(...kappas)<policy.minimumCohenKappa)blockedReasons.push("COHEN_KAPPA_BELOW_OR_UNDEFINED");
 const pendingRate=auditReport.adjudication?.pendingRate;
 if(!finite(pendingRate)||pendingRate>policy.maximumPendingAdjudicationRate)blockedReasons.push("PENDING_ADJUDICATION_RATE_ABOVE_POLICY");
 if(missing.length)blockedReasons.push("PAIR_MISSING_FROM_DH81_AUDIT");
 if(mismatch.length)blockedReasons.push("PAIR_LABEL_OR_SOURCE_GROUP_MISMATCH");
 if(unresolved.length)blockedReasons.push("PAIR_LABEL_UNRESOLVED");
 if(distanceMismatch.length)blockedReasons.push("PAIR_DISTANCE_MISSING_OR_MISMATCHED");
 return Object.freeze({
  schema:"DH82_DH77_CALIBRATION_READINESS_V1",
  status:blockedReasons.length?"BLOCKED":"READY_FOR_DH77_CALIBRATION_REVIEW",
  ready:blockedReasons.length===0,
  calibration:{pairCount:calibration.rows.length,uniqueSourceGroupCount:calibration.groups.size},
  holdout:{pairCount:holdout.rows.length,uniqueSourceGroupCount:holdout.groups.size},
  matchedPairCount:all.length-missing.length,
  missingPairIds:missing,mismatchedPairIds:mismatch,unresolvedPairIds:unresolved,distanceMismatchPairIds:distanceMismatch,
  policy:{...policy},
  blockedReasons,
  limitations:[
   "A READY result confirms contract and caller-selected policy checks only; it does not establish label truth, statistical power, or production suitability.",
   "Cohen kappa and decisive agreement thresholds are caller policies, not universal scientific cutoffs.",
   "The gate trusts DH-81 inputs and caller-supplied source-group provenance; it does not authenticate reviewers or inspect audio.",
   "The gate does not compute DH-76 distances, select a threshold, or change DH-74/DH-76 state."
  ]
 });
}
