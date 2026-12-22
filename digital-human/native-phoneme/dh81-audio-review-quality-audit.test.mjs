import test from "node:test";
import assert from "node:assert/strict";
import { auditDh81AnnotationQuality, createDh81AuditPairFromDh78 } from "./dh81-audio-review-quality-audit.mjs";
import { createDh78Annotation, createDh78ExactHashAnnotation, adjudicateDh78Pair } from "./dh78-audio-pair-annotation-workbench.mjs";
import { createDh80HumanAdjudication } from "./dh80-human-adjudicator.mjs";
const pair=(id,a,b,extra={})=>({pairId:id,sourceGroupIds:["group-"+id],annotations:[{reviewerId:"r1",label:a},{reviewerId:"r2",label:b}],...extra});
test("calculates raw agreement, Cohen kappa, Fleiss kappa and distributions",()=>{
 const report=auditDh81AnnotationQuality({pairs:[pair("1","SAME_PERFORMANCE","SAME_PERFORMANCE"),pair("2","DIFFERENT_PERFORMANCE","DIFFERENT_PERFORMANCE"),pair("3","UNCERTAIN","UNCERTAIN")]});
 assert.equal(report.rawAgreement.proportion,1);
 assert.equal(report.cohenKappa[0].kappa,1);
 assert.equal(report.fleissKappa.kappa,1);
 assert.equal(report.labelDistribution.counts.UNCERTAIN,2);
});
test("reports disagreement and adjudication rates without replacing original labels",()=>{
 const report=auditDh81AnnotationQuality({pairs:[pair("1","SAME_PERFORMANCE","DIFFERENT_PERFORMANCE",{adjudicationStatus:"ADJUDICATED_BY_HUMAN"}),pair("2","UNCERTAIN","SAME_PERFORMANCE",{adjudicationStatus:"PENDING_ADJUDICATION"})]});
 assert.equal(report.rawAgreement.disagreeingOrUncertainPairs,2);
 assert.equal(report.adjudication.adjudicatedCount,1);
 assert.equal(report.adjudication.pendingCount,1);
 assert.equal(report.adjudication.adjudicatedRate,.5);
});
test("reports subgroup counts as descriptive and flags small partitions",()=>{
 const pairs=[pair("1","SAME_PERFORMANCE","SAME_PERFORMANCE",{subgroups:{genre:"pop"}}),pair("2","DIFFERENT_PERFORMANCE","DIFFERENT_PERFORMANCE",{subgroups:{genre:"rock"}})];
 const report=auditDh81AnnotationQuality({pairs,minimumPairCount:3});
 assert.equal(report.subgroupAnalysis.genre.pop.pairCount,1);
 assert.equal(report.subgroupAnalysis.genre.pop.warning,"BELOW_CONFIGURED_MINIMUM_PAIR_COUNT");
});
test("supports more than two raters with Fleiss kappa",()=>{
 const pairs=[{pairId:"1",sourceGroupIds:["g1"],annotations:[{reviewerId:"a",label:"SAME_PERFORMANCE"},{reviewerId:"b",label:"SAME_PERFORMANCE"},{reviewerId:"c",label:"SAME_PERFORMANCE"}]},{pairId:"2",sourceGroupIds:["g2"],annotations:[{reviewerId:"a",label:"DIFFERENT_PERFORMANCE"},{reviewerId:"b",label:"DIFFERENT_PERFORMANCE"},{reviewerId:"c",label:"DIFFERENT_PERFORMANCE"}]}];
 const report=auditDh81AnnotationQuality({pairs});
 assert.equal(report.fleissKappa.kappa,1);
 assert.equal(report.cohenKappa.length,3);
});
test("flags variable ratings per pair and still computes pairwise Cohen",()=>{
 const pairs=[pair("1","SAME_PERFORMANCE","SAME_PERFORMANCE"),{pairId:"2",sourceGroupIds:["g2"],annotations:[{reviewerId:"r1",label:"UNCERTAIN"},{reviewerId:"r2",label:"UNCERTAIN"},{reviewerId:"r3",label:"UNCERTAIN"}]}];
 const report=auditDh81AnnotationQuality({pairs});
 assert.equal(report.fleissKappa.status,"UNDEFINED_VARIABLE_RATINGS_PER_PAIR");
 assert.equal(report.cohenKappa.find(x=>x.reviewerA==="r1"&&x.reviewerB==="r2").pairCount,2);
});
test("validates duplicates, missing evidence, and invalid policy minimums",()=>{
 assert.throws(()=>auditDh81AnnotationQuality({pairs:[pair("1","SAME_PERFORMANCE","SAME_PERFORMANCE"),pair("1","SAME_PERFORMANCE","SAME_PERFORMANCE")]}),/PAIR_ID_DUPLICATE/);
 assert.throws(()=>auditDh81AnnotationQuality({pairs:[{pairId:"1",sourceGroupIds:["g"],annotations:[{reviewerId:"r",label:"SAME_PERFORMANCE"},{reviewerId:"r",label:"SAME_PERFORMANCE"}]}]}),/REVIEWER_DUPLICATE_WITHIN_PAIR/);
 assert.throws(()=>auditDh81AnnotationQuality({pairs:[pair("1","SAME_PERFORMANCE","SAME_PERFORMANCE")],minimumPairCount:1}),/MINIMUM_PAIR_COUNT_INVALID/);
});
test("returns undefined kappa for a single-category constant marginal",()=>{
 const report=auditDh81AnnotationQuality({pairs:[pair("1","SAME_PERFORMANCE","SAME_PERFORMANCE"),pair("2","SAME_PERFORMANCE","SAME_PERFORMANCE")]});
 assert.equal(report.cohenKappa[0].kappa,null);
 assert.equal(report.fleissKappa.kappa,null);
 assert.ok(report.warnings.includes("ONE_OR_MORE_COHEN_KAPPAS_UNDEFINED"));
});

