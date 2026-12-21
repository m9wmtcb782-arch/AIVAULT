/**
 * DH-55 — Manual review ledger for DH-47 forced alignment.
 * Human corrections are explicit, hash-bound, immutable alongside originals.
 * No automatic training or inference is performed.
 */
export const DH55_SCHEMA = "aivault.dh55.manual-alignment-review.v1";
const finite = Number.isFinite;
const fail = code => { const error = new TypeError(code); error.code = code; throw error; };

function validateAlignment(alignment) {
  if (!alignment || alignment.schema !== "aivault.dh47.forced-alignment.v1") fail("DH55_DH47_ALIGNMENT_REQUIRED");
  if (!/^[a-f0-9]{64}$/i.test(alignment.sourceAudioSha256 ?? "")) fail("DH55_SOURCE_HASH_REQUIRED");
  if (!Array.isArray(alignment.segments) || !alignment.segments.length || alignment.segments.length > 10000) fail("DH55_SEGMENTS_INVALID");
  let previousEnd = -Infinity;
  for (const [index, segment] of alignment.segments.entries()) {
    if (!finite(segment.startMs) || !finite(segment.endMs) || segment.startMs < 0 || segment.endMs <= segment.startMs) fail("DH55_ORIGINAL_TIME_INVALID_" + index);
    if (segment.startMs < previousEnd) fail("DH55_ORIGINAL_ORDER_INVALID_" + index);
    previousEnd = segment.endMs;
  }
}

export function applyDH55ManualAlignmentReview(alignment, review) {
  validateAlignment(alignment);
  if (!review || !Array.isArray(review.corrections) || review.corrections.length > alignment.segments.length) fail("DH55_REVIEW_CORRECTIONS_INVALID");
  if (!/^[a-f0-9]{64}$/i.test(review.sourceAudioSha256 ?? "")) fail("DH55_REVIEW_SOURCE_HASH_REQUIRED");
  if (review.sourceAudioSha256.toLowerCase() !== alignment.sourceAudioSha256.toLowerCase()) fail("DH55_SOURCE_AUDIO_HASH_MISMATCH");
  if (typeof review.reviewBatchId !== "string" || !review.reviewBatchId.trim() || review.reviewBatchId.length > 128) fail("DH55_REVIEW_BATCH_ID_INVALID");

  const byIndex = new Map();
  for (const [i, correction] of review.corrections.entries()) {
    if (!correction || !Number.isInteger(correction.segmentIndex) || correction.segmentIndex < 0 || correction.segmentIndex >= alignment.segments.length) fail("DH55_SEGMENT_INDEX_INVALID_" + i);
    if (byIndex.has(correction.segmentIndex)) fail("DH55_DUPLICATE_SEGMENT_CORRECTION_" + correction.segmentIndex);
    if (!finite(correction.startMs) || !finite(correction.endMs) || correction.startMs < 0 || correction.endMs <= correction.startMs) fail("DH55_CORRECTION_TIME_INVALID_" + i);
    if (typeof correction.reason !== "string" || correction.reason.trim().length < 3 || correction.reason.length > 1000) fail("DH55_CORRECTION_REASON_REQUIRED_" + i);
    if (correction.decision !== "ACCEPT") fail("DH55_CORRECTION_NOT_ACCEPTED_" + i);
    byIndex.set(correction.segmentIndex, correction);
  }

  const reviewedSegments = alignment.segments.map((original, segmentIndex) => {
    const correction = byIndex.get(segmentIndex);
    if (!correction) return {...original, review:{status:"UNCHANGED"}};
    return {
      ...original,
      startMs: correction.startMs,
      endMs: correction.endMs,
      review: {
        status:"HUMAN_CORRECTION_ACCEPTED",
        reviewBatchId:review.reviewBatchId,
        reason:correction.reason.trim()
      }
    };
  });

  let previousEnd = -Infinity;
  for (const [index, segment] of reviewedSegments.entries()) {
    if (segment.startMs < previousEnd) fail("DH55_REVIEWED_ORDER_OR_OVERLAP_INVALID_" + index);
    previousEnd = segment.endMs;
  }

  const correctionAudit = [...byIndex.entries()].sort((a,b)=>a[0]-b[0]).map(([segmentIndex, correction]) => ({
    segmentIndex,
    originalStartMs:alignment.segments[segmentIndex].startMs,
    originalEndMs:alignment.segments[segmentIndex].endMs,
    reviewedStartMs:correction.startMs,
    reviewedEndMs:correction.endMs,
    reason:correction.reason.trim(),
    decision:"ACCEPT",
    reviewBatchId:review.reviewBatchId
  }));

  return {
    schema:DH55_SCHEMA,
    sourceAudioSha256:alignment.sourceAudioSha256.toLowerCase(),
    reviewBatchId:review.reviewBatchId,
    originalAlignmentSchema:alignment.schema,
    sourceModelVersion:alignment.modelVersion ?? null,
    originalSegments:alignment.segments.map(segment=>({...segment})),
    reviewedSegments,
    correctionAudit,
    correctionCount:correctionAudit.length,
    policy:"HUMAN_ACCEPTED_CORRECTIONS_ONLY; ORIGINALS_PRESERVED; NO_AUTOMATIC_TRAINING",
    trainingStatus:"NOT_TRAINED",
    limitations:[
      "A correction records a human decision; DH55 does not independently verify phonetic correctness.",
      "Corrections must remain ordered and non-overlapping; ambiguous overlaps are rejected.",
      "The source audio hash binds the review to an audio asset but does not prove usage rights.",
      "This output is a review artifact, not a model checkpoint or automatic alignment result."
    ]
  };
}
