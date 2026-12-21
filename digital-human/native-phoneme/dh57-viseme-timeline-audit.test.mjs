import test from "node:test";
import assert from "node:assert/strict";
import { auditDH57VisemeTimeline, DH57_SCHEMA } from "./dh57-viseme-timeline-audit.mjs";

const hash = "f".repeat(64);
const makeInput = () => ({
  schema: "aivault.dh56.reviewed-viseme-timeline.v1",
  timeline: {
    schema: "aivault.dh48.native-viseme-timeline.v1",
    sourceAudioSha256: hash,
    durationSeconds: 0.5,
    phones: [
      { phone: "m", viseme: "PP", startSeconds: 0.1, endSeconds: 0.22 },
      { phone: "a", viseme: "aa", startSeconds: 0.22, endSeconds: 0.4 },
      { phone: "sil", viseme: "sil", startSeconds: 0.4, endSeconds: 0.5 }
    ],
    visemeTracks: [
      { channel: "PP", keyframes: [{ time: 0.1, weight: 0 }, { time: 0.16, weight: 1 }, { time: 0.22, weight: 0 }] },
      { channel: "aa", keyframes: [{ time: 0.22, weight: 0 }, { time: 0.31, weight: 1 }, { time: 0.4, weight: 0 }] }
    ]
  },
  reviewedPhones: [
    { phone: "m", startMs: 100, endMs: 220 },
    { phone: "a", startMs: 220, endMs: 400 },
    { phone: "sil", startMs: 400, endMs: 500 }
  ],
  reviewProvenance: { sourceAudioSha256: hash, reviewBatchId: "dh57-review-01" }
});

test("accepts structurally valid reviewed viseme timeline", () => {
  const result = auditDH57VisemeTimeline(makeInput());
  assert.equal(result.schema, DH57_SCHEMA);
  assert.equal(result.status, "STRUCTURE_VALID");
  assert.equal(result.voicedPhoneCount, 2);
  assert.equal(result.silencePhoneCount, 1);
  assert.equal(result.errorCount, 0);
});

test("is read-only and leaves source timeline unchanged", () => {
  const input = makeInput();
  const before = JSON.stringify(input);
  auditDH57VisemeTimeline(input);
  assert.equal(JSON.stringify(input), before);
});

test("flags missing viseme track", () => {
  const input = makeInput();
  input.timeline.visemeTracks = input.timeline.visemeTracks.filter(x => x.channel !== "PP");
  const result = auditDH57VisemeTimeline(input);
  assert.equal(result.status, "STRUCTURAL_ISSUES_FOUND");
  assert.equal(result.findings[0].code, "PHONE_VISEME_TRACK_MISSING");
});

test("flags phone with no active keyframe in its interval", () => {
  const input = makeInput();
  input.timeline.visemeTracks[0].keyframes = [{ time: 0, weight: 0 }, { time: 0.5, weight: 0 }];
  const result = auditDH57VisemeTimeline(input);
  assert.ok(result.findings.some(x => x.code === "PHONE_HAS_NO_ACTIVE_VISEME_KEYFRAME"));
});

test("flags invalid or unsorted keyframes", () => {
  const input = makeInput();
  input.timeline.visemeTracks[0].keyframes = [{ time: 0.2, weight: 0.5 }, { time: 0.1, weight: 0.4 }];
  const result = auditDH57VisemeTimeline(input);
  assert.ok(result.findings.some(x => x.code === "KEYFRAME_INVALID_OR_UNSORTED"));
});

test("rejects source hash mismatch", () => {
  const input = makeInput();
  input.timeline.sourceAudioSha256 = "a".repeat(64);
  assert.throws(() => auditDH57VisemeTimeline(input), { code: "DH57_SOURCE_HASH_MISMATCH" });
});

test("rejects mismatched reviewed phone boundaries", () => {
  const input = makeInput();
  input.reviewedPhones[0].startMs = 99;
  const result = auditDH57VisemeTimeline(input);
  assert.ok(result.findings.some(x => x.code === "REVIEWED_PHONE_BOUNDARY_MISMATCH"));
});

test("rejects non-DH56 input", () => {
  const input = makeInput();
  input.schema = "unknown";
  assert.throws(() => auditDH57VisemeTimeline(input), { code: "DH57_DH56_INPUT_REQUIRED" });
});
