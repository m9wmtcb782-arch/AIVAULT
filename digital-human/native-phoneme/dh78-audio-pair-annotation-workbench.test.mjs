import test from "node:test";
import assert from "node:assert/strict";
import {
  createDh78Annotation,
  adjudicateDh78Pair,
  exportDh78LabelledPair,
  createDh78ExactHashAnnotation
} from "./dh78-audio-pair-annotation-workbench.mjs";

const hashA = "a".repeat(64), hashB = "b".repeat(64);
function annotation(id, reviewerId, label = "SAME_PERFORMANCE") {
  return createDh78Annotation({
    annotationId: id,
    pairId: "pair-01",
    reviewerId,
    label,
    rationale: "Compared the vocal phrasing and recording details.",
    createdAt: "2026-12-21T10:00:00.000Z",
    pairDistance: 0.12,
    featureContractId: "logmel-v1-80bins",
    left: { sampleId: "sample-a", sourceAudioSha256: hashA, assetRef: "asset://a" },
    right: { sampleId: "sample-b", sourceAudioSha256: hashB, assetRef: "asset://b" }
  });
}

test("creates normalized immutable annotation records", () => {
  const record = annotation("ann-1", "reviewer-a");
  assert.equal(record.schema, "DH78_ANNOTATION_V1");
  assert.equal(record.createdAt, "2026-12-21T10:00:00.000Z");
  assert.equal(record.left.sourceAudioSha256, hashA);
  assert.ok(Object.isFrozen(record));
});

test("requires complete annotation evidence and valid hashes", () => {
  assert.throws(() => createDh78Annotation({}), /ANNOTATION_ID_REQUIRED/);
  assert.throws(() => createDh78Annotation({
    annotationId: "a", pairId: "p", reviewerId: "r",
    label: "MAYBE", rationale: "reason",
    createdAt: "2026-12-21T10:00:00Z", pairDistance: 0.1,
    featureContractId: "v1",
    left: { sampleId: "a", sourceAudioSha256: hashA, assetRef: "asset:a" },
    right: { sampleId: "b", sourceAudioSha256: hashB, assetRef: "asset:b" }
  }), /ANNOTATION_LABEL_INVALID/);
  assert.throws(() => createDh78Annotation({
    annotationId: "a", pairId: "p", reviewerId: "r",
    label: "SAME_PERFORMANCE", rationale: "",
    createdAt: "2026-12-21T10:00:00Z", pairDistance: 0.1,
    featureContractId: "v1",
    left: { sampleId: "a", sourceAudioSha256: hashA, assetRef: "asset:a" },
    right: { sampleId: "b", sourceAudioSha256: "bad", assetRef: "asset:b" }
  }), /RATIONALE_REQUIRED/);
});

test("requires at least two independent reviewers", () => {
  assert.throws(() => adjudicateDh78Pair({
    pairId: "pair-01",
    annotations: [annotation("ann-1", "reviewer-a")]
  }), /INSUFFICIENT_INDEPENDENT_REVIEWERS/);
});

test("unanimous independent labels become export-eligible", () => {
  const annotations = [
    annotation("ann-1", "reviewer-a"),
    annotation("ann-2", "reviewer-b")
  ];
  const result = adjudicateDh78Pair({ pairId: "pair-01", annotations });
  assert.equal(result.status, "ADJUDICATED");
  assert.equal(result.label, "SAME_PERFORMANCE");
  assert.equal(result.exportEligible, true);
});

test("disagreement and uncertain labels require human adjudication", () => {
  const disagreement = adjudicateDh78Pair({
    pairId: "pair-01",
    annotations: [
      annotation("ann-1", "reviewer-a", "SAME_PERFORMANCE"),
      annotation("ann-2", "reviewer-b", "DIFFERENT_PERFORMANCE")
    ]
  });
  assert.equal(disagreement.status, "PENDING_ADJUDICATION");
  assert.equal(disagreement.label, "REVIEWER_DISAGREEMENT");
  assert.equal(disagreement.exportEligible, false);

  const uncertain = adjudicateDh78Pair({
    pairId: "pair-01",
    annotations: [
      annotation("ann-3", "reviewer-c", "SAME_PERFORMANCE"),
      annotation("ann-4", "reviewer-d", "UNCERTAIN")
    ]
  });
  assert.equal(uncertain.label, "NEEDS_ADJUDICATION");
  assert.equal(uncertain.requiresHumanAdjudicator, true);
});

test("rejects mismatched pair IDs and duplicate annotation IDs", () => {
  const first = annotation("ann-1", "reviewer-a");
  const second = annotation("ann-1", "reviewer-b");
  assert.throws(() => adjudicateDh78Pair({
    pairId: "pair-01", annotations: [first, second]
  }), /ANNOTATION_ID_DUPLICATE/);
  assert.throws(() => adjudicateDh78Pair({
    pairId: "other-pair",
    annotations: [first, annotation("ann-2", "reviewer-b")]
  }), /PAIR_ID_MISMATCH/);
});

test("exports only adjudicated labels with explicit provenance groups", () => {
  const annotations = [
    annotation("ann-1", "reviewer-a"),
    annotation("ann-2", "reviewer-b")
  ];
  const adjudication = adjudicateDh78Pair({ pairId: "pair-01", annotations });
  const exported = exportDh78LabelledPair({
    adjudication, annotations, sourceGroupIds: ["performance-01"]
  });
  assert.equal(exported.duplicate, true);
  assert.equal(exported.distance, 0.12);
  assert.equal(exported.provenanceStatus, "CALLER_SUPPLIED_REQUIRES_AUDIT");
  assert.equal(exported.exportStatus, "DH77_INPUT_CANDIDATE_NOT_YET_VALIDATED");
});

