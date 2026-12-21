/**
 * DH-87 — Offline release manifest builder.
 * Verifies exact local media/report hashes and a DH-86 human approval record.
 * Does not create an archive, upload, deploy or publish media.
 */
const SHA256=/^[a-f0-9]{64}$/i;
const SHA1=/^[a-f0-9]{40}$/i;
const FILE_LIMITS={
  audio:50*1024*1024,
  exportedGlb:200*1024*1024,
  referenceVideo:100*1024*1024,
  comparisonReport:5*1024*1024,
  reviewResult:5*1024*1024
};
function fail(code,Type=TypeError){const error=new Type(code);error.code=code;throw error;}
function validateFile(file,kind){
  if(!file||typeof file!=="object")fail("DH87_"+kind.toUpperCase()+"_FILE_REQUIRED");
  if(typeof file.name!=="string"||!file.name.trim()||file.name.length>255||
     file.name.includes("/")||file.name.includes("\\")||file.name==="."||file.name==="..")
    fail("DH87_"+kind.toUpperCase()+"_FILE_NAME_INVALID");
  if(!Number.isSafeInteger(file.size)||file.size<1||file.size>FILE_LIMITS[kind])
    fail("DH87_"+kind.toUpperCase()+"_FILE_SIZE_INVALID",RangeError);
  if(!SHA256.test(file.sha256??""))fail("DH87_"+kind.toUpperCase()+"_FILE_SHA256_INVALID");
  return {name:file.name,size:file.size,sha256:file.sha256.toLowerCase()};
}
function validateComparison(report){
  if(!report||report.schema!=="aivault.dh85.local-av-animation-comparison.v1")
    fail("DH87_DH85_COMPARISON_REPORT_INVALID");
  if(report.uploaded!==false||report.persisted!==false)
    fail("DH87_DH85_LOCAL_ONLY_PROVENANCE_REQUIRED");
  for(const field of ["sourceAudioSha256","exportedGlbSha256","referenceVideoSha256"])
    if(!SHA256.test(report[field]??""))fail("DH87_DH85_MEDIA_HASH_INVALID");
  if(!SHA1.test(report.modelSourceGitBlobSha1??""))fail("DH87_MODEL_SOURCE_HASH_INVALID");
  if(!Array.isArray(report.capturedReferenceFramesMs)||report.capturedReferenceFramesMs.length<1)
    fail("DH87_REFERENCE_FRAME_EVIDENCE_REQUIRED");
  return report;
}
function validateReview(review){
  if(!review||review.schema!=="aivault.dh86.final-performance-review.v1")
    fail("DH87_DH86_REVIEW_RESULT_INVALID");
  if(review.approvalStatus!=="HUMAN_APPROVED_FOR_REVIEWED_SESSION"||
     review.releaseEligible!==true||review.decision!=="approve")
    fail("DH87_DH86_HUMAN_APPROVAL_REQUIRED");
  if(review.uploaded!==false||review.persisted!==false)
    fail("DH87_DH86_LOCAL_ONLY_PROVENANCE_REQUIRED");
  if(!review.checklist||Object.values(review.checklist).length!==5||
     Object.values(review.checklist).some(value=>value!==true))
    fail("DH87_DH86_CHECKLIST_INCOMPLETE");
  if(!review.approvalGates||Object.values(review.approvalGates).length!==4||
     Object.values(review.approvalGates).some(value=>value!==true))
    fail("DH87_DH86_APPROVAL_GATES_INCOMPLETE");
  for(const field of ["sourceAudioSha256","exportedGlbSha256","referenceVideoSha256","comparisonReportSha256"])
    if(!SHA256.test(review[field]??""))fail("DH87_DH86_REVIEW_HASH_INVALID");
  if(!SHA1.test(review.modelSourceGitBlobSha1??""))fail("DH87_DH86_MODEL_SOURCE_HASH_INVALID");
  if(!review.reviewer||typeof review.reviewer.reviewerId!=="string"||!review.reviewer.reviewerId.trim()||
     typeof review.reviewer.evidenceRef!=="string"||!review.reviewer.evidenceRef.trim()||
     typeof review.reviewer.reviewMethod!=="string"||!review.reviewer.reviewMethod.trim()||
     typeof review.reviewer.rationale!=="string"||review.reviewer.rationale.trim().length<10||
     !Number.isFinite(Date.parse(review.reviewer.reviewedAt??"")))
    fail("DH87_DH86_REVIEWER_EVIDENCE_REQUIRED");
  return review;
}
function validateLabel(value){
  if(typeof value!=="string"||!value.trim()||value.trim().length>128||
     !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value.trim()))
    fail("DH87_RELEASE_LABEL_INVALID");
  return value.trim();
}

