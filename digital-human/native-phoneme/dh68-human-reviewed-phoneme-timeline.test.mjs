import test from "node:test";
import assert from "node:assert/strict";
import { buildDH68HumanReviewedTimeline } from "./dh68-human-reviewed-phoneme-timeline.mjs";

const HASH = "a".repeat(64);
const RIGHTS = {
  sourceType: "original_recording",
  evidenceRef: "local-rights-record-001",
  usageScope: "inference",
  rightsConfirmed: true,
  consentConfirmed: true
};
const AUDIT = {
  reviewer: "human-reviewer",
  reviewedAt: "2026-12-21T04:00:00.000Z",
  evidenceRef: "review-session-001",
  reviewMethod: "listen"
};
function segment(candidatePhone, candidateTone, startMs, endMs, extra = {}) {
  return {
    startMs, endMs, candidatePhone, candidateTone,
    meanConfidence: 0.88,
    minConfidence: 0.75,
    reviewState: candidatePhone === null ? "unknown_candidate" : "high_confidence_candidate",
    chunkIndices: [0],
    status: "candidate",
    reviewRequired: true,
    ...extra
  };
}
function result(segments = [
  segment("n", 3, 0, 100),
  segment("i", 3, 100, 300),
  segment(null, null, 400, 500)
], extra = {}) {
  return {
    schema: "aivault.dh67.long-audio-candidate-inference.v1",
    sourceAudioSha256: HASH,
    durationMs: 1_000,
    merged: { segments },
    rightsEvidence: RIGHTS,
    approvalStatus: "CANDIDATE_ONLY",
    humanReviewRequired: true,
    automaticAlignment: false,
    transcriptGenerated: false,
    uploaded: false,
    persisted: false,
    modelVersion: "fixture-model",
    modelWeightsSource: "synthetic-test-fixture",
    trainedWeightsVerified: false,
    sampleRateCompatibility: "NOT_VERIFIED_MODEL_TRAINING_RATE_NOT_RECORDED",
    modelAccuracy: "NOT_VERIFIED",
    ...extra
  };
}
function decision(candidateIndex, extra = {}) {
  return {
    candidateIndex,
    decision: "approve",
    sourceAudioSha256: HASH,
    ...AUDIT,
    ...extra
  };
}
function completeDecisions() {
  return [
    decision(0, { symbol: "n", syllableId: "s1", text: "你", pinyin: "ni", tone: 3 }),
    decision(1, { symbol: "i", syllableId: "s1", text: "你", pinyin: "ni", tone: 3 }),
    decision(2, { symbol: "h", syllableId: "s2", text: "好", pinyin: "hao", tone: 3 })
  ];
}

test("exports a human-reviewed DH-20-style target shape without claiming runtime compatibility", () => {
  const output = buildDH68HumanReviewedTimeline(result(), completeDecisions());
  assert.equal(output.schema, "aivault.dh68.human-reviewed-phoneme-timeline.v1");
  assert.equal(output.alignmentStatus, "human_reviewed_complete");
  assert.equal(output.exportable, true);
  assert.equal(output.phonemeTimeline.durationSeconds, 1);
  assert.equal(output.phonemeTimeline.sourceAudioSha256, HASH);
  assert.deepEqual(output.phonemeTimeline.phonemes.map(phone => phone.symbol), ["n", "i", "h"]);
  assert.deepEqual(output.phonemeTimeline.phonemes.map(phone => [phone.start, phone.end]), [
    [0, 0.1], [0.1, 0.3], [0.4, 0.5]
  ]);
  assert.equal(output.syllables.length, 2);
  assert.equal(output.syllables[0].phones.length, 2);
  assert.equal(output.syllables[0].reviewed, true);
  assert.equal(output.humanReviewed, true);
  assert.equal(output.automaticApproval, false);
  assert.equal(output.upstreamModelInference, true);
  assert.equal(output.thisStageModelInference, false);
  assert.deepEqual(output.decisionLedger[0].candidate.chunkIndices, [0]);
  assert.equal(output.decisionLedger[0].approved.symbol, "n");
  assert.equal(output.uploaded, false);
  assert.equal(output.persisted, false);
  assert.equal(output.modelProvenance.trainedWeightsVerified, false);
});

