import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDH56ReviewedVisemeTimeline,
  DH56_SCHEMA,
  DH55_SCHEMA
} from "./dh56-reviewed-viseme-timeline.mjs";

const hash = "e".repeat(64);
const review = () => ({
  schema: DH55_SCHEMA,
  sourceAudioSha256: hash,
  reviewBatchId: "review-56-001",
  originalAlignmentSchema: "aivault.dh47.forced-alignment.v1",
  originalSegments: [
    { phone: "m", startMs: 100, endMs: 220, char: "媽" },
    { phone: "a", startMs: 220, endMs: 400, char: "媽" }
  ],
  reviewedSegments: [
    { phone: "m", startMs: 90, endMs: 215, char: "媽", review: { status: "HUMAN_CORRECTION_ACCEPTED", reviewBatchId: "review-56-001", reason: "waveform review" } },
    { phone: "a", startMs: 215, endMs: 405, char: "媽", review: { status: "UNCHANGED" } }
  ],
  correctionAudit: [{ segmentIndex: 0, originalStartMs: 100, originalEndMs: 220, reviewedStartMs: 90, reviewedEndMs: 215, decision: "ACCEPT", reason: "waveform review" }],
  correctionCount: 1,
  trainingStatus: "NOT_TRAINED"
});
function fakeBuilder(alignment) {
  return {
    sourceAudioSha256: alignment.sourceAudioSha256,
    phones: alignment.segments.map(s => ({
      phone: s.phone,
      startSeconds: s.startMs / 1000,
      endSeconds: s.endMs / 1000
    })),
    visemeTracks: [{ channel: "PP", keyframes: [{ time: 0.09, weight: 1 }] }]
  };
}

test("uses reviewed timestamps and preserves original review provenance", () => {
  const input = review();
  const result = buildDH56ReviewedVisemeTimeline(input, { buildVisemeTimeline: fakeBuilder });
  assert.equal(result.schema, DH56_SCHEMA);
  assert.equal(result.timeline.phones[0].startSeconds, 0.09);
  assert.equal(result.reviewedPhones[0].reviewStatus, "HUMAN_CORRECTION_ACCEPTED");
  assert.equal(result.reviewProvenance.originalSegments[0].startMs, 100);
  assert.equal(result.reviewProvenance.correctionAudit.length, 1);
  assert.equal(result.reviewProvenance.trainingStatus, "NOT_TRAINED");
});

test("does not modify the DH-55 input", () => {
  const input = review();
  const before = JSON.stringify(input);
  buildDH56ReviewedVisemeTimeline(input, { buildVisemeTimeline: fakeBuilder });
  assert.equal(JSON.stringify(input), before);
});

test("rejects missing injected DH-48-compatible builder", () => {
  assert.throws(() => buildDH56ReviewedVisemeTimeline(review()), { code: "DH56_VISEME_BUILDER_REQUIRED" });
});

test("rejects a source hash mismatch from the timeline builder", () => {
  assert.throws(() => buildDH56ReviewedVisemeTimeline(review(), {
    buildVisemeTimeline: () => ({ sourceAudioSha256: "f".repeat(64), phones: [], visemeTracks: [] })
  }), { code: "DH56_VISEME_TIMELINE_INVALID" });
});

test("rejects altered phone boundaries from the timeline builder", () => {
  assert.throws(() => buildDH56ReviewedVisemeTimeline(review(), {
    buildVisemeTimeline: alignment => ({
      sourceAudioSha256: hash,
      phones: alignment.segments.map((s, i) => ({ phone: s.phone, startSeconds: (s.startMs + (i ? 0 : 1)) / 1000, endSeconds: s.endMs / 1000 })),
      visemeTracks: []
    })
  }), { code: "DH56_PHONE_BOUNDARY_MISMATCH_0" });
});

test("rejects unreviewed or malformed DH-55 artifacts", () => {
  const input = review();
  input.schema = "unknown";
  assert.throws(() => buildDH56ReviewedVisemeTimeline(input, { buildVisemeTimeline: fakeBuilder }), { code: "DH56_DH55_REVIEW_REQUIRED" });
});

test("rejects overlapping reviewed segments", () => {
  const input = review();
  input.reviewedSegments[1].startMs = 200;
  assert.throws(() => buildDH56ReviewedVisemeTimeline(input, { buildVisemeTimeline: fakeBuilder }), { code: "DH56_REVIEWED_SEGMENTS_OVERLAP_1" });
});

test("rejects count mismatch from the builder", () => {
  assert.throws(() => buildDH56ReviewedVisemeTimeline(review(), {
    buildVisemeTimeline: () => ({ sourceAudioSha256: hash, phones: [], visemeTracks: [] })
  }), { code: "DH56_PHONE_COUNT_MISMATCH" });
});
