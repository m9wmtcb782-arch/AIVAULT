/**
 * DH-75 reviewed-alignment -> DH-55 viseme adapter.
 *
 * DH-75 emits candidate boundaries only. This adapter requires an explicit
 * reviewer attestation and a DH-56 map compiled from approved DH-70 evidence.
 * It never promotes candidate alignment or candidate viseme mappings itself.
 */
import { createDH55PhonemeVisemeTimeline } from "./dh55-phoneme-viseme-sync.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const finite = Number.isFinite;
const REVIEW_METHODS = new Set(["human_audio_video_review", "human_frame_annotation"]);
function assert(ok, code, Type = TypeError) {
  if (!ok) throw new Type(code);
}

/**
 * @param {object} input
 * @param {object} input.alignmentResult DH-75 result, candidate-only.
 * @param {Array<{phone:string,startMs:number,endMs:number}>} input.reviewedSegments
 * @param {object} input.reviewEvidence explicit human-review attestation.
 * @param {object} input.singingTimeline DH-54 contour timeline for the same audio.
 * @param {object} input.approvedVisemeMap DH-56 compiled map from DH-70-approved entries.
 */
export function buildDh75ReviewedVisemeTimeline({
  alignmentResult, reviewedSegments, reviewEvidence, singingTimeline,
  approvedVisemeMap, frameRate = 30
} = {}) {
  assert(alignmentResult?.method === "DH75_DH79_CTC_TO_DH74_KNOWN_SINGING_ALIGNMENT" &&
    alignmentResult.status === "CANDIDATE_REQUIRES_HUMAN_REVIEW" &&
    alignmentResult.alignment?.alignmentStatus === "candidate_requires_human_review",
  "DH75_CANDIDATE_ALIGNMENT_REQUIRED");
  const sourceAudioSha256 = alignmentResult.sourceAudioSha256;
  assert(SHA256.test(sourceAudioSha256 || ""), "DH75_SOURCE_AUDIO_HASH_REQUIRED");
  const durationMs = alignmentResult.durationMs;
  assert(finite(durationMs) && durationMs > 0 && durationMs <= 600000,
    "DH75_ALIGNMENT_DURATION_INVALID");

  assert(reviewEvidence && typeof reviewEvidence === "object" &&
    reviewEvidence.status === "approved" &&
    typeof reviewEvidence.reviewerId === "string" && reviewEvidence.reviewerId.trim() &&
    typeof reviewEvidence.reviewedAt === "string" && finite(Date.parse(reviewEvidence.reviewedAt)) &&
    REVIEW_METHODS.has(reviewEvidence.method) &&
    reviewEvidence.sourceAudioSha256?.toLowerCase() === sourceAudioSha256.toLowerCase(),
  "DH75_HUMAN_REVIEW_EVIDENCE_REQUIRED");
  assert(Array.isArray(reviewedSegments) &&
    reviewedSegments.length === alignmentResult.alignment.phonemes.length &&
    reviewedSegments.length > 0,
  "DH75_REVIEWED_SEGMENT_COUNT_MISMATCH");

  assert(approvedVisemeMap?.schema === "aivault.dh56.mandarin-darkstar-map.v1" &&
    approvedVisemeMap.mappingStatus === "APPROVED_ENTRIES_ONLY" &&
    approvedVisemeMap.visemeMap && typeof approvedVisemeMap.visemeMap === "object",
  "DH75_DH70_APPROVED_VISEME_MAP_REQUIRED");
  assert(singingTimeline?.method === "DH54_DH42_DH51_PITCH_CONTOUR_TIMELINE" &&
    singingTimeline.sourceAudioSha256?.toLowerCase() === sourceAudioSha256.toLowerCase() &&
    Math.abs(singingTimeline.durationMs - durationMs) <= 1 &&
    Array.isArray(singingTimeline.events),
  "DH75_DH54_SOURCE_TIMELINE_MISMATCH");

  let previousStart = -Infinity, previousEnd = 0;
  const candidateSegments = alignmentResult.alignment.phonemes;
  const phoneSegments = reviewedSegments.map((segment, index) => {
    const candidate = candidateSegments[index];
    assert(segment && typeof segment.phone === "string" &&
      segment.phone.normalize("NFC").trim().toLowerCase() ===
        candidate.symbol.normalize("NFC").trim().toLowerCase(),
    "DH75_REVIEWED_PHONE_SEQUENCE_MISMATCH:" + index);
    assert(finite(segment.startMs) && finite(segment.endMs) &&
      segment.startMs >= 0 && segment.endMs > segment.startMs &&
      segment.endMs <= durationMs && segment.startMs >= previousStart &&
      segment.startMs >= previousEnd - 0.001,
    "DH75_REVIEWED_BOUNDARY_INVALID:" + index);
    assert(Object.hasOwn(approvedVisemeMap.visemeMap, segment.phone),
      "DH75_PHONE_HAS_NO_APPROVED_VISEME:" + segment.phone);
    previousStart = segment.startMs;
    previousEnd = segment.endMs;
    return {
      phone: segment.phone,
      startMs: segment.startMs,
      endMs: segment.endMs,
      status: "aligned",
      meanScore: candidate.meanFramePosterior
    };
  });

  const timeline = createDH55PhonemeVisemeTimeline({
    phoneSegments, singingTimeline,
    visemeMap: approvedVisemeMap.visemeMap,
    durationMs, frameRate, sourceAudioSha256
  });
  return Object.freeze({
    ...timeline,
    method: "DH75_REVIEWED_ALIGNMENT_TO_DH55_VISEME_TIMELINE",
    reviewProvenance: Object.freeze({
      status: "reviewer_attested",
      reviewerId: reviewEvidence.reviewerId.trim(),
      reviewedAt: reviewEvidence.reviewedAt,
      method: reviewEvidence.method,
      sourceAudioSha256: sourceAudioSha256.toLowerCase(),
      reviewedSegmentCount: phoneSegments.length
    }),
    sourceAlignmentMethod: alignmentResult.method,
    sourceAlignmentStatus: alignmentResult.status,
    automaticApproval: false,
    candidatePromotion: false,
    productionEligible: false,\n    reviewReady: true,
    limitations: [
      "Boundary and phone review is caller-attested; this adapter does not independently authenticate the reviewer.",
      "The supplied DH-56 map must be compiled from DH-70-approved evidence; the adapter checks its schema/status but does not re-run corpus rights validation.",
      "The viseme mapping and face-control weights still require real singing/video calibration and human review.",
      "No audio recognition, boundary correction, model training, upload, or persistence is performed."
    ]
  });
}
