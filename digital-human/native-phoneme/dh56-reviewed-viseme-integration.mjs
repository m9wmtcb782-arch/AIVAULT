/**
 * DH-56 — Reviewed alignment → viseme timeline adapter.
 * DH-48 is injected explicitly so stacked feature branches do not hide dependencies.
 */
import { DH55_SCHEMA } from "./dh55-manual-alignment-review.mjs";

export const DH56_SCHEMA = "aivault.dh56.reviewed-viseme-integration.v1";
const fail = code => { const error = new TypeError(code); error.code = code; throw error; };

export function buildDH56ReviewedVisemeTimeline(reviewArtifact, buildVisemeTimeline, options = {}) {
  if (typeof buildVisemeTimeline !== "function") fail("DH56_VISEME_BUILDER_REQUIRED");
  if (reviewArtifact?.schema !== DH55_SCHEMA) fail("DH56_DH55_REVIEW_REQUIRED");
  if (!/^[a-f0-9]{64}$/i.test(reviewArtifact.sourceAudioSha256 ?? "")) fail("DH56_SOURCE_HASH_REQUIRED");
  if (reviewArtifact.originalAlignmentSchema !== "aivault.dh47.forced-alignment.v1") fail("DH56_DH47_ORIGIN_REQUIRED");
  if (typeof reviewArtifact.reviewBatchId !== "string" || !reviewArtifact.reviewBatchId.trim()) fail("DH56_REVIEW_BATCH_REQUIRED");
  if (!Array.isArray(reviewArtifact.originalSegments) || !Array.isArray(reviewArtifact.reviewedSegments) ||
      !Array.isArray(reviewArtifact.correctionAudit)) fail("DH56_REVIEW_ARTIFACT_INCOMPLETE");
  if (reviewArtifact.originalSegments.length < 1 ||
      reviewArtifact.originalSegments.length !== reviewArtifact.reviewedSegments.length ||
      reviewArtifact.originalSegments.length > 10000) fail("DH56_SEGMENT_COUNT_INVALID");
  if (reviewArtifact.correctionCount !== reviewArtifact.correctionAudit.length) fail("DH56_AUDIT_COUNT_MISMATCH");

  const hash = reviewArtifact.sourceAudioSha256.toLowerCase();
  const auditIndices = new Set();
  const reconstructed = {
    schema: reviewArtifact.originalAlignmentSchema,
    sourceAudioSha256: hash,
    modelVersion: reviewArtifact.sourceModelVersion ?? null,
    segments: reviewArtifact.reviewedSegments.map((segment, index) => {
      const original = reviewArtifact.originalSegments[index];
      if (!original || segment.phone !== original.phone || segment.char !== original.char ||
          segment.pinyin !== original.pinyin || segment.tone !== original.tone) {
        fail("DH56_PHONE_IDENTITY_MISMATCH_" + index);
      }
      if (segment.review?.status === "UNCHANGED") {
        if (segment.startMs !== original.startMs || segment.endMs !== original.endMs) {
          fail("DH56_UNAUDITED_BOUNDARY_CHANGE_" + index);
        }
      } else if (segment.review?.status !== "HUMAN_CORRECTION_ACCEPTED") {
        fail("DH56_REVIEW_STATUS_INVALID_" + index);
      }
      if (!Number.isFinite(segment.startMs) || !Number.isFinite(segment.endMs) ||
          segment.startMs < 0 || segment.endMs <= segment.startMs) fail("DH56_REVIEWED_TIME_INVALID_" + index);
      return {...segment};
    })
  };

  // Validate every audit row against the immutable original and reviewed values.
  for (const [i, row] of reviewArtifact.correctionAudit.entries()) {
    if (!Number.isInteger(row.segmentIndex) || row.segmentIndex < 0 ||
        row.segmentIndex >= reconstructed.segments.length) fail("DH56_AUDIT_INDEX_INVALID_" + i);
    if (auditIndices.has(row.segmentIndex)) fail("DH56_AUDIT_DUPLICATE_INDEX_" + i);
    auditIndices.add(row.segmentIndex);
    const original = reviewArtifact.originalSegments[row.segmentIndex];
    const reviewed = reconstructed.segments[row.segmentIndex];
    if (row.originalStartMs !== original.startMs || row.originalEndMs !== original.endMs ||
        row.reviewedStartMs !== reviewed.startMs || row.reviewedEndMs !== reviewed.endMs ||
        row.decision !== "ACCEPT" || row.reviewBatchId !== reviewArtifact.reviewBatchId ||
        reviewed.review?.status !== "HUMAN_CORRECTION_ACCEPTED" ||
        row.reason !== reviewed.review.reason) {
      fail("DH56_AUDIT_VALUE_MISMATCH_" + i);
    }
  }

  for (let index = 0; index < reconstructed.segments.length; index++) {
    const status = reconstructed.segments[index].review?.status;
    if (status === "HUMAN_CORRECTION_ACCEPTED" && !auditIndices.has(index)) {
      fail("DH56_ACCEPTED_CORRECTION_WITHOUT_AUDIT_" + index);
    }
  }

  const timeline = buildVisemeTimeline(reconstructed, options);
  if (timeline?.schema !== "aivault.dh48.native-viseme-timeline.v1" ||
      timeline.sourceAudioSha256?.toLowerCase() !== hash) fail("DH56_DH48_TIMELINE_INVALID");
  return Object.freeze({
    schema: DH56_SCHEMA,
    sourceAudioSha256: hash,
    sourceReviewSchema: reviewArtifact.schema,
    reviewBatchId: reviewArtifact.reviewBatchId,
    correctionCount: reviewArtifact.correctionCount,
    originalSegments: Object.freeze(reviewArtifact.originalSegments.map(x => Object.freeze({...x}))),
    reviewedPhoneCount: reconstructed.segments.length,
    visemeTimeline: timeline,
    provenance: Object.freeze({
      alignmentSchema: reviewArtifact.originalAlignmentSchema,
      visemeSchema: timeline.schema,
      mappingStatus: timeline.mappingStatus,
      trainingStatus: "NOT_TRAINED"
    }),
    limitations: Object.freeze([
      "Viseme output uses the injected DH-48 rule-based mapping; this is not learned coarticulation.",
      "DH-55 human acceptance is not independent proof that a boundary is phonetically correct.",
      "This adapter does not deform a face mesh or render animation.",
      "Singing articulation and timing require rights-cleared real-recording evaluation."
    ])
  });
}
