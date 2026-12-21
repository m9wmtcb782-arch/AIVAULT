/**
 * DH-54 — Native singing/lyric alignment evidence audit.
 * Audits supplied DH-47 phone boundaries against DH-49 frame evidence.
 * It never rewrites alignment timestamps or claims automatic realignment.
 */
export const DH54_SCHEMA = "aivault.dh54.singing-alignment-audit.v1";
const finite = Number.isFinite;
const fail = code => { const error = new TypeError(code); error.code = code; throw error; };
const median = values => {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid-1] + sorted[mid]) / 2;
};
const centsBetween = (a,b) => 1200 * Math.log2(a / b);

function validate(alignment, singing, options) {
  if (!alignment || alignment.schema !== "aivault.dh47.forced-alignment.v1") fail("DH54_DH47_ALIGNMENT_REQUIRED");
  if (!singing || singing.schema !== "aivault.dh49.native-singing-analysis.v1") fail("DH54_DH49_ANALYSIS_REQUIRED");
  if (!/^[a-f0-9]{64}$/i.test(alignment.sourceAudioSha256 ?? "") ||
      !/^[a-f0-9]{64}$/i.test(singing.sourceAudioSha256 ?? "")) fail("DH54_SOURCE_HASH_REQUIRED");
  if (alignment.sourceAudioSha256.toLowerCase() !== singing.sourceAudioSha256.toLowerCase()) fail("DH54_SOURCE_AUDIO_HASH_MISMATCH");
  if (!Array.isArray(alignment.segments) || !alignment.segments.length || alignment.segments.length > 10000) fail("DH54_SEGMENTS_INVALID");
  if (!Array.isArray(singing.frames) || !singing.frames.length || singing.frames.length > 50000) fail("DH54_FRAMES_INVALID");
  if (!finite(singing.hopMs) || singing.hopMs <= 0 || !finite(singing.frameMs) || singing.frameMs <= 0) fail("DH54_FRAME_TIMING_INVALID");
  if (!finite(options.boundaryWindowMs) || options.boundaryWindowMs < 20 || options.boundaryWindowMs > 500) fail("DH54_BOUNDARY_WINDOW_INVALID");
  if (!finite(options.minimumBoundaryFrames) || !Number.isInteger(options.minimumBoundaryFrames) || options.minimumBoundaryFrames < 1 || options.minimumBoundaryFrames > 30) fail("DH54_MIN_BOUNDARY_FRAMES_INVALID");
  let previousEnd = -Infinity;
  for (const [i,s] of alignment.segments.entries()) {
    if (!finite(s.startMs) || !finite(s.endMs) || s.startMs < 0 || s.endMs <= s.startMs || s.startMs < previousEnd) fail("DH54_SEGMENT_TIME_INVALID_" + i);
    if (typeof s.phone !== "string" || !s.phone.trim()) fail("DH54_SEGMENT_PHONE_INVALID_" + i);
    previousEnd = s.endMs;
  }
  let previousCenter = -Infinity;
  for (const [i,f] of singing.frames.entries()) {
    if (!finite(f.centerMs) || f.centerMs <= previousCenter) fail("DH54_FRAME_TIME_INVALID_" + i);
    if (typeof f.voiced !== "boolean") fail("DH54_VOICED_FLAG_INVALID_" + i);
    if (f.f0Hz !== null && (!finite(f.f0Hz) || f.f0Hz <= 0)) fail("DH54_F0_INVALID_" + i);
    if (f.f0Confidence !== undefined && (!finite(f.f0Confidence) || f.f0Confidence < 0 || f.f0Confidence > 1)) fail("DH54_F0_CONFIDENCE_INVALID_" + i);
    previousCenter = f.centerMs;
  }
  if (singing.notes !== undefined && !Array.isArray(singing.notes)) fail("DH54_NOTES_INVALID");
  for (const [i,n] of (singing.notes ?? []).entries()) {
    if (!finite(n.startMs) || !finite(n.endMs) || n.startMs < 0 || n.endMs <= n.startMs) fail("DH54_NOTE_TIME_INVALID_" + i);
  }
}

function lowerBoundFrame(frames, timeMs) {
  let low = 0, high = frames.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (frames[mid].centerMs < timeMs) low = mid + 1;
    else high = mid;
  }
  return low;
}

function frameRange(frames, startMs, endMs) {
  const start = lowerBoundFrame(frames, startMs);
  const end = lowerBoundFrame(frames, endMs);
  return frames.slice(start, end);
}

function boundaryEvidence(frames, timeMs, windowMs, minimumFrames) {
  const near = frameRange(frames, timeMs - windowMs, timeMs + windowMs + Number.EPSILON);
  const left = near.filter(f => f.centerMs < timeMs && f.voiced && finite(f.f0Hz) && f.f0Hz > 0);
  const right = near.filter(f => f.centerMs >= timeMs && f.voiced && finite(f.f0Hz) && f.f0Hz > 0);
  const leftPitch = median(left.map(f => f.f0Hz));
  const rightPitch = median(right.map(f => f.f0Hz));
  const delta = leftPitch !== null && rightPitch !== null ? Math.abs(centsBetween(leftPitch,rightPitch)) : null;
  const enough = near.length >= minimumFrames;
  return {
    frameCount: near.length,
    voicedFrameCount: near.filter(f=>f.voiced && finite(f.f0Hz) && f.f0Hz>0).length,
    leftVoicedFrameCount: left.length,
    rightVoicedFrameCount: right.length,
    pitchStepCents: delta === null ? null : Number(delta.toFixed(1)),
    pitchDiscontinuity: delta !== null && delta >= 450,
    evidenceStatus: !enough ? "INSUFFICIENT_BOUNDARY_FRAMES" : (delta === null ? "PITCH_CONTINUITY_UNAVAILABLE" : (delta >= 450 ? "PITCH_DISCONTINUITY_REVIEW" : "BOUNDARY_EVIDENCE_AVAILABLE"))
  };
}

