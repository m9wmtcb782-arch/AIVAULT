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
  assert(Array.isArray(p.sourceGroupIds)&&p.sourceGroupIds.length===(p.duplicate?1:2),name+"_GROUPS_INVALID");
  const local=new Set();
  for(const raw of p.sourceGroupIds){assert(nonEmpty(raw),name+"_GROUP_ID_INVALID");const g=raw.trim();assert(!local.has(g),name+"_GROUP_DUPLICATE");local.add(g);groups.add(g);}
  return {...p,pairId:id,sourceGroupIds:[...local].sort()};
 });
 return {rows,ids,groups};
}
function resolvedLabel(evidence){
 const labels=new Set(evidence.reviewerLabels.map(x=>x.label));
 if(labels.size===1&&LABELS.has([...labels][0]))return [...labels][0];
 if(evidence.adjudicationStatus==="ADJUDICATED_BY_HUMAN"&&LABELS.has(evidence.finalAdjudicatedLabel))return evidence.finalAdjudicatedLabel;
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
  assert(nonEmpty(evidence.pairId)&&!evidenceById.has(evidence.pairId),"DH81_PAIR_EVIDENCE_DUPLICATE");
  evidenceById.set(evidence.pairId,evidence);
 }
 const all=[...calibration.rows,...holdout.rows];
 const missing=[],mismatch=[],unresolved=[];
 for(const pair of all){
  const evidence=evidenceById.get(pair.pairId);
  if(!evidence){missing.push(pair.pairId);continue;}
  if(JSON.stringify([...evidence.sourceGroupIds].sort())!==JSON.stringify(pair.sourceGroupIds)){mismatch.push(pair.pairId);continue;}
  const label=resolvedLabel(evidence);
  if(label===null){unresolved.push(pair.pairId);continue;}
  const expected=pair.duplicate?"SAME_PERFORMANCE":"DIFFERENT_PERFORMANCE";
  if(label!==expected)mismatch.push(pair.pairId);
 }
 const blockedReasons=[];
 if(evidenceById.size!==auditReport.pairCount)blockedReasons.push("DH81_PAIR_EVIDENCE_COUNT_MISMATCH");
 if(auditReport.pairCount<policy.minimumPairCount)blockedReasons.push("AUDIT_PAIR_COUNT_BELOW_POLICY");
 if(auditReport.uniqueSourceGroupCount<policy.minimumUniqueSourceGroupCount)blockedReasons.push("AUDIT_SOURCE_GROUP_COUNT_BELOW_POLICY");
 const decisiveRate=auditReport.rawAgreement?.decisiveAgreementPairs/auditReport.pairCount;
 if(!finite(decisiveRate)||decisiveRate<policy.minimumDecisiveAgreementRate)blockedReasons.push("DECISIVE_AGREEMENT_BELOW_POLICY");
 const kappas=(auditReport.cohenKappa||[]).map(x=>x.kappa);
 if(!kappas.length||kappas.some(x=>!finite(x))||Math.min(...kappas)<policy.minimumCohenKappa)blockedReasons.push("COHEN_KAPPA_BELOW_OR_UNDEFINED");
 const pendingRate=auditReport.adjudication?.pendingRate;
 if(!finite(pendingRate)||pendingRate>policy.maximumPendingAdjudicationRate)blockedReasons.push("PENDING_ADJUDICATION_RATE_ABOVE_POLICY");
 if(missing.length)blockedReasons.push("PAIR_MISSING_FROM_DH81_AUDIT");
 if(mismatch.length)blockedReasons.push("PAIR_LABEL_OR_SOURCE_GROUP_MISMATCH");
 if(unresolved.length)blockedReasons.push("PAIR_LABEL_UNRESOLVED");
 return Object.freeze({
  schema:"DH82_DH77_CALIBRATION_READINESS_V1",
  status:blockedReasons.length?"BLOCKED":"READY_FOR_DH77_CALIBRATION_REVIEW",
  ready:blockedReasons.length===0,
  calibration:{pairCount:calibration.rows.length,uniqueSourceGroupCount:calibration.groups.size},
  holdout:{pairCount:holdout.rows.length,uniqueSourceGroupCount:holdout.groups.size},
  matchedPairCount:all.length-missing.length,
  missingPairIds:missing,mismatchedPairIds:mismatch,unresolvedPairIds:unresolved,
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
