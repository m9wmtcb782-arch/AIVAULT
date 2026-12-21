import test from "node:test";
import assert from "node:assert/strict";
import { buildDH87OfflineReleaseManifest } from "./dh87-offline-release-manifest.mjs";

const AUDIO="a".repeat(64),GLB="b".repeat(64),VIDEO="c".repeat(64),MODEL="d".repeat(40);
const COMPARISON="e".repeat(64),REVIEW="f".repeat(64);
function dh85(extra={}){
  return {
    schema:"aivault.dh85.local-av-animation-comparison.v1",
    sourceAudioSha256:AUDIO,exportedGlbSha256:GLB,modelSourceGitBlobSha1:MODEL,
    referenceVideoSha256:VIDEO,audioDurationMs:60_000,referenceVideoDurationMs:60_000,
    videoOffsetMs:0,syncToleranceMs:80,lastMeasuredVideoDriftMs:12,
    capturedReferenceFramesMs:[0,30_000,59_000],
    playbackClockSummary:{sampleCount:120,status:"WITHIN_CONFIGURED_THRESHOLDS",clockDriftP95AbsMs:4},
    uploaded:false,persisted:false,
    ...extra
  };
}
function dh86(report=dh85(),extra={}){
  return {
    schema:"aivault.dh86.final-performance-review.v1",
    approvalStatus:"HUMAN_APPROVED_FOR_REVIEWED_SESSION",releaseEligible:true,decision:"approve",
    comparisonReportSha256:COMPARISON,
    sourceAudioSha256:report.sourceAudioSha256,exportedGlbSha256:report.exportedGlbSha256,
    modelSourceGitBlobSha1:report.modelSourceGitBlobSha1,referenceVideoSha256:report.referenceVideoSha256,
    media:{audioDurationMs:report.audioDurationMs,referenceVideoDurationMs:report.referenceVideoDurationMs},
    synchronization:{
      videoOffsetMs:report.videoOffsetMs,syncToleranceMs:report.syncToleranceMs,
      lastMeasuredVideoDriftMs:report.lastMeasuredVideoDriftMs,
      playbackClockSummary:report.playbackClockSummary
    },
    referenceFrameEvidence:{minFrameEvidenceCount:3,capturedReferenceFramesMs:[...report.capturedReferenceFramesMs],actualFrameCount:3},
    reviewer:{
      reviewerId:"reviewer-01",reviewedAt:"2026-12-21T05:00:00.000Z",
      evidenceRef:"local-review-session-01",reviewMethod:"human_audio_video_comparison",
      rationale:"已檢查完整播放與嘴型同步，未發現阻斷問題。"
    },
    checklist:{
      mouthShapesReviewed:true,visemeTransitionsReviewed:true,audioVideoTimingReviewed:true,
      avatarIdentityAndMeshReviewed:true,fullDurationReviewed:true
    },
    approvalGates:{
      allChecklistItemsReviewed:true,referenceFrameCoverageMet:true,
      videoClockWithinTolerance:true,playbackClockWithinConfiguredThresholds:true
    },
    uploaded:false,persisted:false,
    ...extra
  };
}
function files(report=dh85(),review=dh86(report)){
  return {
    audio:{name:"song.wav",size:100_000,sha256:report.sourceAudioSha256},
    exportedGlb:{name:"avatar.glb",size:2_000_000,sha256:report.exportedGlbSha256},
    referenceVideo:{name:"reference.webm",size:3_000_000,sha256:report.referenceVideoSha256},
    comparisonReport:{name:"dh85-comparison.json",size:4_000,sha256:COMPARISON},
    reviewResult:{name:"dh86-review.json",size:5_000,sha256:REVIEW}
  };
}
function build(overrides={}){
  const report=overrides.comparisonReport??dh85();
  const review=overrides.reviewResult??dh86(report);
  return buildDH87OfflineReleaseManifest({
    releaseLabel:"darkstar-demo-01",
    files:overrides.files??files(report,review),
    comparisonReport:report,reviewResult:review,
    createdAt:"2026-12-21T05:30:00.000Z"
  });
}

test("creates an offline manifest only when all local files match the approved DH86 review",()=>{
  const result=build();
  assert.equal(result.schema,"aivault.dh87.offline-release-manifest.v1");
  assert.equal(result.releaseStatus,"READY_FOR_OFFLINE_PACKAGING");
  assert.equal(result.releaseEligible,true);
  assert.equal(result.files.audio.sha256,AUDIO);
  assert.equal(result.files.exportedGlb.sha256,GLB);
  assert.equal(result.files.referenceVideo.sha256,VIDEO);
  assert.equal(result.files.comparisonReport.sha256,COMPARISON);
  assert.equal(result.files.reviewResult.sha256,REVIEW);
  assert.equal(result.humanReview.approvalStatus,"HUMAN_APPROVED_FOR_REVIEWED_SESSION");
  assert.equal(result.packaging.status,"NOT_PACKAGED");
  assert.equal(result.packaging.deployed,false);
  assert.equal(result.uploaded,false);
  assert.equal(result.persisted,false);
});

test("rejects non-approved, rejected or needs-review DH86 decisions",()=>{
  assert.throws(()=>build({reviewResult:dh86(dh85(),{
    approvalStatus:"HUMAN_REJECTED",releaseEligible:false,decision:"reject"
  })}),/DH87_DH86_HUMAN_APPROVAL_REQUIRED/);
});