test("requires a human symbol override to approve an unknown DH-67 candidate", () => {
  const decisions = completeDecisions();
  delete decisions[2].symbol;
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result(), decisions),
    /APPROVED_PHONE_SYMBOL_REQUIRED/
  );
});

test("keeps a needs-review decision non-exportable", () => {
  const decisions = completeDecisions();
  decisions[2] = decision(2, { decision: "needs_review", reason: "音素尚無法確認" });
  const output = buildDH68HumanReviewedTimeline(result(), decisions);
  assert.equal(output.alignmentStatus, "draft_needs_review");
  assert.equal(output.exportable, false);
  assert.equal(output.phonemeTimeline, null);
  assert.equal(output.needsReviewCandidates.length, 1);
  assert.equal(output.summary.needsReviewCount, 1);
});

test("preserves rejected candidates and marks the exported timeline partial", () => {
  const decisions = completeDecisions();
  decisions[2] = decision(2, { decision: "reject", reason: "此候選為伴奏殘留" });
  const output = buildDH68HumanReviewedTimeline(result(), decisions);
  assert.equal(output.alignmentStatus, "human_reviewed_partial");
  assert.equal(output.exportable, true);
  assert.equal(output.phonemeTimeline.phonemes.length, 2);
  assert.equal(output.rejectedCandidates.length, 1);
  assert.equal(output.rejectedCandidates[0].reason, "此候選為伴奏殘留");
});

test("requires one decision for every candidate and rejects duplicate indices", () => {
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result(), completeDecisions().slice(0, 2)),
    /ONE_DECISION_PER_CANDIDATE_REQUIRED/
  );
  const duplicate = completeDecisions();
  duplicate[2] = decision(1, { symbol: "h", syllableId: "s2", text: "好", pinyin: "hao", tone: 3 });
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result(), duplicate),
    /DUPLICATE_OR_INVALID_CANDIDATE_INDEX/
  );
});

test("binds every review decision to the exact DH-67 source audio hash", () => {
  const decisions = completeDecisions();
  decisions[1].sourceAudioSha256 = "b".repeat(64);
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result(), decisions),
    /REVIEW_SOURCE_HASH_MISMATCH/
  );
});

test("requires rights and consent evidence inherited from DH-67", () => {
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result([], { rightsEvidence: null }), []),
    /AUDIO_RIGHTS_AND_CONSENT_REQUIRED/
  );
});

test("requires reviewer identity, timestamp, evidence reference and review method", () => {
  const decisions = completeDecisions();
  decisions[0].reviewer = "";
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result(), decisions),
    /REVIEWER_REQUIRED/
  );
  const second = completeDecisions();
  second[0].reviewedAt = "yesterday";
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result(), second),
    /REVIEW_TIMESTAMP_INVALID/
  );
});

test("validates Mandarin syllable text, pinyin and lexical tone", () => {
  const decisions = completeDecisions();
  decisions[0].pinyin = "n!i";
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result(), decisions),
    /SYLLABLE_PINYIN_INVALID/
  );
  const invalidTone = completeDecisions();
  invalidTone[0].tone = 6;
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result(), invalidTone),
    /SYLLABLE_TONE_INVALID/
  );
});

test("rejects overlapping reviewed phoneme intervals", () => {
  const decisions = completeDecisions();
  decisions[1].startMs = 90;
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result(), decisions),
    /REVIEWED_PHONEME_OVERLAP_INVALID/
  );
});

test("rejects candidate results that are already approved or uploaded", () => {
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result([
      segment("n", 3, 0, 100, { approved: true })
    ]), [decision(0, { symbol: "n", syllableId: "s1", text: "你", pinyin: "ni", tone: 3 })]),
    /CANDIDATE_SEGMENT_NOT_REVIEW_ONLY/
  );
  assert.throws(
    () => buildDH68HumanReviewedTimeline(result([], { uploaded: true }), []),
    /DH67_RESULT_NOT_CANDIDATE_ONLY/
  );
});

test("does not mutate the source candidate result or decision objects", () => {
  const input = result();
  const decisions = completeDecisions();
  const before = JSON.stringify({ input, decisions });
  buildDH68HumanReviewedTimeline(input, decisions);
  assert.equal(JSON.stringify({ input, decisions }), before);
});
