import test from "node:test";
import assert from "node:assert/strict";
import { buildDh75ReviewedVisemeTimeline } from "./dh75-reviewed-viseme-adapter.mjs";

const hash = "a".repeat(64);
function fixture(overrides = {}) {
  const alignmentResult = {
    method: "DH75_DH79_CTC_TO_DH74_KNOWN_SINGING_ALIGNMENT",
    status: "CANDIDATE_REQUIRES_HUMAN_REVIEW",
    sourceAudioSha256: hash,
    durationMs: 1000,
    alignment: {
      alignmentStatus: "candidate_requires_human_review",
      phonemes: [
        { symbol: "a", startMs: 100, endMs: 400, meanFramePosterior: 0.8 },
        { symbol: "m", startMs: 400, endMs: 800, meanFramePosterior: 0.7 }
      ]
    }
  };
  const reviewedSegments = [
    { phone: "a", startMs: 110, endMs: 390 },
    { phone: "m", startMs: 410, endMs: 790 }
  ];
  const reviewEvidence = {
    status: "approved", reviewerId: "reviewer-test",
    reviewedAt: "2026-12-21T12:00:00Z",
    method: "human_frame_annotation", sourceAudioSha256: hash
  };
  const singingTimeline = {
    method: "DH54_DH42_DH51_PITCH_CONTOUR_TIMELINE",
    sourceAudioSha256: hash, durationMs: 1000, events: []
  };
  const approvedVisemeMap = {
    schema: "aivault.dh56.mandarin-darkstar-map.v1",
    mappingStatus: "APPROVED_ENTRIES_ONLY",
    visemeMap: { a: "vowel_a", m: "bilabial_closure" }
  };
  return {
    alignmentResult, reviewedSegments, reviewEvidence,
    singingTimeline, approvedVisemeMap, ...overrides
  };
}

test("bridges reviewed DH-75 phone boundaries into DH-55 viseme frames", () => {
  const result = buildDh75ReviewedVisemeTimeline(fixture());
  assert.equal(result.method, "DH75_REVIEWED_ALIGNMENT_TO_DH55_VISEME_TIMELINE");
  assert.equal(result.reviewReady, true);
  assert.equal(result.productionEligible, false);
  assert.equal(result.reviewProvenance.reviewerId, "reviewer-test");
  assert.equal(result.sourceAudioSha256, hash);
  assert.equal(result.phonemes.length, 2);
  assert.equal(result.phonemes[0].startMs, 110);
  assert.equal(result.phonemes[0].endMs, 390);
  assert.equal(result.phonemes[0].viseme, "vowel_a");
  assert.ok(result.frames.some(frame => frame.viseme === "bilabial_closure"));
});

test("rejects candidate alignment without explicit reviewer attestation", () => {
  const input = fixture();
  input.reviewEvidence = { ...input.reviewEvidence, status: "pending" };
  assert.throws(() => buildDh75ReviewedVisemeTimeline(input),
    /DH75_HUMAN_REVIEW_EVIDENCE_REQUIRED/);
});

test("rejects review evidence bound to a different source audio hash", () => {
  const input = fixture();
  input.reviewEvidence = { ...input.reviewEvidence, sourceAudioSha256: "b".repeat(64) };
  assert.throws(() => buildDh75ReviewedVisemeTimeline(input),
    /DH75_HUMAN_REVIEW_EVIDENCE_REQUIRED/);
});

test("rejects a reviewed phone sequence that differs from the DH-75 candidate", () => {
  const input = fixture();
  input.reviewedSegments[0] = { ...input.reviewedSegments[0], phone: "m" };
  assert.throws(() => buildDh75ReviewedVisemeTimeline(input),
    /DH75_REVIEWED_PHONE_SEQUENCE_MISMATCH/);
});

test("rejects overlap and any phone without an approved viseme entry", () => {
  const overlap = fixture();
  overlap.reviewedSegments[1] = { ...overlap.reviewedSegments[1], startMs: 380 };
  assert.throws(() => buildDh75ReviewedVisemeTimeline(overlap),
    /DH75_REVIEWED_BOUNDARY_INVALID/);
  const unmapped = fixture();
  unmapped.approvedVisemeMap = {
    ...unmapped.approvedVisemeMap, visemeMap: { a: "vowel_a" }
  };
  assert.throws(() => buildDh75ReviewedVisemeTimeline(unmapped),
    /DH75_PHONE_HAS_NO_APPROVED_VISEME/);
});

test("rejects mismatched DH-54 source audio provenance", () => {
  const input = fixture();
  input.singingTimeline = { ...input.singingTimeline, sourceAudioSha256: "c".repeat(64) };
  assert.throws(() => buildDh75ReviewedVisemeTimeline(input),
    /DH75_DH54_SOURCE_TIMELINE_MISMATCH/);
});
