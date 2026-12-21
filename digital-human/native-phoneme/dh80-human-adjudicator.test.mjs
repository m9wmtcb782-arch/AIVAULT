import test from "node:test";
import assert from "node:assert/strict";
import { createDh78Annotation, createDh78ExactHashAnnotation, adjudicateDh78Pair } from "./dh78-audio-pair-annotation-workbench.mjs";
import { createDh80HumanAdjudication } from "./dh80-human-adjudicator.mjs";

const hashA="a".repeat(64),hashB="b".repeat(64);
function annotation(id,reviewer,label){
 return createDh78Annotation({
  annotationId:id,pairId:"pair-80",reviewerId:reviewer,label,
  rationale:"Compared the source performance evidence.",createdAt:"2026-12-21T12:00:00Z",
  pairDistance:.12,featureContractId:"logmel-v1",
  left:{sampleId:"sample-a",sourceAudioSha256:hashA,assetRef:"local:a"},
  right:{sampleId:"sample-b",sourceAudioSha256:hashB,assetRef:"local:b"}
 });
}
function pending(annotations){return adjudicateDh78Pair({pairId:"pair-80",annotations})}
test("records a third-party human decision for a disputed pair",()=>{
 const annotations=[annotation("a1","reviewer-a","SAME_PERFORMANCE"),annotation("a2","reviewer-b","DIFFERENT_PERFORMANCE")];
 const initial=pending(annotations);
 const result=createDh80HumanAdjudication({pairId:"pair-80",initialAdjudication:initial,annotations,adjudicatorId:"senior-reviewer",finalLabel:"SAME_PERFORMANCE",rationale:"The original files show the same performance take.",decidedAt:"2026-12-21T12:30:00Z"});
 assert.equal(result.status,"ADJUDICATED_BY_HUMAN");
 assert.equal(result.exportAdjudication.status,"ADJUDICATED");
 assert.equal(result.exportAdjudication.label,"SAME_PERFORMANCE");
 assert.deepEqual(result.sourceReviewerIds,["reviewer-a","reviewer-b"]);
});
test("requires an actual DH-78 pending adjudication",()=>{
 const annotations=[annotation("a1","reviewer-a","SAME_PERFORMANCE"),annotation("a2","reviewer-b","SAME_PERFORMANCE")];
 assert.throws(()=>createDh80HumanAdjudication({pairId:"pair-80",initialAdjudication:pending(annotations),annotations,adjudicatorId:"senior",finalLabel:"SAME_PERFORMANCE",rationale:"reason",decidedAt:"2026-12-21T12:30:00Z"}),/PAIR_DOES_NOT_REQUIRE_ADJUDICATION/);
});
test("adjudicator must be independent from both initial reviewers",()=>{
 const annotations=[annotation("a1","reviewer-a","SAME_PERFORMANCE"),annotation("a2","reviewer-b","UNCERTAIN")];
 assert.throws(()=>createDh80HumanAdjudication({pairId:"pair-80",initialAdjudication:pending(annotations),annotations,adjudicatorId:"reviewer-a",finalLabel:"SAME_PERFORMANCE",rationale:"reason",decidedAt:"2026-12-21T12:30:00Z"}),/ADJUDICATOR_MUST_BE_INDEPENDENT/);
});
test("requires decisive final label and rationale",()=>{
 const annotations=[annotation("a1","reviewer-a","SAME_PERFORMANCE"),annotation("a2","reviewer-b","UNCERTAIN")],initial=pending(annotations);
 const base={pairId:"pair-80",initialAdjudication:initial,annotations,adjudicatorId:"senior",rationale:"reason",decidedAt:"2026-12-21T12:30:00Z"};
 assert.throws(()=>createDh80HumanAdjudication({...base,finalLabel:"UNCERTAIN"}),/FINAL_LABEL_INVALID/);
 assert.throws(()=>createDh80HumanAdjudication({...base,rationale:" " ,finalLabel:"SAME_PERFORMANCE"}),/ADJUDICATION_RATIONALE_REQUIRED/);
});
test("rejects incomplete, duplicated, or conflicting reviewer evidence",()=>{
 const annotations=[annotation("a1","reviewer-a","SAME_PERFORMANCE"),annotation("a2","reviewer-b","DIFFERENT_PERFORMANCE")],initial=pending(annotations);
 const base={pairId:"pair-80",initialAdjudication:initial,annotations,adjudicatorId:"senior",finalLabel:"SAME_PERFORMANCE",rationale:"reason",decidedAt:"2026-12-21T12:30:00Z"};
 assert.throws(()=>createDh80HumanAdjudication({...base,annotations:[annotations[0]]}),/TWO_REVIEWERS_REQUIRED/);
 assert.throws(()=>createDh80HumanAdjudication({...base,annotations:[annotations[0],{...annotations[1],annotationId:"a1"}]}),/ANNOTATION_ID_DUPLICATE/);
 assert.throws(()=>createDh80HumanAdjudication({...base,annotations:[annotations[0],{...annotations[1],pairDistance:.5}]}),/ANNOTATION_PAIR_METADATA_CONFLICT/);
});
test("rejects mismatched pair, annotation set, and invalid timestamp",()=>{
 const annotations=[annotation("a1","reviewer-a","SAME_PERFORMANCE"),annotation("a2","reviewer-b","UNCERTAIN")],initial=pending(annotations);
 const base={pairId:"pair-80",initialAdjudication:initial,annotations,adjudicatorId:"senior",finalLabel:"DIFFERENT_PERFORMANCE",rationale:"reason",decidedAt:"2026-12-21T12:30:00Z"};
 assert.throws(()=>createDh80HumanAdjudication({...base,pairId:"wrong"}),/INITIAL_ADJUDICATION_INVALID/);
 assert.throws(()=>createDh80HumanAdjudication({...base,annotations:[annotations[0],annotation("a3","reviewer-c","UNCERTAIN")]}),/ANNOTATION_COUNT_MISMATCH|ANNOTATION_SET_MISMATCH/);
 assert.throws(()=>createDh80HumanAdjudication({...base,decidedAt:"bad"}),/DECIDED_AT_INVALID/);
});