test("preserves adjudicated final labels and reports decisive agreement separately",()=>{
 const report=auditDh81AnnotationQuality({pairs:[
  pair("1","SAME_PERFORMANCE","SAME_PERFORMANCE"),
  pair("2","SAME_PERFORMANCE","DIFFERENT_PERFORMANCE",{adjudicationStatus:"ADJUDICATED_BY_HUMAN",finalAdjudicatedLabel:"SAME_PERFORMANCE"}),
  pair("3","UNCERTAIN","UNCERTAIN")
 ]});
 assert.equal(report.pairEvidence[1].finalAdjudicatedLabel,"SAME_PERFORMANCE");
 assert.equal(report.rawAgreement.decisiveAgreementPairs,1);
 assert.equal(report.rawAgreement.decisiveAgreementRate,1/3);
 assert.equal(report.rawAgreement.unanimousUncertainPairs,1);
 assert.equal(report.rawAgreement.disagreementPairs,1);
});

test("normalizes pair and reviewer IDs before duplicate detection",()=>{
 const duplicateReviewer={pairId:"one",sourceGroupIds:["g1"],annotations:[{reviewerId:"r1",label:"SAME_PERFORMANCE"},{reviewerId:" r1 ",label:"SAME_PERFORMANCE"}]};
 assert.throws(()=>auditDh81AnnotationQuality({pairs:[duplicateReviewer]}),/REVIEWER_DUPLICATE_WITHIN_PAIR/);
 const duplicatePair=[pair("same","SAME_PERFORMANCE","SAME_PERFORMANCE"),pair(" same ","SAME_PERFORMANCE","SAME_PERFORMANCE")];
 assert.throws(()=>auditDh81AnnotationQuality({pairs:duplicatePair}),/PAIR_ID_DUPLICATE/);
});

test("preserves the DH-78 source distance for downstream DH-77 verification",()=>{
 const report=auditDh81AnnotationQuality({pairs:[
  pair("distance-1","SAME_PERFORMANCE","SAME_PERFORMANCE",{pairDistance:0.123})
 ]});
 assert.equal(report.pairEvidence[0].pairDistance,0.123);
 assert.throws(()=>auditDh81AnnotationQuality({pairs:[
  pair("distance-bad","SAME_PERFORMANCE","SAME_PERFORMANCE",{pairDistance:-0.1})
 ]}),/PAIR_DISTANCE_INVALID/);
});

