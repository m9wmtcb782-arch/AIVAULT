import test from "node:test";
import assert from "node:assert/strict";
import { auditDh81AnnotationQuality } from "./dh81-audio-review-quality-audit.mjs";
import { assessDh82CalibrationReadiness } from "./dh82-dh77-calibration-readiness-gate.mjs";
const policy={minimumPairCount:4,minimumUniqueSourceGroupCount:4,minimumDecisiveAgreementRate:.75,minimumCohenKappa:.6,maximumPendingAdjudicationRate:0};
function fixture(){
 const pairs=[
  {pairId:"p1",duplicate:true,distance:.1,sourceGroupIds:["g1"]},
  {pairId:"p2",duplicate:false,distance:.8,sourceGroupIds:["g2","g3"]},
  {pairId:"p3",duplicate:true,distance:.2,sourceGroupIds:["g4"]},
  {pairId:"p4",duplicate:false,distance:.9,sourceGroupIds:["g5","g6"]}
 ];
 const auditInput=pairs.map((p,i)=>({pairId:p.pairId,sourceGroupIds:p.sourceGroupIds,pairDistance:p.distance,annotations:[{reviewerId:"r1",label:p.duplicate?"SAME_PERFORMANCE":"DIFFERENT_PERFORMANCE"},{reviewerId:"r2",label:p.duplicate?"SAME_PERFORMANCE":"DIFFERENT_PERFORMANCE"}]}));
 return {pairs,audit:auditDh81AnnotationQuality({pairs:auditInput,minimumPairCount:2,minimumUniqueSourceGroups:2})};
}
test("allows DH-77 review only when audited labels and group provenance match",()=>{
 const {pairs,audit}=fixture();
 const result=assessDh82CalibrationReadiness({auditReport:audit,calibrationPairs:pairs.slice(0,2),holdoutPairs:pairs.slice(2),policy});
 assert.equal(result.status,"READY_FOR_DH77_CALIBRATION_REVIEW");
 assert.equal(result.matchedPairCount,4);
});
test("blocks pair label and source-group mismatch",()=>{
 const {pairs,audit}=fixture(),cal=[{...pairs[0],duplicate:false,sourceGroupIds:["g1","g1b"]}],hold=pairs.slice(2);
 const result=assessDh82CalibrationReadiness({auditReport:audit,calibrationPairs:cal,holdoutPairs:hold,policy});
 assert.ok(result.blockedReasons.includes("PAIR_LABEL_OR_SOURCE_GROUP_MISMATCH"));
});
test("blocks source-group leakage across calibration and holdout",()=>{
 const {pairs,audit}=fixture(),hold=[{...pairs[2],sourceGroupIds:["g1"]},pairs[3]];
 assert.throws(()=>assessDh82CalibrationReadiness({auditReport:audit,calibrationPairs:pairs.slice(0,2),holdoutPairs:hold,policy}),/SOURCE_GROUP_LEAKAGE/);
});
test("blocks unresolved or missing audit evidence",()=>{
 const {pairs,audit}=fixture();
 const altered={...audit,pairEvidence:audit.pairEvidence.filter(x=>x.pairId!=="p4")};
 const result=assessDh82CalibrationReadiness({auditReport:altered,calibrationPairs:pairs.slice(0,2),holdoutPairs:pairs.slice(2),policy});
 assert.ok(result.blockedReasons.includes("PAIR_MISSING_FROM_DH81_AUDIT"));
});
test("blocks when caller policy quality thresholds are not met",()=>{
 const {pairs,audit}=fixture();
 const strict={...policy,minimumCohenKappa:.99,minimumDecisiveAgreementRate:1,minimumUniqueSourceGroupCount:7};
 const result=assessDh82CalibrationReadiness({auditReport:audit,calibrationPairs:pairs.slice(0,2),holdoutPairs:pairs.slice(2),policy:strict});
 assert.equal(result.status,"BLOCKED");
});
test("accepts disputed pair only after third-party adjudication label is supplied",()=>{
 const pairs=[{pairId:"p1",duplicate:true,distance:.1,sourceGroupIds:["g1"]},{pairId:"p2",duplicate:false,distance:.8,sourceGroupIds:["g2","g3"]}];
 const input=[
  {pairId:"p1",sourceGroupIds:["g1"],pairDistance:.1,adjudicationStatus:"ADJUDICATED_BY_HUMAN",finalAdjudicatedLabel:"SAME_PERFORMANCE",annotations:[{reviewerId:"a",label:"SAME_PERFORMANCE"},{reviewerId:"b",label:"DIFFERENT_PERFORMANCE"}]},
  {pairId:"p2",sourceGroupIds:["g2","g3"],pairDistance:.8,annotations:[{reviewerId:"a",label:"DIFFERENT_PERFORMANCE"},{reviewerId:"b",label:"DIFFERENT_PERFORMANCE"}]}
 ];
 const audit=auditDh81AnnotationQuality({pairs:input,minimumPairCount:2,minimumUniqueSourceGroups:2});
 const result=assessDh82CalibrationReadiness({auditReport:audit,calibrationPairs:pairs.slice(0,1),holdoutPairs:pairs.slice(1),policy:{...policy,minimumPairCount:2,minimumUniqueSourceGroupCount:3,minimumDecisiveAgreementRate:.5,minimumCohenKappa:-1}});
 assert.equal(result.status,"READY_FOR_DH77_CALIBRATION_REVIEW");
});

