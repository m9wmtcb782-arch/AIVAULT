/**
 * DH-56 — Reviewed alignment → DH-48 viseme timeline adapter.
 * Requires a DH-55 review artifact and never mutates it.
 */
import { DH55_SCHEMA } from "./dh55-manual-alignment-review.mjs";
import { buildDH48VisemeTimeline } from "./dh48-native-viseme-bridge.mjs";

export const DH56_SCHEMA = "aivault.dh56.reviewed-viseme-integration.v1";
const fail = code => { const error = new TypeError(code); error.code = code; throw error; };

export function buildDH56ReviewedVisemeTimeline(reviewArtifact, options = {}) {
  if (reviewArtifact?.schema !== DH55_SCHEMA) fail("DH56_DH55_REVIEW_REQUIRED");
  if (!/^[a-f0-9]{64}$/i.test(reviewArtifact.sourceAudioSha256 ?? "")) fail("DH56_SOURCE_HASH_REQUIRED");
  if (reviewArtifact.originalAlignmentSchema !== "aivault.dh47.forced-alignment.v1") fail("DH56_DH47_ORIGIN_REQUIRED");
  if (!Array.isArray(reviewArtifact.originalSegments) || !Array.isArray(reviewArtifact.reviewedSegments) ||
      !Array.isArray(reviewArtifact.correctionAudit)) fail("DH56_REVIEW_ARTIFACT_INCOMPLETE");
  if (reviewArtifact.originalSegments.length < 1 ||
      reviewArtifact.originalSegments.length !== reviewArtifact.reviewedSegments.length ||
      reviewArtifact.originalSegments.length > 10000) fail("DH56_SEGMENT_COUNT_INVALID");
  if (reviewArtifact.correctionCount !== reviewArtifact.correctionAudit.length) fail("DH56_AUDIT_COUNT_MISMATCH");

  const hash = reviewArtifact.sourceAudioSha256.toLowerCase();
  const reconstructed = {
    schema: reviewArtifact.originalAlignmentSchema,
    sourceAudioSha256: hash,
    modelVersion: reviewArtifact.sourceModelVersion ?? null,
    segments: reviewArtifact.reviewedSegments.map((segment, index) => {
      const original = reviewArtifact.originalSegments[index];
      if (!original || segment.phone !== original.phone) fail("DH56_PHONE_IDENTITY_MISMATCH_" + index);
      if (!Number.isFinite(segment.startMs) || !Number.isFinite(segment.endMs) ||
          segment.startMs < 0 || segment.endMs <= segment.startMs) fail("DH56_REVIEWED_TIME_INVALID_" + index);
      return {...segment};
    })
  };

  // Validate each audit row against the immutable original and reviewed values.
  for (const [i, row] of reviewArtifact.correctionAudit.entries()) {
    if (!Number.isInteger(row.segmentIndex) || row.segmentIndex < 0 ||
        row.segmentIndex >= reconstructed.segments.length) fail("DH56_AUDIT_INDEX_INVALID_" + i);
    const original = reviewArtifact.originalSegments[row.segmentIndex];
    const reviewed = reconstructed.segments[row.segmentIndex];
    if (row.originalStartMs !== original.startMs || row.originalEndMs !== original.endMs ||
        row.reviewedStartMs !== reviewed.startMs || row.reviewedEndMs !== reviewed.endMs ||
        row.decision !== "ACCEPT") fail("DH56_AUDIT_VALUE_MISMATCH_" + i);
  }

  const timeline = buildDH48VisemeTimeline(reconstructed, options);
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
      "Viseme output uses the DH-48 rule-based mapping; this is not learned coarticulation.",
      "DH-55 human acceptance is not independent proof that a boundary is phonetically correct.",
      "This adapter does not deform a face mesh or render animation.",
      "Singing articulation and timing require rights-cleared real-recording evaluation."
    ])
  });
}