test("blocks non-adjudicated exports and invalid provenance group counts", () => {
  const annotations = [
    annotation("ann-1", "reviewer-a"),
    annotation("ann-2", "reviewer-b", "DIFFERENT_PERFORMANCE")
  ];
  const adjudication = adjudicateDh78Pair({ pairId: "pair-01", annotations });
  assert.throws(() => exportDh78LabelledPair({
    adjudication, annotations, sourceGroupIds: ["p1", "p2"]
  }), /PAIR_NOT_ADJUDICATED/);
  const agreed = [
    annotation("ann-3", "reviewer-c"),
    annotation("ann-4", "reviewer-d")
  ];
  const ready = adjudicateDh78Pair({ pairId: "pair-01", annotations: agreed });
  assert.throws(() => exportDh78LabelledPair({
    adjudication: ready, annotations: agreed, sourceGroupIds: ["p1", "p2"]
  }), /SOURCE_GROUP_COUNT_INVALID/);
});

test("rejects annotation metadata conflicts during export", () => {
  const first = annotation("ann-1", "reviewer-a");
  const second = createDh78Annotation({
    ...first, annotationId: "ann-2", reviewerId: "reviewer-b",
    pairDistance: 0.2
  });
  const annotations = [first, second];
  const adjudication = adjudicateDh78Pair({ pairId: "pair-01", annotations });
  assert.throws(() => exportDh78LabelledPair({
    adjudication, annotations, sourceGroupIds: ["performance-01"]
  }), /ANNOTATION_PAIR_METADATA_CONFLICT/);
});

test("requires distinct reviewer identities for independent review", () => {
  assert.throws(() => adjudicateDh78Pair({
    pairId: "pair-01",
    annotations: [
      annotation("ann-1", "same-reviewer"),
      annotation("ann-2", "same-reviewer")
    ]
  }), /REVIEWER_DUPLICATE/);
});

test("rejects reviewer records that refer to different sample identities", () => {
  const first = annotation("ann-1", "reviewer-a");
  const second = createDh78Annotation({
    ...first,
    annotationId: "ann-2",
    reviewerId: "reviewer-b",
    left: { ...first.left, sampleId: "different-sample" }
  });
  const annotations = [first, second];
  const adjudication = adjudicateDh78Pair({ pairId: "pair-01", annotations });
  assert.throws(() => exportDh78LabelledPair({
    adjudication, annotations, sourceGroupIds: ["performance-01"]
  }), /ANNOTATION_PAIR_METADATA_CONFLICT/);
});

test("creates an isolated exact-hash human review record",()=>{
 const exact=createDh78ExactHashAnnotation({
  annotationId:"exact-1",pairId:"exact-pair",reviewerId:"reviewer-a",
  label:"SAME_PERFORMANCE",rationale:"Verified identical source bytes.",
  createdAt:"2026-12-21T12:00:00Z",
  left:{sampleId:"sample-a",sourceAudioSha256:hashA,assetRef:"asset://a"},
  right:{sampleId:"sample-b",sourceAudioSha256:hashA,assetRef:"asset://b"}
 });
 assert.equal(exact.candidateKind,"EXACT_SOURCE_HASH_MATCH");
 assert.equal(exact.featureContractId,"SHA256_EXACT_V1");
 assert.equal(exact.pairDistance,0);
 assert.throws(()=>createDh78ExactHashAnnotation({
  annotationId:"bad",pairId:"exact-pair",reviewerId:"reviewer-b",
  label:"SAME_PERFORMANCE",rationale:"not same hash",createdAt:"2026-12-21T12:00:00Z",
  left:{sampleId:"sample-a",sourceAudioSha256:hashA,assetRef:"asset://a"},
  right:{sampleId:"sample-b",sourceAudioSha256:hashB,assetRef:"asset://b"}
 }),/EXACT_HASH_MATCH_REQUIRED/);
});

test("exports exact-hash review only as same-performance and never as DTW evidence",()=>{
 const annotations=["reviewer-a","reviewer-b"].map((reviewerId,i)=>createDh78ExactHashAnnotation({
  annotationId:"exact-export-"+i,pairId:"exact-export",reviewerId,label:"SAME_PERFORMANCE",
  rationale:"Verified identical bytes.",createdAt:"2026-12-21T12:00:00Z",
  left:{sampleId:"sample-a",sourceAudioSha256:hashA,assetRef:"asset://a"},
  right:{sampleId:"sample-b",sourceAudioSha256:hashA,assetRef:"asset://b"}
 }));
 const adjudication=adjudicateDh78Pair({pairId:"exact-export",annotations});
 const exported=exportDh78LabelledPair({adjudication,annotations,sourceGroupIds:["same-source"]});
 assert.equal(exported.candidateKind,"EXACT_SOURCE_HASH_MATCH");
 assert.equal(exported.distance,0);
 assert.throws(()=>createDh78ExactHashAnnotation({
  annotationId:"exact-bad",pairId:"exact-export",reviewerId:"reviewer-c",
  label:"DIFFERENT_PERFORMANCE",rationale:"contradictory label",createdAt:"2026-12-21T12:00:00Z",
  left:{sampleId:"sample-a",sourceAudioSha256:hashA,assetRef:"asset://a"},
  right:{sampleId:"sample-b",sourceAudioSha256:hashA,assetRef:"asset://b"}
 }),/EXACT_HASH_CANNOT_BE_DIFFERENT_PERFORMANCE/);
});