test("rejects audio, GLB and reference-video hash mismatches",()=>{
  const f=files();
  assert.throws(()=>build({files:{...f,audio:{...f.audio,sha256:"1".repeat(64)}}),/DH87_AUDIO_HASH_MISMATCH/);
  assert.throws(()=>build({files:{...f,exportedGlb:{...f.exportedGlb,sha256:"2".repeat(64)}}),/DH87_GLB_HASH_MISMATCH/);
  assert.throws(()=>build({files:{...f,referenceVideo:{...f.referenceVideo,sha256:"3".repeat(64)}}),/DH87_REFERENCE_VIDEO_HASH_MISMATCH/);
});

test("requires the comparison report bytes to match the DH86-bound report hash",()=>{
  const f=files();
  assert.throws(()=>build({files:{...f,comparisonReport:{...f.comparisonReport,sha256:"1".repeat(64)}}),
    /DH87_COMPARISON_REPORT_HASH_MISMATCH/);
});

test("rejects source model and reviewer evidence inconsistencies",()=>{
  const report=dh85();
  assert.throws(()=>build({reviewResult:dh86(report,{modelSourceGitBlobSha1:"0".repeat(40)})}),
    /DH87_MODEL_SOURCE_HASH_MISMATCH/);
  assert.throws(()=>build({reviewResult:dh86(report,{reviewer:{...dh86(report).reviewer,evidenceRef:""}})}),
    /DH87_DH86_REVIEWER_EVIDENCE_REQUIRED/);
});

test("rechecks frame coverage, video drift and DH82 clock gates against DH85 source report",()=>{
  const report=dh85({capturedReferenceFramesMs:[0]});
  assert.throws(()=>build({comparisonReport:report,reviewResult:dh86(report)}),
    /DH87_REVIEW_FRAME_COVERAGE_GATE_MISMATCH/);
  const drift=dh85({lastMeasuredVideoDriftMs:200});
  assert.throws(()=>build({comparisonReport:drift,reviewResult:dh86(drift)}),
    /DH87_VIDEO_CLOCK_GATE_MISMATCH/);
  const clock=dh85({playbackClockSummary:{sampleCount:3,status:"REQUIRES_REVIEW"}});
  assert.throws(()=>build({comparisonReport:clock,reviewResult:dh86(clock)}),
    /DH87_PLAYBACK_CLOCK_GATE_MISMATCH/);
});

test("rejects inconsistent review durations, sync settings and frame evidence",()=>{
  const report=dh85();
  assert.throws(()=>build({reviewResult:dh86(report,{
    media:{audioDurationMs:59_000,referenceVideoDurationMs:60_000}
  })}),/DH87_REVIEW_MEDIA_DURATION_MISMATCH/);
  assert.throws(()=>build({reviewResult:dh86(report,{
    synchronization:{...dh86(report).synchronization,videoOffsetMs:25}
  })}),/DH87_REVIEW_SYNC_METADATA_MISMATCH/);
  assert.throws(()=>build({reviewResult:dh86(report,{
    referenceFrameEvidence:{minFrameEvidenceCount:3,capturedReferenceFramesMs:[0,10],actualFrameCount:2}
  })}),/DH87_REVIEW_FRAME_EVIDENCE_MISMATCH/);
});

test("rejects missing, oversized or unsafe local file entries",()=>{
  const f=files();
  assert.throws(()=>build({files:{...f,audio:null}}),/DH87_AUDIO_FILE_REQUIRED/);
  assert.throws(()=>build({files:{...f,exportedGlb:{...f.exportedGlb,size:201*1024*1024}}),
    /DH87_EXPORTEDGLB_FILE_SIZE_INVALID/);
  assert.throws(()=>build({files:{...f,referenceVideo:{...f.referenceVideo,name:"../video.webm"}}),
    /DH87_REFERENCEVIDEO_FILE_NAME_INVALID/);
  assert.throws(()=>build({files:{...f,comparisonReport:{...f.comparisonReport,name:"folder\\\\report.json"}}),
    /DH87_COMPARISONREPORT_FILE_NAME_INVALID/);
});

test("requires a safe release label and valid creation timestamp",()=>{
  assert.throws(()=>buildDH87OfflineReleaseManifest({
    releaseLabel:"../prod",files:files(),comparisonReport:dh85(),reviewResult:dh86()
  }),/DH87_RELEASE_LABEL_INVALID/);
  assert.throws(()=>buildDH87OfflineReleaseManifest({
    releaseLabel:"demo",files:files(),comparisonReport:dh85(),reviewResult:dh86(),createdAt:"not a date"
  }),/DH87_CREATED_AT_INVALID/);
});

test("does not mutate source files or review evidence",()=>{
  const report=dh85(),review=dh86(report),f=files(report,review);
  const before=JSON.stringify({report,review,f});
  buildDH87OfflineReleaseManifest({
    releaseLabel:"darkstar-demo-01",files:f,comparisonReport:report,reviewResult:review,
    createdAt:"2026-12-21T05:30:00.000Z"
  });
  assert.equal(JSON.stringify({report,review,f}),before);
});
