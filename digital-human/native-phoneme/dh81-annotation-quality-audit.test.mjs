import test from "node:test";
import assert from "node:assert/strict";
import { auditDh81AnnotationQuality } from "./dh81-annotation-quality-audit.mjs";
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
