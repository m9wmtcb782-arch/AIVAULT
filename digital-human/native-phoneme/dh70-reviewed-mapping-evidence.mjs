/**
 * DH-70 — Human review gate for Mandarin phone-to-Dark-Star viseme profiles.
 *
 * Converts explicit reviewer decisions into DH-56 mapping evidence. It never
 * approves candidates automatically and never fabricates corpus evidence.
 */
import {
  compileDH56MandarinVisemeMap,
  validateDH56MandarinVisemeMap
} from "./dh56-mandarin-darkstar-profile-map.mjs";
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const SHA1 = /^[a-f0-9]{40}$/i;
const REVIEW_METHODS = new Set(["human_audio_video_review", "human_frame_annotation"]);
const RIGHTS_SCOPES = new Set([
  "digital-human-viseme-calibration",
  "digital-human-lip-sync-calibration"
]);
const DECISIONS = new Set(["approve", "reject", "needs_review"]);
const finite = Number.isFinite;

function fail(code, Type = TypeError) {
  const error = new Type(code);
  error.code = code;
  throw error;
}
function nonEmpty(value, code, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) fail(code);
  return value.trim();
}
function normalizePhone(value) {
  return String(value ?? "").normalize("NFC").trim().toLowerCase();
}
function validReviewTimestamp(value) {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value) &&
    finite(Date.parse(value));
}
function validateBase(mappingSet, bindingManifest) {
  if (!mappingSet || typeof mappingSet !== "object" || Array.isArray(mappingSet) ||
      mappingSet.schemaVersion !== "1.0.0" ||
      typeof mappingSet.mappingSetId !== "string" || !mappingSet.mappingSetId.trim() ||
      !Array.isArray(mappingSet.entries)) {
    fail("DH70_MAPPING_SET_INVALID");
  }
  if (!SHA1.test(mappingSet.assetGitBlobSha1 ?? "") ||
      !bindingManifest || !Array.isArray(bindingManifest.bindings) ||
      !SHA1.test(bindingManifest.assetGitBlobSha1 ?? "") ||
      mappingSet.assetGitBlobSha1.toLowerCase() !== bindingManifest.assetGitBlobSha1.toLowerCase()) {
    fail("DH70_ASSET_FINGERPRINT_MISMATCH");
  }
  const seen = new Set();
  for (const entry of mappingSet.entries) {
    const phone = normalizePhone(entry?.phone);
    if (!phone || seen.has(phone)) fail("DH70_MAPPING_PHONE_INVALID_OR_DUPLICATE");
    seen.add(phone);
    if (entry.status !== "candidate" || entry.sourceType !== "linguistic_hypothesis") {
      fail("DH70_REVIEW_TARGET_MUST_BE_UNREVIEWED_CANDIDATE_" + phone);
    }
  }
}
function validateDecisionEnvelope(decision, mappingSet, seen) {
  if (!decision || typeof decision !== "object" || Array.isArray(decision)) {
    fail("DH70_DECISION_OBJECT_REQUIRED");
  }
  const phone = normalizePhone(decision.phone);
  if (!phone || seen.has(phone)) fail("DH70_DUPLICATE_OR_INVALID_REVIEW_PHONE");
  seen.add(phone);
  if (decision.mappingSetId !== mappingSet.mappingSetId ||
      typeof decision.assetGitBlobSha1 !== "string" ||
      decision.assetGitBlobSha1.toLowerCase() !== mappingSet.assetGitBlobSha1.toLowerCase()) {
    fail("DH70_REVIEW_DECISION_MAPPING_BINDING_MISMATCH_" + phone);
  }
  if (!DECISIONS.has(decision.decision)) fail("DH70_REVIEW_DECISION_INVALID_" + phone);
  const reviewerId = nonEmpty(decision.reviewerId, "DH70_REVIEWER_REQUIRED_" + phone, 128);
  if (!validReviewTimestamp(decision.reviewedAt)) fail("DH70_REVIEW_TIMESTAMP_INVALID_" + phone);
  if (!REVIEW_METHODS.has(decision.reviewMethod)) fail("DH70_REVIEW_METHOD_INVALID_" + phone);
  const rationale = nonEmpty(decision.rationale, "DH70_REVIEW_RATIONALE_REQUIRED_" + phone, 2_000);
  return { phone, reviewerId, reviewedAt: decision.reviewedAt, reviewMethod: decision.reviewMethod, rationale };
}
function approvedEvidence(decision, meta, mappingSet, corpusManifest) {
  if (!corpusManifest || !Array.isArray(corpusManifest.samples)) {
    fail("DH70_APPROVED_CORPUS_REQUIRED_" + meta.phone);
  }
  const validation = validateCorpusManifest(corpusManifest);
  if (!validation.ok) fail("DH70_CORPUS_MANIFEST_INVALID_" + meta.phone);
  const sampleId = nonEmpty(decision.evidenceSampleId, "DH70_EVIDENCE_SAMPLE_REQUIRED_" + meta.phone, 128);
  const sample = corpusManifest.samples.find(item => item.sampleId === sampleId);
  if (!sample) fail("DH70_CORPUS_SAMPLE_NOT_FOUND_" + meta.phone);
  if (!SHA256.test(decision.evidenceAudioSha256 ?? "") ||
      decision.evidenceAudioSha256.toLowerCase() !== sample.audio.sha256.toLowerCase()) {
    fail("DH70_EVIDENCE_AUDIO_HASH_MISMATCH_" + meta.phone);
  }
  if (!SHA256.test(decision.videoEvidenceSha256 ?? "") ||
      !finite(decision.videoDurationMs) || decision.videoDurationMs <= 0 ||
      !Array.isArray(decision.evidenceFramesMs) ||
      decision.evidenceFramesMs.length < 1 || decision.evidenceFramesMs.length > 24) {
    fail("DH70_VIDEO_EVIDENCE_REQUIRED_" + meta.phone);
  }
  let previousFrame = -1;
  for (const frameMs of decision.evidenceFramesMs) {
    if (!finite(frameMs) || frameMs < 0 || frameMs >= decision.videoDurationMs ||
        frameMs <= previousFrame) {
      fail("DH70_VIDEO_EVIDENCE_FRAME_INVALID_" + meta.phone, RangeError);
    }
    previousFrame = frameMs;
  }
  if (sample.annotation.status !== "approved" ||
      sample.annotation.provenance.reviewerId !== meta.reviewerId ||
      sample.annotation.provenance.reviewedOn !== meta.reviewedAt.slice(0, 10)) {
    fail("DH70_CORPUS_REVIEW_PROVENANCE_MISMATCH_" + meta.phone);
  }
  if (sample.recording.language !== mappingSet.language ||
      !["singing", "mixed"].includes(sample.recording.mode)) {
    fail("DH70_CORPUS_LANGUAGE_OR_SINGING_MODE_MISMATCH_" + meta.phone);
  }
  const scopes = sample.rights.usageScope.split(/[\s,;]+/).filter(Boolean);
  if (!scopes.some(scope => RIGHTS_SCOPES.has(scope))) {
    fail("DH70_CORPUS_USAGE_SCOPE_MISMATCH_" + meta.phone);
  }
  if (sample.rights.consentConfirmed !== true ||
      decision.rightsConfirmed !== true || decision.consentConfirmed !== true) {
    fail("DH70_RIGHTS_AND_CONSENT_CONFIRMATION_REQUIRED_" + meta.phone);
  }
  if (!sample.annotation.units.some(unit => normalizePhone(unit.phone) === meta.phone)) {
    fail("DH70_PHONE_NOT_PRESENT_IN_APPROVED_CORPUS_SAMPLE_" + meta.phone);
  }
  return {
    evidenceRef: sample.sampleId,
    evidenceAudioSha256: sample.audio.sha256.toLowerCase(),
    videoEvidenceSha256: decision.videoEvidenceSha256.toLowerCase(),
    videoDurationMs: decision.videoDurationMs,
    evidenceFramesMs: [...decision.evidenceFramesMs],
    evidenceSourceType: sample.rights.basis
  };
}