test("blocks malformed DH-81 pair-level reviewer evidence",()=>{
 const {pairs,audit}=fixture();
 const altered={...audit,pairEvidence:audit.pairEvidence.map((e,i)=>i===0?{...e,reviewerLabels:[]}:e)};
 assert.throws(()=>assessDh82CalibrationReadiness({auditReport:altered,calibrationPairs:pairs.slice(0,2),holdoutPairs:pairs.slice(2),policy}),/DH81_PAIR_EVIDENCE_REVIEWERS_INVALID/);
});
test("requires DH-81 decisive agreement count instead of treating missing data as zero",()=>{
 const {pairs,audit}=fixture();
 const altered={...audit,rawAgreement:{...audit.rawAgreement,decisiveAgreementPairs:undefined}};
 const result=assessDh82CalibrationReadiness({auditReport:altered,calibrationPairs:pairs.slice(0,2),holdoutPairs:pairs.slice(2),policy});
 assert.ok(result.blockedReasons.includes("DECISIVE_AGREEMENT_BELOW_POLICY"));
});

test("blocks a distance that differs from the DH-78 audited source distance",()=>{
 const {pairs,audit}=fixture();
 const altered={...audit,pairEvidence:audit.pairEvidence.map((e,i)=>i===0?{...e,pairDistance:.999}:e)};
 const result=assessDh82CalibrationReadiness({auditReport:altered,calibrationPairs:pairs.slice(0,2),holdoutPairs:pairs.slice(2),policy});
 assert.ok(result.blockedReasons.includes("PAIR_DISTANCE_MISSING_OR_MISMATCHED"));
 assert.deepEqual(result.distanceMismatchPairIds,["p1"]);
});
test("blocks adjudicated evidence without a decisive final label",()=>{
 const pairs=[{pairId:"p1",duplicate:true,distance:.1,sourceGroupIds:["g1"]},{pairId:"p2",duplicate:false,distance:.8,sourceGroupIds:["g2","g3"]}];
 const input=[
  {pairId:"p1",sourceGroupIds:["g1"],pairDistance:.1,adjudicationStatus:"ADJUDICATED_BY_HUMAN",annotations:[{reviewerId:"a",label:"SAME_PERFORMANCE"},{reviewerId:"b",label:"DIFFERENT_PERFORMANCE"}]},
  {pairId:"p2",sourceGroupIds:["g2","g3"],pairDistance:.8,annotations:[{reviewerId:"a",label:"DIFFERENT_PERFORMANCE"},{reviewerId:"b",label:"DIFFERENT_PERFORMANCE"}]}
 ];
 const audit=auditDh81AnnotationQuality({pairs:input,minimumPairCount:2,minimumUniqueSourceGroups:2});
 assert.throws(()=>assessDh82CalibrationReadiness({auditReport:audit,calibrationPairs:pairs.slice(0,1),holdoutPairs:pairs.slice(1),policy:{...policy,minimumPairCount:2,minimumUniqueSourceGroupCount:3,minimumDecisiveAgreementRate:.5,minimumCohenKappa:-1}}),/DH81_ADJUDICATED_FINAL_LABEL_REQUIRED/);
});

test("blocks exact SHA-256 cases from DTW threshold readiness",()=>{
 const {pairs,audit}=fixture();
 const exact=[...pairs];
 exact[0]={...exact[0],candidateKind:"EXACT_SOURCE_HASH_MATCH",distance:0};
 assert.throws(()=>assessDh82CalibrationReadiness({
  auditReport:audit,calibrationPairs:exact.slice(0,2),holdoutPairs:exact.slice(2),policy
 }),/CALIBRATION_EXACT_HASH_EXCLUDED_FROM_DTW_CALIBRATION/);
});
test("blocks an exact-hash audit record mislabeled as a DTW calibration pair",()=>{
 const {pairs,audit}=fixture();
 const altered={...audit,pairEvidence:audit.pairEvidence.map((e,i)=>i===0?{...e,candidateKind:"EXACT_SOURCE_HASH_MATCH",pairDistance:0}:e)};
 const result=assessDh82CalibrationReadiness({
  auditReport:altered,calibrationPairs:pairs.slice(0,2),holdoutPairs:pairs.slice(2),policy
 });
 assert.ok(result.blockedReasons.includes("PAIR_LABEL_OR_SOURCE_GROUP_MISMATCH"));
});

test("requires the DH-81 report to cover exactly the DTW calibration and holdout pair set",()=>{
 const {pairs,audit}=fixture();
 const extra={pairId:"unrelated-exact",sourceGroupIds:["g-extra"],pairDistance:0,candidateKind:"EXACT_SOURCE_HASH_MATCH",reviewerLabels:[{reviewerId:"r1",label:"SAME_PERFORMANCE"},{reviewerId:"r2",label:"SAME_PERFORMANCE"}],adjudicationStatus:"NONE",finalAdjudicatedLabel:null};
 const altered={...audit,pairCount:5,uniqueSourceGroupCount:7,pairEvidence:[...audit.pairEvidence,extra]};
 const result=assessDh82CalibrationReadiness({auditReport:altered,calibrationPairs:pairs.slice(0,2),holdoutPairs:pairs.slice(2),policy});
 assert.ok(result.blockedReasons.includes("DH81_AUDIT_PAIR_SET_MISMATCH"));
 assert.ok(result.blockedReasons.includes("DH81_EXACT_HASH_EVIDENCE_NOT_ALLOWED"));
});
