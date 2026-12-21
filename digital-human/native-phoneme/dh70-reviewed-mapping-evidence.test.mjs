import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildDH70ReviewedMappingSet } from "./dh70-reviewed-mapping-evidence.mjs";

const [mappingSet, bindingManifest] = await Promise.all([
  readFile(new URL("./dh56-mandarin-darkstar-candidate-map.json", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("./dh57-dark-star-channel-bindings.json", import.meta.url), "utf8").then(JSON.parse)
]);
const AUDIO_HASH = "a".repeat(64);
const REVIEWED_AT = "2026-12-20T10:30:00.000Z";

function corpusSample(overrides = {}) {
  return {
    schemaVersion: "1.0.0",
    sampleId: "sample-b-001",
    audio: {
      sha256: AUDIO_HASH,
      durationMs: 1_000,
      sampleRateHz: 16_000,
      channels: 1,
      container: "wav"
    },
    rights: {
      basis: "original_recording",
      evidenceRef: "rights-record-001",
      usageScope: "digital-human-viseme-calibration",
      consentConfirmed: true
    },
    recording: {
      language: "cmn-Hant-TW",
      speakerId: "spk-001",
      mode: "singing",
      recordedOn: "2026-12-20"
    },
    transcript: { text: "爸爸" },
    annotation: {
      status: "approved",
      units: [{
        startMs: 0,
        endMs: 200,
        text: "爸",
        phone: "b",
        tone: 4,
        confidence: 0.95
      }],
      provenance: {
        annotatorId: "annotator-001",
        annotatedOn: "2026-12-20",
        reviewerId: "reviewer-001",
        reviewedOn: "2026-12-20"
      }
    },
    ...overrides
  };
}
function approveDecision(overrides = {}) {
  return {
    mappingSetId: mappingSet.mappingSetId,
    assetGitBlobSha1: mappingSet.assetGitBlobSha1,
    phone: "b",
    decision: "approve",
    reviewerId: "reviewer-001",
    reviewedAt: REVIEWED_AT,
    reviewMethod: "human_audio_video_review",
    rationale: "已逐段聆聽並核對嘴部影格。",
    evidenceSampleId: "sample-b-001",
    evidenceAudioSha256: AUDIO_HASH,
    videoEvidenceSha256: "c".repeat(64),
    videoDurationMs: 1_200,
    evidenceFramesMs: [120, 240, 360],
    rightsConfirmed: true,
    consentConfirmed: true,
    ...overrides
  };
}
function run(decisions, corpus = { schemaVersion: "1.0.0", samples: [corpusSample()] }) {
  return buildDH70ReviewedMappingSet({ mappingSet, bindingManifest, corpusManifest: corpus, decisions });
}

test("approves only an explicit reviewer decision backed by the exact approved DH39 singing sample", () => {
  const output = run([approveDecision()]);
  const entry = output.mappingSet.entries.find(item => item.phone === "b");
  assert.equal(entry.status, "approved");
  assert.equal(entry.sourceType, "original_recording");
  assert.equal(entry.evidenceRef, "sample-b-001");
  assert.equal(entry.evidenceAudioSha256, AUDIO_HASH);
  assert.equal(entry.reviewedBy, "reviewer-001");
  assert.equal(output.summary.approvedCount, 1);
  assert.equal(output.summary.pendingCount, 65);
  assert.equal(output.summary.emittedPhoneCount, 1);
  assert.equal(output.summary.unmappedPhoneCount, 65);
  assert.equal(output.summary.productionEligibleForFullInventory, false);
  assert.equal(output.mappingSet.mappingStatus, "PARTIALLY_HUMAN_REVIEWED");
  assert.equal(output.automaticApproval, false);
  assert.equal(output.uploaded, false);
  assert.equal(output.persisted, false);
});

test("leaves undecided phones as candidates and never emits them to the production map", () => {
  const output = run([]);
  assert.equal(output.summary.approvedCount, 0);
  assert.equal(output.summary.candidateCount, 66);
  assert.equal(output.summary.pendingCount, 66);
  assert.equal(output.summary.emittedPhoneCount, 0);
  assert.equal(output.mappingSet.entries.every(entry => entry.status === "candidate"), true);
  assert.equal(output.mappingSet.mappingStatus, "CANDIDATE_NOT_APPROVED");
});

test("records an explicit rejection with a reason without emitting that phone", () => {
  const output = run([approveDecision({
    decision: "reject",
    rejectionReason: "此音素與目前 profile 的口型特徵不符。"
  })]);
  const entry = output.mappingSet.entries.find(item => item.phone === "b");
  assert.equal(entry.status, "rejected");
  assert.match(entry.rejectionReason, /不符/);
  assert.equal(output.summary.rejectedCount, 1);
  assert.equal(output.mappingSet.mappingStatus, "REVIEWED_NO_APPROVED_MAPPINGS");
  assert.equal(output.summary.emittedPhoneCount, 0);
});

test("keeps needs_review as a candidate and blocks it from production emission", () => {
  const output = run([approveDecision({
    decision: "needs_review",
    reviewReason: "需要更多歌唱樣本。"
  })]);
  const entry = output.mappingSet.entries.find(item => item.phone === "b");
  assert.equal(entry.status, "candidate");
  assert.equal(entry.reviewStatus, "needs_review");
  assert.equal(output.summary.needsReviewCount, 1);
  assert.equal(output.summary.emittedPhoneCount, 0);
});

test("rejects missing, unapproved or non-singing corpus evidence", () => {
  assert.throws(() => run([approveDecision()], null), /DH70_APPROVED_CORPUS_REQUIRED/);
  assert.throws(() => run([approveDecision()], {
    schemaVersion: "1.0.0",
    samples: [corpusSample({ annotation: { ...corpusSample().annotation, status: "needs_review" } })]
  }), /DH70_CORPUS_REVIEW_PROVENANCE_MISMATCH/);
  assert.throws(() => run([approveDecision()], {
    schemaVersion: "1.0.0",
    samples: [corpusSample({ recording: { ...corpusSample().recording, mode: "speech" } })]
  }), /DH70_CORPUS_LANGUAGE_OR_SINGING_MODE_MISMATCH/);
});

test("binds approved mapping evidence to the exact audio SHA-256", () => {
  assert.throws(
    () => run([approveDecision({ evidenceAudioSha256: "b".repeat(64) })]),
    /DH70_EVIDENCE_AUDIO_HASH_MISMATCH/
  );
});

test("requires the corpus annotation to contain the exact phone", () => {
  const sample = corpusSample();
  sample.annotation.units[0].phone = "p";
  assert.throws(
    () => run([approveDecision()], { schemaVersion: "1.0.0", samples: [sample] }),
    /DH70_PHONE_NOT_PRESENT_IN_APPROVED_CORPUS_SAMPLE/
  );
});

test("requires rights and consent and an approved calibration usage scope", () => {
  const noConsent = corpusSample();
  noConsent.rights.consentConfirmed = false;
  assert.throws(
    () => run([approveDecision()], { schemaVersion: "1.0.0", samples: [noConsent] }),
    /DH70_CORPUS_MANIFEST_INVALID/
  );
  const wrongScope = corpusSample();
  wrongScope.rights.usageScope = "evaluation-only";
  assert.throws(
    () => run([approveDecision()], { schemaVersion: "1.0.0", samples: [wrongScope] }),
    /DH70_CORPUS_USAGE_SCOPE_MISMATCH/
  );
  assert.throws(
    () => run([approveDecision({ rightsConfirmed: false })]),
    /DH70_RIGHTS_AND_CONSENT_CONFIRMATION_REQUIRED/
  );
});

test("requires video hash, duration and ordered frame evidence for every approved mapping", () => {
  assert.throws(
    () => run([approveDecision({ videoEvidenceSha256: "bad" })]),
    /DH70_VIDEO_EVIDENCE_REQUIRED/
  );
  assert.throws(
    () => run([approveDecision({ evidenceFramesMs: [] })]),
    /DH70_VIDEO_EVIDENCE_REQUIRED/
  );
  assert.throws(
    () => run([approveDecision({ evidenceFramesMs: [240, 120] })]),
    /DH70_VIDEO_EVIDENCE_FRAME_INVALID/
  );
  assert.throws(
    () => run([approveDecision({ evidenceFramesMs: [1_200] })]),
    /DH70_VIDEO_EVIDENCE_FRAME_INVALID/
  );
  const output = run([approveDecision()]);
  const entry = output.mappingSet.entries.find(item => item.phone === "b");
  assert.equal(entry.videoEvidenceSha256, "c".repeat(64));
  assert.deepEqual(entry.evidenceFramesMs, [120, 240, 360]);
  assert.deepEqual(output.decisionLedger[0].evidenceFramesMs, [120, 240, 360]);
});

test("requires reviewer and corpus approval provenance to match", () => {
  assert.throws(
    () => run([approveDecision({ reviewerId: "different-reviewer" })]),
    /DH70_CORPUS_REVIEW_PROVENANCE_MISMATCH/
  );
  assert.throws(
    () => run([approveDecision({ reviewedAt: "2026-12-21T10:30:00Z" })]),
    /DH70_CORPUS_REVIEW_PROVENANCE_MISMATCH/
  );
});

test("rejects duplicate, unknown and incorrectly asset-bound decisions", () => {
  assert.throws(
    () => run([approveDecision(), approveDecision()]),
    /DH70_DUPLICATE_OR_INVALID_REVIEW_PHONE/
  );
  assert.throws(
    () => run([approveDecision({ phone: "not-a-phone" })]),
    /DH70_REVIEW_PHONE_NOT_IN_MAPPING_SET/
  );
  assert.throws(
    () => run([approveDecision({ assetGitBlobSha1: "0".repeat(40) })]),
    /DH70_REVIEW_DECISION_MAPPING_BINDING_MISMATCH/
  );
});

test("requires explicit reasons for rejection and further review", () => {
  assert.throws(
    () => run([approveDecision({ decision: "reject", rejectionReason: "" })]),
    /DH70_REJECTION_REASON_REQUIRED/
  );
  assert.throws(
    () => run([approveDecision({ decision: "needs_review", reviewReason: "" })]),
    /DH70_NEEDS_REVIEW_REASON_REQUIRED/
  );
});

test("does not mutate source map, corpus manifest or decisions", () => {
  const sourceMap = structuredClone(mappingSet);
  const corpus = { schemaVersion: "1.0.0", samples: [corpusSample()] };
  const decisions = [approveDecision()];
  const before = JSON.stringify({ sourceMap, corpus, decisions });
  buildDH70ReviewedMappingSet({
    mappingSet: sourceMap,
    bindingManifest,
    corpusManifest: corpus,
    decisions
  });
  assert.equal(JSON.stringify({ sourceMap, corpus, decisions }), before);
});