/**
 * Apply a subset of explicit reviewer decisions to an untouched DH-56 candidate map.
 * Undecided entries remain candidates. "needs_review" remains a non-production
 * candidate; only "approve" can create a DH-56 approved entry.
 */
export function buildDH70ReviewedMappingSet({
  mappingSet,
  bindingManifest,
  corpusManifest = null,
  decisions = []
} = {}) {
  validateBase(mappingSet, bindingManifest);
  if (!Array.isArray(decisions)) fail("DH70_DECISIONS_ARRAY_REQUIRED");
  const entryByPhone = new Map(mappingSet.entries.map(entry => [normalizePhone(entry.phone), entry]));
  const seen = new Set();
  const normalizedDecisions = new Map();

  for (const decision of decisions) {
    const meta = validateDecisionEnvelope(decision, mappingSet, seen);
    if (!entryByPhone.has(meta.phone)) fail("DH70_REVIEW_PHONE_NOT_IN_MAPPING_SET_" + meta.phone);
    if (decision.decision === "reject") {
      meta.rejectionReason = nonEmpty(decision.rejectionReason ?? meta.rationale,
        "DH70_REJECTION_REASON_REQUIRED_" + meta.phone, 2_000);
    }
    if (decision.decision === "needs_review") {
      meta.reviewReason = nonEmpty(decision.reviewReason ?? meta.rationale,
        "DH70_NEEDS_REVIEW_REASON_REQUIRED_" + meta.phone, 2_000);
    }
    if (decision.decision === "approve") {
      const evidence = approvedEvidence(decision, meta, mappingSet, corpusManifest);
      meta.evidence = evidence;
      meta.rightsConfirmed = true;
      meta.consentConfirmed = true;
    }
    normalizedDecisions.set(meta.phone, { ...meta, decision: decision.decision });
  }

  const outputMappingSet = {
    ...mappingSet,
    entries: mappingSet.entries.map(source => {
      const phone = normalizePhone(source.phone);
      const decision = normalizedDecisions.get(phone);
      if (!decision) return { ...source, reviewStatus: "pending" };
      if (decision.decision === "approve") {
        return {
          ...source,
          status: "approved",
          sourceType: decision.evidence.evidenceSourceType,
          reviewedBy: decision.reviewerId,
          reviewedAt: decision.reviewedAt,
          evidenceRef: decision.evidence.evidenceRef,
          evidenceAudioSha256: decision.evidence.evidenceAudioSha256,
          videoEvidenceSha256: decision.evidence.videoEvidenceSha256,
          videoDurationMs: decision.evidence.videoDurationMs,
          evidenceFramesMs: [...decision.evidence.evidenceFramesMs],
          evidenceSourceType: decision.evidence.evidenceSourceType,
          reviewMethod: decision.reviewMethod,
          rightsConfirmed: true,
          consentConfirmed: true,
          reviewRationale: decision.rationale,
          reviewStatus: "approved"
        };
      }
      if (decision.decision === "reject") {
        return {
          ...source,
          status: "rejected",
          rejectionReason: decision.rejectionReason,
          reviewedBy: decision.reviewerId,
          reviewedAt: decision.reviewedAt,
          reviewMethod: decision.reviewMethod,
          reviewRationale: decision.rationale,
          reviewStatus: "rejected"
        };
      }
      return {
        ...source,
        reviewStatus: "needs_review",
        reviewedBy: decision.reviewerId,
        reviewedAt: decision.reviewedAt,
        reviewMethod: decision.reviewMethod,
        reviewRationale: decision.reviewReason
      };
    })
  };

  const validation = validateDH56MandarinVisemeMap(
    outputMappingSet,
    bindingManifest,
    corpusManifest
  );
  const compiled = compileDH56MandarinVisemeMap(
    outputMappingSet,
    bindingManifest,
    { includeCandidates: false, corpusManifest }
  );
  const statusCounts = outputMappingSet.entries.reduce((counts, entry) => {
    counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    if (entry.reviewStatus === "needs_review") counts.needs_review++;
    if (entry.reviewStatus === "pending") counts.pending++;
    return counts;
  }, { approved: 0, candidate: 0, rejected: 0, needs_review: 0, pending: 0 });
  outputMappingSet.mappingStatus = statusCounts.approved > 0
    ? statusCounts.candidate === 0 && statusCounts.rejected === 0
      ? "HUMAN_REVIEWED_ALL_ENTRIES_APPROVED"
      : "PARTIALLY_HUMAN_REVIEWED"
    : statusCounts.rejected > 0 || statusCounts.needs_review > 0
      ? "REVIEWED_NO_APPROVED_MAPPINGS"
      : "CANDIDATE_NOT_APPROVED";

  const decisionLedger = outputMappingSet.entries.map(entry => {
    const phone = normalizePhone(entry.phone);
    const decision = normalizedDecisions.get(phone);
    return {
      phone,
      viseme: entry.viseme,
      decision: decision?.decision ?? "pending",
      reviewerId: decision?.reviewerId ?? null,
      reviewedAt: decision?.reviewedAt ?? null,
      reviewMethod: decision?.reviewMethod ?? null,
      rationale: decision?.rationale ?? null,
      evidenceRef: decision?.evidence?.evidenceRef ?? null,
      evidenceAudioSha256: decision?.evidence?.evidenceAudioSha256 ?? null,
      videoEvidenceSha256: decision?.evidence?.videoEvidenceSha256 ?? null,
      evidenceFramesMs: decision?.evidence?.evidenceFramesMs ?? []
    };
  });

  return {
    schema: "aivault.dh70.reviewed-mandarin-viseme-mapping.v1",
    mappingSet: outputMappingSet,
    decisionLedger,
    validation,
    coverage: {
      approvedPhones: Object.keys(compiled.visemeMap),
      unmappedPhones: compiled.unmappedPhones,
      approvedProfileCount: compiled.summary.emittedProfileCount,
      mappingCoverageComplete: compiled.summary.unmappedPhoneCount === 0 &&
        statusCounts.candidate === 0 && statusCounts.rejected === 0 &&
        statusCounts.needs_review === 0 && statusCounts.pending === 0
    },
    summary: {
      totalPhones: outputMappingSet.entries.length,
      approvedCount: statusCounts.approved,
      candidateCount: statusCounts.candidate,
      rejectedCount: statusCounts.rejected,
      needsReviewCount: statusCounts.needs_review,
      pendingCount: statusCounts.pending,
      emittedPhoneCount: compiled.summary.emittedPhoneCount,
      unmappedPhoneCount: compiled.summary.unmappedPhoneCount,
      productionEligibleForFullInventory: compiled.summary.unmappedPhoneCount === 0 &&
        statusCounts.candidate === 0 && statusCounts.rejected === 0 &&
        statusCounts.needs_review === 0 && statusCounts.pending === 0
    },
    automaticApproval: false,
    candidatePromotion: false,
    uploaded: false,
    persisted: false
  };
}
