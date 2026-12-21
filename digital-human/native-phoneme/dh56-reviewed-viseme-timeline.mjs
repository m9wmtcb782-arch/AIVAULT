/**
 * DH-56 — Reviewed alignment to viseme timeline adapter.
 * DH-55 review remains authoritative; the DH-48 builder is injected so this
 * branch does not silently depend on an unmerged parallel PR.
 */
export const DH56_SCHEMA = "aivault.dh56.reviewed-viseme-timeline.v1";
export const DH55_SCHEMA = "aivault.dh55.manual-alignment-review.v1";

const fail = code => {
  const error = new TypeError(code);
  error.code = code;
  throw error;
};
const finite = Number.isFinite;

function validateReview(review) {
  if (review?.schema !== DH55_SCHEMA) fail("DH56_DH55_REVIEW_REQUIRED");
  if (!/^[a-f0-9]{64}$/i.test(review.sourceAudioSha256 ?? "")) fail("DH56_SOURCE_HASH_REQUIRED");
  if (typeof review.reviewBatchId !== "string" || !review.reviewBatchId.trim()) fail("DH56_REVIEW_BATCH_REQUIRED");
  if (review.trainingStatus !== "NOT_TRAINED") fail("DH56_UNEXPECTED_TRAINING_STATUS");
  if (!Array.isArray(review.reviewedSegments) || !review.reviewedSegments.length ||
      !Array.isArray(review.originalSegments) ||
      review.reviewedSegments.length !== review.originalSegments.length) {
    fail("DH56_REVIEW_SEGMENTS_INVALID");
  }
  if (!Array.isArray(review.correctionAudit)) fail("DH56_REVIEW_AUDIT_INVALID");

  let previousEnd = -Infinity;
  for (const [index, segment] of review.reviewedSegments.entries()) {
    if (typeof segment.phone !== "string" || !segment.phone.trim() ||
        !finite(segment.startMs) || !finite(segment.endMs) ||
        segment.startMs < 0 || segment.endMs <= segment.startMs) {
      fail("DH56_REVIEWED_SEGMENT_INVALID_" + index);
    }
    if (segment.startMs < previousEnd) fail("DH56_REVIEWED_SEGMENTS_OVERLAP_" + index);
    previousEnd = segment.endMs;
  }
}

/**
 * Convert only DH-55's reviewedSegments to a DH-47-shaped input for the
 * injected DH-48 builder. Original timestamps and correction audit remain
 * attached as immutable provenance in the returned envelope.
 *
 * options.buildVisemeTimeline must be buildDH48VisemeTimeline-compatible.
 */
export function buildDH56ReviewedVisemeTimeline(review, options = {}) {
  validateReview(review);
  const build = options.buildVisemeTimeline;
  if (typeof build !== "function") fail("DH56_VISEME_BUILDER_REQUIRED");

  const alignment = {
    schema: review.originalAlignmentSchema,
    sourceAudioSha256: review.sourceAudioSha256,
    segments: review.reviewedSegments.map(segment => ({ ...segment }))
  };
  const timeline = build(alignment, options.timelineOptions ?? {});
  if (!timeline || !Array.isArray(timeline.phones) ||
      !Array.isArray(timeline.visemeTracks) ||
      timeline.sourceAudioSha256?.toLowerCase() !== review.sourceAudioSha256.toLowerCase()) {
    fail("DH56_VISEME_TIMELINE_INVALID");
  }
  if (timeline.phones.length !== review.reviewedSegments.length) {
    fail("DH56_PHONE_COUNT_MISMATCH");
  }

  const reviewedPhones = timeline.phones.map((phone, index) => {
    const source = review.reviewedSegments[index];
    const expectedStart = source.startMs / 1000;
    const expectedEnd = source.endMs / 1000;
    if (phone.phone !== source.phone ||
        Math.abs(phone.startSeconds - expectedStart) > 1e-9 ||
        Math.abs(phone.endSeconds - expectedEnd) > 1e-9) {
      fail("DH56_PHONE_BOUNDARY_MISMATCH_" + index);
    }
    return Object.freeze({
      index,
      phone: source.phone,
      char: source.char ?? source.text ?? null,
      pinyin: source.pinyin ?? null,
      startMs: source.startMs,
      endMs: source.endMs,
      reviewStatus: source.review?.status ?? "UNCHANGED",
      reviewBatchId: source.review?.reviewBatchId ?? null,
      reason: source.review?.reason ?? null
    });
  });

  return Object.freeze({
    schema: DH56_SCHEMA,
    timeline,
    reviewedPhones: Object.freeze(reviewedPhones),
    reviewProvenance: Object.freeze({
      sourceAudioSha256: review.sourceAudioSha256.toLowerCase(),
      reviewBatchId: review.reviewBatchId,
      correctionCount: review.correctionCount,
      correctionAudit: Object.freeze(review.correctionAudit.map(item => Object.freeze({ ...item }))),
      trainingStatus: "NOT_TRAINED",
      originalSegments: Object.freeze(review.originalSegments.map(item => Object.freeze({ ...item })))
    }),
    policy: "DH55_REVIEWED_BOUNDARIES_ONLY; ORIGINALS_PRESERVED; NO_AUTOMATIC_TRAINING",
    limitations: Object.freeze([
      "DH-56 adapts reviewed timestamps; it does not verify phonetic correctness.",
      "DH-48 phone-to-viseme mapping remains rule-based and requires phonetic review.",
      "No face mesh deformation, coarticulation model, vocal separation or ASR is performed.",
      "The DH-48 builder is injected; this module does not assume its PR is merged."
    ])
  });
}