const hashA="a".repeat(64),hashB="b".repeat(64);
function dh78Annotation(id,reviewerId,label){
 return createDh78Annotation({
  annotationId:id,pairId:"integration-pair",reviewerId,label,
  rationale:"Reviewed original audio evidence.",createdAt:"2026-12-21T12:00:00Z",
  pairDistance:.125,featureContractId:"logmel-v1",
  left:{sampleId:"left",sourceAudioSha256:hashA,assetRef:"asset:left"},
  right:{sampleId:"right",sourceAudioSha256:hashB,assetRef:"asset:right"}
 });
}
test("adapts unanimous DH-78 annotations into the DH-81 audit contract",()=>{
 const annotations=[dh78Annotation("ann-1","reviewer-a","SAME_PERFORMANCE"),dh78Annotation("ann-2","reviewer-b","SAME_PERFORMANCE")];
 const normalized=createDh81AuditPairFromDh78({annotations,sourceGroupIds:["performance-1"]});
 const report=auditDh81AnnotationQuality({pairs:[normalized]});
 assert.equal(normalized.pairDistance,.125);
 assert.equal(normalized.adjudicationStatus,"NONE");
 assert.equal(report.pairEvidence[0].pairDistance,.125);
 assert.equal(report.pairEvidence[0].reviewerLabels.length,2);
});
test("adapts a real DH-80 decision while preserving original DH-78 reviewer labels",()=>{
 const annotations=[dh78Annotation("ann-1","reviewer-a","SAME_PERFORMANCE"),dh78Annotation("ann-2","reviewer-b","DIFFERENT_PERFORMANCE")];
 const initial=adjudicateDh78Pair({pairId:"integration-pair",annotations});
 const decision=createDh80HumanAdjudication({
  pairId:"integration-pair",initialAdjudication:initial,annotations,
  adjudicatorId:"adjudicator-c",finalLabel:"SAME_PERFORMANCE",
  rationale:"Both files are the same performance take.",
  decidedAt:"2026-12-21T12:30:00Z"
 });
 const normalized=createDh81AuditPairFromDh78({annotations,sourceGroupIds:["performance-1"],adjudication:decision});
 const report=auditDh81AnnotationQuality({pairs:[normalized]});
 assert.equal(normalized.adjudicationStatus,"ADJUDICATED_BY_HUMAN");
 assert.equal(normalized.finalAdjudicatedLabel,"SAME_PERFORMANCE");
 assert.deepEqual(report.pairEvidence[0].reviewerLabels.map(x=>x.label),["SAME_PERFORMANCE","DIFFERENT_PERFORMANCE"]);
 assert.equal(report.pairEvidence[0].finalAdjudicatedLabel,"SAME_PERFORMANCE");
});
test("rejects inconsistent DH-78 distances and mismatched DH-80 source annotation IDs",()=>{
 const first=dh78Annotation("ann-1","reviewer-a","SAME_PERFORMANCE");
 const second=dh78Annotation("ann-2","reviewer-b","SAME_PERFORMANCE");
 const altered={...second,pairDistance:.25};
 assert.throws(()=>createDh81AuditPairFromDh78({annotations:[first,altered],sourceGroupIds:["performance-1"]}),/DH78_ANNOTATION_METADATA_CONFLICT/);
 const disputed=[dh78Annotation("ann-3","reviewer-c","SAME_PERFORMANCE"),dh78Annotation("ann-4","reviewer-d","DIFFERENT_PERFORMANCE")];
 const initial=adjudicateDh78Pair({pairId:"integration-pair",annotations:disputed});
 const decision=createDh80HumanAdjudication({pairId:"integration-pair",initialAdjudication:initial,annotations:disputed,adjudicatorId:"adjudicator-e",finalLabel:"SAME_PERFORMANCE",rationale:"reviewed",decidedAt:"2026-12-21T12:30:00Z"});
 assert.throws(()=>createDh81AuditPairFromDh78({annotations:disputed,sourceGroupIds:["performance-1"],adjudication:{...decision,sourceAnnotationIds:["wrong"]}}),/DH80_SOURCE_ANNOTATIONS_MISMATCH/);
});

test("keeps exact-hash human review outside DTW distance candidates",()=>{
 const make=(annotationId,reviewerId)=>createDh78ExactHashAnnotation({
  annotationId,pairId:"exact-hash-pair",reviewerId,label:"SAME_PERFORMANCE",
  rationale:"Confirmed identical source bytes and asset provenance.",
  createdAt:"2026-12-21T12:00:00Z",
  left:{sampleId:"sample-a",sourceAudioSha256:hashA,assetRef:"asset://a"},
  right:{sampleId:"sample-b",sourceAudioSha256:hashA,assetRef:"asset://b"}
 });
 const annotations=[make("exact-ann-a","reviewer-a"),make("exact-ann-b","reviewer-b")];
 const normalized=createDh81AuditPairFromDh78({annotations,sourceGroupIds:["source-performance"]});
 const report=auditDh81AnnotationQuality({pairs:[normalized]});
 assert.equal(normalized.candidateKind,"EXACT_SOURCE_HASH_MATCH");
 assert.equal(normalized.pairDistance,0);
 assert.equal(report.pairEvidence[0].candidateKind,"EXACT_SOURCE_HASH_MATCH");
});

test("rejects a DH-80 different-performance decision for byte-identical source files",()=>{
 const annotations=[
  createDh78ExactHashAnnotation({annotationId:"exact-d1",pairId:"exact-dispute",reviewerId:"reviewer-a",label:"SAME_PERFORMANCE",rationale:"identical bytes",createdAt:"2026-12-21T12:00:00Z",left:{sampleId:"left",sourceAudioSha256:hashA,assetRef:"asset:left"},right:{sampleId:"right",sourceAudioSha256:hashA,assetRef:"asset:right"}}),
  createDh78ExactHashAnnotation({annotationId:"exact-d2",pairId:"exact-dispute",reviewerId:"reviewer-b",label:"UNCERTAIN",rationale:"needs provenance review",createdAt:"2026-12-21T12:00:00Z",left:{sampleId:"left",sourceAudioSha256:hashA,assetRef:"asset:left"},right:{sampleId:"right",sourceAudioSha256:hashA,assetRef:"asset:right"}})
 ];
 const initial=adjudicateDh78Pair({pairId:"exact-dispute",annotations});
 assert.equal(initial.status,"PENDING_ADJUDICATION");
 assert.throws(()=>createDh80HumanAdjudication({pairId:"exact-dispute",initialAdjudication:initial,annotations,adjudicatorId:"adjudicator-c",finalLabel:"DIFFERENT_PERFORMANCE",rationale:"invalid for exact same bytes",decidedAt:"2026-12-21T12:30:00Z"}),/EXACT_HASH_FINAL_LABEL_MUST_BE_SAME_PERFORMANCE/);
});
