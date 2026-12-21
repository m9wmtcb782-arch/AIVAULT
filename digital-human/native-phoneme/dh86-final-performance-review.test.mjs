import test from "node:test";
import assert from "node:assert/strict";
import { buildDH86FinalPerformanceReview } from "./dh86-final-performance-review.mjs";

const AUDIO="a".repeat(64),GLB="b".repeat(64),VIDEO="c".repeat(64),MODEL="d".repeat(40),REPORT="e".repeat(64);
function comparison(extra={}){
  return {
    schema:"aivault.dh85.local-av-animation-comparison.v1",
    sourceAudioSha256:AUDIO,exportedGlbSha256:GLB,modelSourceGitBlobSha1:MODEL,
    referenceVideoSha256:VIDEO,audioDurationMs:60_000,referenceVideoDurationMs:60_000,
    videoOffsetMs:0,syncToleranceMs:80,lastMeasuredVideoDriftMs:12,
    capturedReferenceFramesMs:[0,30_000,59_000],
    playbackClockSummary:{
      sampleCount:120,status:"WITHIN_CONFIGURED_THRESHOLDS",
      clockDriftP95AbsMs:4,frameIntervalP95Ms:17,estimatedDroppedFrames:0
    },
    uploaded:false,persisted:false,
    ...extra
  };
}
function decision(extra={}){
  return {
    decision:"approve",reviewerId:"reviewer-01",reviewedAt:"2026-12-21T05:00:00.000Z",
    evidenceRef:"local-review-session-01",reviewMethod:"human_audio_video_comparison",
    rationale:"已逐段檢查嘴型、音訊時間與參考影片，未發現阻斷問題。",
    comparisonReportSha256:REPORT,
    checklist:{
      mouthShapesReviewed:true,visemeTransitionsReviewed:true,
      audioVideoTimingReviewed:true,avatarIdentityAndMeshReviewed:true,
      fullDurationReviewed:true
    },
    ...extra
  };
}
function build(report=comparison(),review=decision(),options={}){
  return buildDH86FinalPerformanceReview(report,review,{comparisonReportSha256:REPORT,...options});
}

test("approves only a fully reviewed comparison with matching provenance and timing evidence",()=>{
  const result=build();
  assert.equal(result.schema,"aivault.dh86.final-performance-review.v1");
  assert.equal(result.approvalStatus,"HUMAN_APPROVED_FOR_REVIEWED_SESSION");
  assert.equal(result.releaseEligible,true);
  assert.equal(result.sourceAudioSha256,AUDIO);
  assert.equal(result.exportedGlbSha256,GLB);
  assert.equal(result.referenceVideoSha256,VIDEO);
  assert.equal(result.comparisonReportSha256,REPORT);
  assert.equal(result.referenceFrameEvidence.actualFrameCount,3);
  assert.equal(result.uploaded,false);
  assert.equal(result.persisted,false);
});

test("does not approve when any human review checklist item is incomplete",()=>{
  const result=build(comparison(),decision({checklist:{...decision().checklist,visemeTransitionsReviewed:false}}));
  assert.equal(result.approvalStatus,"REQUIRES_MORE_EVIDENCE");
  assert.equal(result.releaseEligible,false);
  assert.equal(result.approvalGates.allChecklistItemsReviewed,false);
});

test("requires configured minimum reference-frame coverage",()=>{
  const result=build(comparison({capturedReferenceFramesMs:[10_000]}),decision());
  assert.equal(result.approvalStatus,"REQUIRES_MORE_EVIDENCE");
  assert.equal(result.approvalGates.referenceFrameCoverageMet,false);
});

test("requires the last measured video clock drift to be within the selected tolerance",()=>{
  const result=build(comparison({lastMeasuredVideoDriftMs:120}),decision());
  assert.equal(result.approvalStatus,"REQUIRES_MORE_EVIDENCE");
  assert.equal(result.approvalGates.videoClockWithinTolerance,false);
});

test("requires DH82 playback clock measurement within configured thresholds",()=>{
  const result=build(comparison({
    playbackClockSummary:{sampleCount:100,status:"REQUIRES_REVIEW",clockDriftP95AbsMs:100}
  }),decision());
  assert.equal(result.approvalStatus,"REQUIRES_MORE_EVIDENCE");
  assert.equal(result.approvalGates.playbackClockWithinConfiguredThresholds,false);
});

test("records explicit human rejection without release eligibility",()=>{
  const result=build(comparison(),decision({decision:"reject",rationale:"嘴型轉換與參考影片不一致。"}));
  assert.equal(result.approvalStatus,"HUMAN_REJECTED");
  assert.equal(result.releaseEligible,false);
});

test("records needs_review without release eligibility",()=>{
  const result=build(comparison(),decision({decision:"needs_review",rationale:"仍需檢查長音段。"}));
  assert.equal(result.approvalStatus,"HUMAN_REVIEW_REQUIRED");
  assert.equal(result.releaseEligible,false);
});

test("requires the exact comparison report SHA-256 and binds all media hashes",()=>{
  assert.throws(()=>build(comparison(),decision({comparisonReportSha256:"f".repeat(64)})),
    /DH86_COMPARISON_REPORT_HASH_MISMATCH/);
  const result=build();
  assert.equal(result.modelSourceGitBlobSha1,MODEL);
  assert.equal(result.referenceVideoSha256,VIDEO);
});

test("rejects malformed DH85 hashes, media duration and frame evidence",()=>{
  assert.throws(()=>build(comparison({referenceVideoSha256:"bad"})),/DH86_REFERENCE_VIDEO_HASH_INVALID/);
  assert.throws(()=>build(comparison({audioDurationMs:0})),/DH86_MEDIA_DURATION_INVALID/);
  assert.throws(()=>build(comparison({capturedReferenceFramesMs:[0,0,10]})),/DH86_REFERENCE_FRAME_TIMELINE_INVALID/);
  assert.throws(()=>build(comparison({uploaded:true})),/DH86_LOCAL_ONLY_PROVENANCE_REQUIRED/);
});

test("requires reviewer identity, timestamp, evidence, method and rationale",()=>{
  assert.throws(()=>build(comparison(),decision({reviewerId:""})),/DH86_REVIEWER_ID_REQUIRED/);
  assert.throws(()=>build(comparison(),decision({reviewedAt:"yesterday"})),/DH86_REVIEW_TIMESTAMP_INVALID/);
  assert.throws(()=>build(comparison(),decision({evidenceRef:""})),/DH86_REVIEW_EVIDENCE_REF_REQUIRED/);
  assert.throws(()=>build(comparison(),decision({reviewMethod:""})),/DH86_REVIEW_METHOD_REQUIRED/);
  assert.throws(()=>build(comparison(),decision({rationale:""})),/DH86_REVIEW_RATIONALE_REQUIRED/);
});

test("allows an explicit lower evidence minimum but still requires a human checklist and clock evidence",()=>{
  const result=build(comparison({capturedReferenceFramesMs:[5_000]}),decision(),{minFrameEvidenceCount:1});
  assert.equal(result.approvalStatus,"HUMAN_APPROVED_FOR_REVIEWED_SESSION");
  assert.equal(result.releaseEligible,true);
});

test("does not mutate the source comparison report or decision",()=>{
  const report=comparison(),review=decision();
  const before=JSON.stringify({report,review});
  build(report,review);
  assert.equal(JSON.stringify({report,review}),before);
});