export function buildDH87OfflineReleaseManifest({
  releaseLabel,
  files,
  comparisonReport,
  reviewResult,
  createdAt=new Date().toISOString()
}={}){
  const label=validateLabel(releaseLabel);
  if(!files||typeof files!=="object")fail("DH87_FILES_REQUIRED");
  const audio=validateFile(files.audio,"audio");
  const exportedGlb=validateFile(files.exportedGlb,"exportedGlb");
  const referenceVideo=validateFile(files.referenceVideo,"referenceVideo");
  const comparison=validateFile(files.comparisonReport,"comparisonReport");
  const review=validateFile(files.reviewResult,"reviewResult");
  const dh85=validateComparison(comparisonReport);
  const dh86=validateReview(reviewResult);
  if(!Number.isFinite(Date.parse(createdAt)))fail("DH87_CREATED_AT_INVALID");
  if(audio.sha256!==dh85.sourceAudioSha256.toLowerCase()||
     audio.sha256!==dh86.sourceAudioSha256.toLowerCase())
    fail("DH87_AUDIO_HASH_MISMATCH");
  if(exportedGlb.sha256!==dh85.exportedGlbSha256.toLowerCase()||
     exportedGlb.sha256!==dh86.exportedGlbSha256.toLowerCase())
    fail("DH87_GLB_HASH_MISMATCH");
  if(referenceVideo.sha256!==dh85.referenceVideoSha256.toLowerCase()||
     referenceVideo.sha256!==dh86.referenceVideoSha256.toLowerCase())
    fail("DH87_REFERENCE_VIDEO_HASH_MISMATCH");
  if(comparison.sha256!==dh86.comparisonReportSha256.toLowerCase())
    fail("DH87_COMPARISON_REPORT_HASH_MISMATCH");
  if(dh85.modelSourceGitBlobSha1.toLowerCase()!==dh86.modelSourceGitBlobSha1.toLowerCase())
    fail("DH87_MODEL_SOURCE_HASH_MISMATCH");
  if(reviewResult.media?.audioDurationMs!==dh85.audioDurationMs||
     reviewResult.media?.referenceVideoDurationMs!==dh85.referenceVideoDurationMs)
    fail("DH87_REVIEW_MEDIA_DURATION_MISMATCH");
  if(reviewResult.synchronization?.videoOffsetMs!==dh85.videoOffsetMs||
     reviewResult.synchronization?.syncToleranceMs!==dh85.syncToleranceMs||
     reviewResult.synchronization?.lastMeasuredVideoDriftMs!==dh85.lastMeasuredVideoDriftMs)
    fail("DH87_REVIEW_SYNC_METADATA_MISMATCH");
  if(JSON.stringify(reviewResult.referenceFrameEvidence?.capturedReferenceFramesMs)!==
     JSON.stringify(dh85.capturedReferenceFramesMs))
    fail("DH87_REVIEW_FRAME_EVIDENCE_MISMATCH");
  const minFrames=reviewResult.referenceFrameEvidence?.minFrameEvidenceCount;
  if(!Number.isInteger(minFrames)||minFrames<1||dh85.capturedReferenceFramesMs.length<minFrames)
    fail("DH87_REVIEW_FRAME_COVERAGE_GATE_MISMATCH");
  if(!Number.isFinite(dh85.lastMeasuredVideoDriftMs)||
     Math.abs(dh85.lastMeasuredVideoDriftMs)>dh85.syncToleranceMs)
    fail("DH87_VIDEO_CLOCK_GATE_MISMATCH");
  const dh82=dh85.playbackClockSummary,reviewClock=reviewResult.synchronization?.playbackClockSummary;
  if(!dh82||dh82.status!=="WITHIN_CONFIGURED_THRESHOLDS"||dh82.sampleCount<2||
     reviewClock?.status!==dh82.status||reviewClock?.sampleCount!==dh82.sampleCount||
     reviewClock?.clockDriftP95AbsMs!==dh82.clockDriftP95AbsMs)
    fail("DH87_PLAYBACK_CLOCK_GATE_MISMATCH");
  return {
    schema:"aivault.dh87.offline-release-manifest.v1",
    releaseLabel:label,
    releaseStatus:"READY_FOR_OFFLINE_PACKAGING",
    releaseEligible:true,
    createdAt:new Date(createdAt).toISOString(),
    files:{audio,exportedGlb,referenceVideo,comparisonReport:comparison,reviewResult:review},
    sourceModel:{gitBlobSha1:dh85.modelSourceGitBlobSha1.toLowerCase()},
    humanReview:{
      approvalStatus:dh86.approvalStatus,
      reviewer:{...dh86.reviewer},
      comparisonReportSha256:dh86.comparisonReportSha256.toLowerCase(),
      checklist:{...dh86.checklist},
      approvalGates:{...dh86.approvalGates}
    },
    packaging:{
      status:"NOT_PACKAGED",
      archiveCreated:false,
      deployed:false,
      published:false
    },
    uploaded:false,
    persisted:false,
    limitations:[
      "This manifest verifies local file hashes and the DH-86 human review record; it does not create or sign an archive.",
      "READY_FOR_OFFLINE_PACKAGING is not a deployment, publication or production certification.",
      "The human approval applies only to the exact media hashes listed in this manifest.",
      "Rights and consent evidence remain declarations recorded upstream, not independent legal verification."
    ]
  };
}