test("accepts same-performance adjudication for exact hashes and rejects a different-performance outcome",()=>{
 const exact=(id,reviewerId,label)=>createDh78ExactHashAnnotation({
  annotationId:id,pairId:"exact-pair-80",reviewerId,label,rationale:"Reviewed exact source bytes.",
  createdAt:"2026-12-21T12:00:00Z",
  left:{sampleId:"sample-a",sourceAudioSha256:hashA,assetRef:"local:a"},
  right:{sampleId:"sample-b",sourceAudioSha256:hashA,assetRef:"local:b"}
 });
 const annotations=[exact("e1","reviewer-a","SAME_PERFORMANCE"),exact("e2","reviewer-b","UNCERTAIN")];
 const initial=adjudicateDh78Pair({pairId:"exact-pair-80",annotations});
 const accepted=createDh80HumanAdjudication({pairId:"exact-pair-80",initialAdjudication:initial,annotations,adjudicatorId:"senior-reviewer",finalLabel:"SAME_PERFORMANCE",rationale:"The exact same audio bytes establish the same recording.",decidedAt:"2026-12-21T12:30:00Z"});
 assert.equal(accepted.finalLabel,"SAME_PERFORMANCE");
 assert.throws(()=>createDh80HumanAdjudication({pairId:"exact-pair-80",initialAdjudication:initial,annotations,adjudicatorId:"senior-reviewer",finalLabel:"DIFFERENT_PERFORMANCE",rationale:"Contradictory result",decidedAt:"2026-12-21T12:30:00Z"}),/EXACT_HASH_FINAL_LABEL_MUST_BE_SAME_PERFORMANCE/);
});
