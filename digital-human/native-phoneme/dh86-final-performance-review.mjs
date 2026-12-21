/**
 * DH-86 — Human decision gate for a local DH-85 avatar/reference A/B comparison.
 * Approval is bound to exact media hashes and explicit review evidence.
 */
const SHA256=/^[a-f0-9]{64}$/i;
const SHA1=/^[a-f0-9]{40}$/i;
const CHECKLIST_KEYS=[
  "mouthShapesReviewed",
  "visemeTransitionsReviewed",
  "audioVideoTimingReviewed",
  "avatarIdentityAndMeshReviewed",
  "fullDurationReviewed"
];
function fail(code,Type=TypeError){const error=new Type(code);error.code=code;throw error;}
function requiredText(value,code,max=512){
  if(typeof value!=="string"||!value.trim()||value.trim().length>max)fail(code);
  return value.trim();
}
function validateComparison(report){
  if(!report||report.schema!=="aivault.dh85.local-av-animation-comparison.v1")
    fail("DH86_DH85_COMPARISON_REPORT_REQUIRED");
  for(const [field,code] of [
    ["sourceAudioSha256","DH86_SOURCE_AUDIO_HASH_INVALID"],
    ["exportedGlbSha256","DH86_EXPORTED_GLB_HASH_INVALID"],
    ["referenceVideoSha256","DH86_REFERENCE_VIDEO_HASH_INVALID"]
  ])if(!SHA256.test(report[field]??""))fail(code);
  if(!SHA1.test(report.modelSourceGitBlobSha1??""))fail("DH86_MODEL_SOURCE_GIT_BLOB_SHA1_INVALID");
  if(!Number.isFinite(report.audioDurationMs)||report.audioDurationMs<=0||
     !Number.isFinite(report.referenceVideoDurationMs)||report.referenceVideoDurationMs<=0)
    fail("DH86_MEDIA_DURATION_INVALID",RangeError);
  if(!Number.isFinite(report.videoOffsetMs)||Math.abs(report.videoOffsetMs)>10_000||
     !Number.isFinite(report.syncToleranceMs)||report.syncToleranceMs<10||report.syncToleranceMs>1_000)
    fail("DH86_VIDEO_SYNC_CONFIG_INVALID",RangeError);
  if(report.lastMeasuredVideoDriftMs!==null&&!Number.isFinite(report.lastMeasuredVideoDriftMs))
    fail("DH86_VIDEO_DRIFT_INVALID",RangeError);
  if(!Array.isArray(report.capturedReferenceFramesMs)||
     report.capturedReferenceFramesMs.length<1||report.capturedReferenceFramesMs.length>24)
    fail("DH86_REFERENCE_FRAME_EVIDENCE_REQUIRED",RangeError);
  let previous=-1;
  for(const time of report.capturedReferenceFramesMs){
    if(!Number.isInteger(time)||time<0||time>report.referenceVideoDurationMs||time<=previous)
      fail("DH86_REFERENCE_FRAME_TIMELINE_INVALID",RangeError);
    previous=time;
  }
  if(report.uploaded!==false||report.persisted!==false)
    fail("DH86_LOCAL_ONLY_PROVENANCE_REQUIRED");
  const clock=report.playbackClockSummary;
  if(clock!==null&&clock!==undefined){
    if(typeof clock!=="object"||!Number.isInteger(clock.sampleCount)||clock.sampleCount<0||
       !["INSUFFICIENT_SAMPLES","WITHIN_CONFIGURED_THRESHOLDS","REQUIRES_REVIEW"].includes(clock.status))
      fail("DH86_PLAYBACK_CLOCK_SUMMARY_INVALID");
  }
  return report;
}