export function auditDH54SingingAlignment(alignment, singing, {
  boundaryWindowMs = 100,
  minimumBoundaryFrames = 4,
  lowVoicedCoverageRatio = 0.25,
  noteCrossingReviewRatio = 0.5
} = {}) {
  validate(alignment, singing, {boundaryWindowMs,minimumBoundaryFrames});
  if (!finite(lowVoicedCoverageRatio) || lowVoicedCoverageRatio < 0 || lowVoicedCoverageRatio > 1) fail("DH54_VOICED_COVERAGE_THRESHOLD_INVALID");
  if (!finite(noteCrossingReviewRatio) || noteCrossingReviewRatio < 0 || noteCrossingReviewRatio > 1) fail("DH54_NOTE_CROSSING_THRESHOLD_INVALID");

  const frames = singing.frames;
  const segments = alignment.segments.map((segment,index) => {
    const within = frameRange(frames, segment.startMs, segment.endMs);
    const voiced = within.filter(f => f.voiced && finite(f.f0Hz) && f.f0Hz > 0);
    const voicedCoverage = within.length ? voiced.length / within.length : null;
    const crossingNotes = (singing.notes ?? []).filter(n => n.startMs < segment.startMs && n.endMs > segment.startMs ||
      n.startMs < segment.endMs && n.endMs > segment.endMs);
    const overlappingNotes = (singing.notes ?? []).filter(n => n.startMs < segment.endMs && n.endMs > segment.startMs);
    const crossingNoteRatio = overlappingNotes.length ? crossingNotes.length / overlappingNotes.length : 0;
    const startBoundary = boundaryEvidence(frames,segment.startMs,boundaryWindowMs,minimumBoundaryFrames);
    const endBoundary = boundaryEvidence(frames,segment.endMs,boundaryWindowMs,minimumBoundaryFrames);
    const reasons = [];
    if (within.length < minimumBoundaryFrames) reasons.push("LOW_SEGMENT_FRAME_SUPPORT");
    if (voicedCoverage !== null && voicedCoverage < lowVoicedCoverageRatio) reasons.push("LOW_VOICED_FRAME_COVERAGE");
    if (startBoundary.frameCount < minimumBoundaryFrames) reasons.push("INSUFFICIENT_START_BOUNDARY_FRAMES");
    if (endBoundary.frameCount < minimumBoundaryFrames) reasons.push("INSUFFICIENT_END_BOUNDARY_FRAMES");
    if (startBoundary.pitchDiscontinuity) reasons.push("START_BOUNDARY_PITCH_DISCONTINUITY");
    if (endBoundary.pitchDiscontinuity) reasons.push("END_BOUNDARY_PITCH_DISCONTINUITY");
    if (crossingNotes.length && crossingNoteRatio >= noteCrossingReviewRatio) reasons.push("NOTE_EVENT_CROSSES_PHONE_BOUNDARY");
    const review = reasons.length > 0 || startBoundary.frameCount < minimumBoundaryFrames || endBoundary.frameCount < minimumBoundaryFrames;
    return {
      ...segment,
      audit: {
        frameCount: within.length,
        voicedFrameCount: voiced.length,
        voicedCoverageRatio: voicedCoverage === null ? null : Number(voicedCoverage.toFixed(4)),
        medianF0Hz: median(voiced.map(f=>f.f0Hz)),
        crossingNoteEventCount: crossingNotes.length,
        crossingNoteRatio: Number(crossingNoteRatio.toFixed(4)),
        startBoundary,
        endBoundary,
        status: review ? "REQUIRES_MANUAL_REVIEW" : "EVIDENCE_CONSISTENT_NOT_PROOF_OF_ALIGNMENT",
        reviewReasons: reasons
      }
    };
  });
  const reviewed = segments.filter(s=>s.audit.status==="REQUIRES_MANUAL_REVIEW").length;
  return {
    schema: DH54_SCHEMA,
    engine: "AIVAULT_DH54_NATIVE_SINGING_ALIGNMENT_EVIDENCE_AUDIT",
    sourceAudioSha256: alignment.sourceAudioSha256.toLowerCase(),
    alignmentSchema: alignment.schema,
    singingSchema: singing.schema,
    parameters: {boundaryWindowMs,minimumBoundaryFrames,lowVoicedCoverageRatio,noteCrossingReviewRatio},
    segmentCount: segments.length,
    manualReviewCount: reviewed,
    segments,
    boundaryPolicy: "ORIGINAL_DH47_START_END_TIMESTAMPS_ARE_PRESERVED; NO_AUTOMATIC_BOUNDARY_MOVEMENT",
    interpretation: "HEURISTIC_EVIDENCE_AUDIT_ONLY_NOT_AUTOMATIC_REALIGNMENT",
    limitations: [
      "DH54 audits supplied DH47 boundaries; it does not perform ASR, lyric recognition or forced realignment.",
      "Pitch discontinuity can be musically correct at a note change and is only a review cue.",
      "DH49 mixed-mono F0 may track accompaniment rather than the singer.",
      "Note-event overlap is not proof that a phone boundary is wrong.",
      "No confidence value is a calibrated probability; rights-cleared real-song evaluation remains required."
    ]
  };
}