export function buildDH86FinalPerformanceReview(comparisonReport,decision,options={}){
  const report=validateComparison(comparisonReport);
  const minFrameEvidenceCount=options.minFrameEvidenceCount??3;
  if(!Number.isInteger(minFrameEvidenceCount)||minFrameEvidenceCount<1||minFrameEvidenceCount>24)
    fail("DH86_MIN_FRAME_EVIDENCE_INVALID",RangeError);
  if(!decision||!["approve","reject","needs_review"].includes(decision.decision))
    fail("DH86_REVIEW_DECISION_INVALID");
  const reviewerId=requiredText(decision.reviewerId,"DH86_REVIEWER_ID_REQUIRED",128);
  const evidenceRef=requiredText(decision.evidenceRef,"DH86_REVIEW_EVIDENCE_REF_REQUIRED",512);
  const rationale=requiredText(decision.rationale,"DH86_REVIEW_RATIONALE_REQUIRED",2_000);
  const reviewMethod=requiredText(decision.reviewMethod,"DH86_REVIEW_METHOD_REQUIRED",128);
  if(typeof decision.reviewedAt!=="string"||!Number.isFinite(Date.parse(decision.reviewedAt)))
    fail("DH86_REVIEW_TIMESTAMP_INVALID");
  if(!SHA256.test(decision.comparisonReportSha256??""))
    fail("DH86_COMPARISON_REPORT_SHA256_REQUIRED");
  if(decision.comparisonReportSha256.toLowerCase()!==options.comparisonReportSha256?.toLowerCase())
    fail("DH86_COMPARISON_REPORT_HASH_MISMATCH");
  if(!decision.checklist||typeof decision.checklist!=="object"||
     CHECKLIST_KEYS.some(key=>typeof decision.checklist[key]!=="boolean"))
    fail("DH86_REVIEW_CHECKLIST_INVALID");
  const checklist=Object.fromEntries(CHECKLIST_KEYS.map(key=>[key,decision.checklist[key]]));
  const allReviewed=CHECKLIST_KEYS.every(key=>checklist[key]===true);
  const frameCoverage=report.capturedReferenceFramesMs.length>=minFrameEvidenceCount;
  const videoClockOkay=Number.isFinite(report.lastMeasuredVideoDriftMs)&&
    Math.abs(report.lastMeasuredVideoDriftMs)<=report.syncToleranceMs;
  const playbackClockOkay=report.playbackClockSummary?.status==="WITHIN_CONFIGURED_THRESHOLDS"&&
    report.playbackClockSummary.sampleCount>=2;
  const approvalGates={
    allChecklistItemsReviewed:allReviewed,
    referenceFrameCoverageMet:frameCoverage,
    videoClockWithinTolerance:videoClockOkay,
    playbackClockWithinConfiguredThresholds:playbackClockOkay
  };
  let approvalStatus,releaseEligible=false;
  if(decision.decision==="reject")approvalStatus="HUMAN_REJECTED";
  else if(decision.decision==="needs_review")approvalStatus="HUMAN_REVIEW_REQUIRED";
  else if(Object.values(approvalGates).every(Boolean)){
    approvalStatus="HUMAN_APPROVED_FOR_REVIEWED_SESSION";
    releaseEligible=true;
  }else approvalStatus="REQUIRES_MORE_EVIDENCE";
  return {
    schema:"aivault.dh86.final-performance-review.v1",
    approvalStatus,
    releaseEligible,
    decision:decision.decision,
    comparisonReportSha256:decision.comparisonReportSha256.toLowerCase(),
    sourceAudioSha256:report.sourceAudioSha256.toLowerCase(),
    exportedGlbSha256:report.exportedGlbSha256.toLowerCase(),
    modelSourceGitBlobSha1:report.modelSourceGitBlobSha1.toLowerCase(),
    referenceVideoSha256:report.referenceVideoSha256.toLowerCase(),
    media:{audioDurationMs:report.audioDurationMs,referenceVideoDurationMs:report.referenceVideoDurationMs},
    synchronization:{
      videoOffsetMs:report.videoOffsetMs,
      syncToleranceMs:report.syncToleranceMs,
      lastMeasuredVideoDriftMs:report.lastMeasuredVideoDriftMs,
      playbackClockSummary:report.playbackClockSummary??null
    },
    referenceFrameEvidence:{
      minFrameEvidenceCount,
      capturedReferenceFramesMs:[...report.capturedReferenceFramesMs],
      actualFrameCount:report.capturedReferenceFramesMs.length
    },
    reviewer:{
      reviewerId,
      reviewedAt:new Date(decision.reviewedAt).toISOString(),
      evidenceRef,
      reviewMethod,
      rationale
    },
    checklist,
    approvalGates,
    uploaded:false,
    persisted:false,
    limitations:[
      "Approval is a human decision bound to the exact audio, exported GLB and reference-video hashes.",
      "This record is not an independent certification of natural singing lip-sync or phoneme accuracy.",
      "WITHIN_CONFIGURED_THRESHOLDS only reflects caller-configured playback timing limits.",
      "No media is uploaded or persisted by this review builder."
    ]
  };
}
