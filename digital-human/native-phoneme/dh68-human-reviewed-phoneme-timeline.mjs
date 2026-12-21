/**
 * DH-68 — Human-reviewed export of DH-67 phone candidates.
 *
 * Converts explicit human decisions into the phoneme timeline shape consumed
 * by digital-human/phoneme-viseme.mjs. It never approves model output by itself.
 */
const SHA256 = /^[a-f0-9]{64}$/i;
const PINYIN = /^[a-zvê]+$/iu;
const REVIEW_METHODS = new Set(["listen", "waveform", "spectrogram", "manual", "listen_waveform"]);
const RIGHTS_TYPES = new Set(["original_recording", "explicit_consent", "public_domain", "licensed"]);
const finite = Number.isFinite;

function fail(code, Type = TypeError) {
  const error = new Type(code);
  error.code = code;
  throw error;
}
function nonEmpty(value, maxLength, code) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) fail(code);
  return value.trim();
}
function validateRights(rights) {
  if (!rights || typeof rights !== "object" || Array.isArray(rights) ||
      !RIGHTS_TYPES.has(rights.sourceType) ||
      typeof rights.evidenceRef !== "string" || !rights.evidenceRef.trim() ||
      rights.rightsConfirmed !== true || rights.consentConfirmed !== true ||
      typeof rights.usageScope !== "string" ||
      !/(^|[^a-z])(inference|evaluation)([^a-z]|$)/i.test(rights.usageScope)) {
    fail("DH68_AUDIO_RIGHTS_AND_CONSENT_REQUIRED");
  }
  return {
    sourceType: rights.sourceType,
    evidenceRef: rights.evidenceRef.trim(),
    usageScope: rights.usageScope.trim(),
    rightsConfirmed: true,
    consentConfirmed: true
  };
}
function validateCandidateResult(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      input.schema !== "aivault.dh67.long-audio-candidate-inference.v1") {
    fail("DH68_DH67_CANDIDATE_RESULT_REQUIRED");
  }
  if (typeof input.sourceAudioSha256 !== "string" || !SHA256.test(input.sourceAudioSha256)) {
    fail("DH68_SOURCE_AUDIO_SHA256_INVALID");
  }
  if (!finite(input.durationMs) || input.durationMs <= 0 || input.durationMs > 600_000) {
    fail("DH68_DURATION_INVALID", RangeError);
  }
  if (input.approvalStatus !== "CANDIDATE_ONLY" || input.humanReviewRequired !== true ||
      input.automaticAlignment !== false || input.transcriptGenerated !== false ||
      input.uploaded !== false || input.persisted !== false) {
    fail("DH68_DH67_RESULT_NOT_CANDIDATE_ONLY");
  }
  const rightsEvidence = validateRights(input.rightsEvidence);
  const segments = input.merged?.segments;
  if (!Array.isArray(segments) || segments.length > 20_000) fail("DH68_CANDIDATE_SEGMENTS_INVALID");
  const normalized = segments.map((segment, index) => {
    if (!segment || typeof segment !== "object" ||
        segment.status !== "candidate" || segment.reviewRequired !== true ||
        segment.approved === true) {
      fail("DH68_CANDIDATE_SEGMENT_NOT_REVIEW_ONLY:" + index);
    }
    if (segment.candidatePhone !== null &&
        (typeof segment.candidatePhone !== "string" || !segment.candidatePhone.trim() ||
         /\s/u.test(segment.candidatePhone) || segment.candidatePhone.length > 64)) {
      fail("DH68_CANDIDATE_PHONE_INVALID:" + index);
    }
    if (segment.candidateTone != null &&
        (!Number.isInteger(segment.candidateTone) || segment.candidateTone < 1 || segment.candidateTone > 5)) {
      fail("DH68_CANDIDATE_TONE_INVALID:" + index);
    }
    if (!finite(segment.startMs) || !finite(segment.endMs) ||
        segment.startMs < 0 || segment.endMs <= segment.startMs ||
        segment.endMs > input.durationMs) {
      fail("DH68_CANDIDATE_INTERVAL_INVALID:" + index);
    }
    if (segment.meanConfidence != null &&
        (!finite(segment.meanConfidence) || segment.meanConfidence < 0 || segment.meanConfidence > 1)) {
      fail("DH68_CANDIDATE_CONFIDENCE_INVALID:" + index);
    }
    return {
      candidateIndex: index,
      startMs: segment.startMs,
      endMs: segment.endMs,
      candidatePhone: segment.candidatePhone,
      candidateTone: segment.candidateTone ?? null,
      meanConfidence: segment.meanConfidence ?? null,
      minConfidence: segment.minConfidence ?? null,
      reviewState: String(segment.reviewState ?? "requires_review"),
      chunkIndices: Array.isArray(segment.chunkIndices) ? [...segment.chunkIndices] : []
    };
  });
  return {
    sourceAudioSha256: input.sourceAudioSha256.toLowerCase(),
    durationMs: input.durationMs,
    rightsEvidence,
    segments: normalized,
    modelVersion: input.modelVersion ?? null,
    modelWeightsSource: input.modelWeightsSource ?? null,
    trainedWeightsVerified: input.trainedWeightsVerified === true,
    sampleRateCompatibility: input.sampleRateCompatibility ?? "NOT_VERIFIED",
    modelAccuracy: input.modelAccuracy ?? "NOT_VERIFIED"
  };
}
function validateDecision(decision, candidate, sourceAudioSha256) {
  if (!decision || typeof decision !== "object" || Array.isArray(decision)) {
    fail("DH68_REVIEW_DECISION_REQUIRED:" + candidate.candidateIndex);
  }
  if (decision.candidateIndex !== candidate.candidateIndex) {
    fail("DH68_CANDIDATE_INDEX_MISMATCH:" + candidate.candidateIndex);
  }
  if (!["approve", "reject", "needs_review"].includes(decision.decision)) {
    fail("DH68_REVIEW_DECISION_INVALID:" + candidate.candidateIndex);
  }
  if (typeof decision.sourceAudioSha256 !== "string" ||
      decision.sourceAudioSha256.toLowerCase() !== sourceAudioSha256) {
    fail("DH68_REVIEW_SOURCE_HASH_MISMATCH:" + candidate.candidateIndex);
  }
  const reviewer = nonEmpty(decision.reviewer, 128, "DH68_REVIEWER_REQUIRED");
  const evidenceRef = nonEmpty(decision.evidenceRef, 1024, "DH68_REVIEW_EVIDENCE_REQUIRED");
  const reviewedAt = nonEmpty(decision.reviewedAt, 64, "DH68_REVIEW_TIMESTAMP_REQUIRED");
  const reviewedTime = Date.parse(reviewedAt);
  if (!finite(reviewedTime) || !/^\d{4}-\d{2}-\d{2}T/.test(reviewedAt)) {
    fail("DH68_REVIEW_TIMESTAMP_INVALID");
  }
  if (!REVIEW_METHODS.has(decision.reviewMethod)) fail("DH68_REVIEW_METHOD_INVALID");
  const reason = decision.reason == null ? null : nonEmpty(decision.reason, 1024, "DH68_REVIEW_REASON_INVALID");
  if (decision.decision !== "approve" && !reason) fail("DH68_REVIEW_REASON_REQUIRED");
  return { reviewer, evidenceRef, reviewedAt, reviewMethod: decision.reviewMethod, reason };
}
function validateApprovedDecision(decision, candidate, durationMs) {
  const symbol = nonEmpty(decision.symbol ?? candidate.candidatePhone, 64, "DH68_APPROVED_PHONE_SYMBOL_REQUIRED");
  if (/\s/u.test(symbol)) fail("DH68_APPROVED_PHONE_SYMBOL_INVALID");
  const syllableId = nonEmpty(decision.syllableId, 128, "DH68_SYLLABLE_ID_REQUIRED");
  const text = nonEmpty(decision.text, 16, "DH68_SYLLABLE_TEXT_REQUIRED");
  if (Array.from(text).length !== 1 || /\s/u.test(text)) fail("DH68_ONE_GRAPHEME_REQUIRED");
  const pinyin = nonEmpty(decision.pinyin, 32, "DH68_SYLLABLE_PINYIN_REQUIRED");
  if (!PINYIN.test(pinyin)) fail("DH68_SYLLABLE_PINYIN_INVALID");
  const tone = decision.tone ?? candidate.candidateTone;
  if (!Number.isInteger(tone) || tone < 1 || tone > 5) fail("DH68_SYLLABLE_TONE_INVALID");
  const startMs = decision.startMs ?? candidate.startMs;
  const endMs = decision.endMs ?? candidate.endMs;
  if (!finite(startMs) || !finite(endMs) || startMs < 0 || endMs <= startMs || endMs > durationMs) {
    fail("DH68_REVIEWED_INTERVAL_INVALID");
  }
  return { symbol, syllableId, text, pinyin, tone, startMs, endMs };
}
function buildSyllables(approved) {
  const groups = new Map();
  for (const phone of approved) {
    const existing = groups.get(phone.syllableId);
    if (!existing) {
      groups.set(phone.syllableId, {
        id: phone.syllableId,
        text: phone.text,
        pinyin: phone.pinyin,
        tone: phone.tone,
        startMs: phone.startMs,
        endMs: phone.endMs,
        phones: [phone]
      });
      continue;
    }
    if (existing.text !== phone.text || existing.pinyin !== phone.pinyin || existing.tone !== phone.tone) {
      fail("DH68_SYLLABLE_METADATA_MISMATCH:" + phone.syllableId);
    }
    existing.startMs = Math.min(existing.startMs, phone.startMs);
    existing.endMs = Math.max(existing.endMs, phone.endMs);
    existing.phones.push(phone);
  }
  const syllables = [...groups.values()].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  let previousSyllableEnd = -Infinity;
  for (const syllable of syllables) {
    syllable.phones.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    let previousPhoneEnd = -Infinity;
    for (const phone of syllable.phones) {
      if (phone.startMs < previousPhoneEnd) fail("DH68_PHONE_OVERLAP_OR_ORDER_INVALID:" + syllable.id);
      previousPhoneEnd = phone.endMs;
    }
    if (syllable.startMs < previousSyllableEnd) fail("DH68_SYLLABLE_OVERLAP_INVALID:" + syllable.id);
    previousSyllableEnd = syllable.endMs;
  }
  return syllables;
}

/**
 * candidateResult is the DH-67 result. decisions must contain one explicit
 * human decision for every candidate segment, keyed by candidateIndex.
 *
 * An exportable phonemeTimeline is returned only when no segment remains
 * needs_review. Rejected segments are retained in the decision ledger.
 */
export function buildDH68HumanReviewedTimeline(candidateResult, decisions) {
  const source = validateCandidateResult(candidateResult);
  if (!Array.isArray(decisions) || decisions.length !== source.segments.length) {
    fail("DH68_ONE_DECISION_PER_CANDIDATE_REQUIRED");
  }
  const decisionByIndex = new Map();
  for (const decision of decisions) {
    if (!decision || !Number.isInteger(decision.candidateIndex) ||
        decisionByIndex.has(decision.candidateIndex)) {
      fail("DH68_DUPLICATE_OR_INVALID_CANDIDATE_INDEX");
    }
    decisionByIndex.set(decision.candidateIndex, decision);
  }
  const approved = [];
  const rejected = [];
  const needsReview = [];
  const decisionLedger = [];
  for (const candidate of source.segments) {
    const rawDecision = decisionByIndex.get(candidate.candidateIndex);
    if (!rawDecision) fail("DH68_MISSING_CANDIDATE_DECISION:" + candidate.candidateIndex);
    const audit = validateDecision(rawDecision, candidate, source.sourceAudioSha256);
    if (rawDecision.decision === "approve") {
      const reviewed = validateApprovedDecision(rawDecision, candidate, source.durationMs);
      const phone = {
        symbol: reviewed.symbol,
        startMs: reviewed.startMs,
        endMs: reviewed.endMs,
        confidence: candidate.meanConfidence,
        syllableId: reviewed.syllableId,
        text: reviewed.text,
        pinyin: reviewed.pinyin,
        tone: reviewed.tone,
        candidateIndex: candidate.candidateIndex,
        reviewer: audit.reviewer,
        reviewedAt: audit.reviewedAt,
        evidenceRef: audit.evidenceRef,
        reviewMethod: audit.reviewMethod,
        candidatePhone: candidate.candidatePhone,
        candidateTone: candidate.candidateTone,
        reviewState: candidate.reviewState,
        chunkIndices: [...candidate.chunkIndices]
      };
      approved.push(phone);
      decisionLedger.push({
        candidateIndex: candidate.candidateIndex,
        decision: "approve",
        candidate: {
          startMs: candidate.startMs,
          endMs: candidate.endMs,
          candidatePhone: candidate.candidatePhone,
          candidateTone: candidate.candidateTone,
          meanConfidence: candidate.meanConfidence,
          reviewState: candidate.reviewState,
          chunkIndices: [...candidate.chunkIndices]
        },
        approved: {
          symbol: reviewed.symbol,
          startMs: reviewed.startMs,
          endMs: reviewed.endMs,
          syllableId: reviewed.syllableId,
          text: reviewed.text,
          pinyin: reviewed.pinyin,
          tone: reviewed.tone
        },
        ...audit
      });
    } else if (rawDecision.decision === "reject") {
      rejected.push({
        candidateIndex: candidate.candidateIndex,
        startMs: candidate.startMs,
        endMs: candidate.endMs,
        candidatePhone: candidate.candidatePhone,
        candidateTone: candidate.candidateTone,
        reviewState: candidate.reviewState,
        meanConfidence: candidate.meanConfidence,
        chunkIndices: [...candidate.chunkIndices],
        reason: audit.reason
      });
      decisionLedger.push({
        candidateIndex: candidate.candidateIndex,
        decision: "reject",
        candidate: {
          startMs: candidate.startMs, endMs: candidate.endMs,
          candidatePhone: candidate.candidatePhone, candidateTone: candidate.candidateTone,
          meanConfidence: candidate.meanConfidence, reviewState: candidate.reviewState,
          chunkIndices: [...candidate.chunkIndices]
        },
        ...audit
      });
    } else {
      needsReview.push({
        candidateIndex: candidate.candidateIndex,
        startMs: candidate.startMs,
        endMs: candidate.endMs,
        candidatePhone: candidate.candidatePhone,
        candidateTone: candidate.candidateTone,
        reviewState: candidate.reviewState,
        meanConfidence: candidate.meanConfidence,
        chunkIndices: [...candidate.chunkIndices],
        reason: audit.reason
      });
      decisionLedger.push({
        candidateIndex: candidate.candidateIndex,
        decision: "needs_review",
        candidate: {
          startMs: candidate.startMs, endMs: candidate.endMs,
          candidatePhone: candidate.candidatePhone, candidateTone: candidate.candidateTone,
          meanConfidence: candidate.meanConfidence, reviewState: candidate.reviewState,
          chunkIndices: [...candidate.chunkIndices]
        },
        ...audit
      });
    }
  }
  approved.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  for (let i = 1; i < approved.length; i++) {
    if (approved[i].startMs < approved[i - 1].endMs) fail("DH68_REVIEWED_PHONEME_OVERLAP_INVALID");
  }
  const syllables = buildSyllables(approved);
  const canExportTimeline = needsReview.length === 0;
  const phonemes = canExportTimeline ? approved.map(phone => ({
    symbol: phone.symbol,
    start: phone.startMs / 1000,
    end: phone.endMs / 1000,
    confidence: phone.confidence,
    syllableId: phone.syllableId,
    text: phone.text,
    pinyin: phone.pinyin,
    tone: phone.tone
  })) : null;
  const phonemeTimeline = canExportTimeline ? {
    durationSeconds: source.durationMs / 1000,
    sourceAudioSha256: source.sourceAudioSha256,
    phonemes
  } : null;
  const alignmentStatus = needsReview.length > 0
    ? "draft_needs_review"
    : rejected.length > 0 ? "human_reviewed_partial" : "human_reviewed_complete";
  return Object.freeze({
    schema: "aivault.dh68.human-reviewed-phoneme-timeline.v1",
    sourceAudioSha256: source.sourceAudioSha256,
    durationMs: source.durationMs,
    durationSeconds: source.durationMs / 1000,
    syllables: syllables.map(syllable => ({
      id: syllable.id,
      text: syllable.text,
      pinyin: syllable.pinyin,
      tone: syllable.tone,
      startMs: syllable.startMs,
      endMs: syllable.endMs,
      reviewed: true,
      phones: syllable.phones.map(phone => ({
        symbol: phone.symbol,
        startMs: phone.startMs,
        endMs: phone.endMs,
        confidence: phone.confidence
      }))
    })),
    phonemeTimeline,
    alignmentStatus,
    exportable: canExportTimeline,
    humanReviewed: true,
    automaticAlignment: false,
    automaticApproval: false,
    upstreamModelInference: true,
    thisStageModelInference: false,
    rightsEvidence: source.rightsEvidence,
    decisionLedger,
    rejectedCandidates: rejected,
    needsReviewCandidates: needsReview,
    summary: {
      candidateCount: source.segments.length,
      approvedPhoneCount: approved.length,
      rejectedCount: rejected.length,
      needsReviewCount: needsReview.length,
      syllableCount: syllables.length,
      exportable: canExportTimeline
    },
    modelProvenance: {
      modelVersion: source.modelVersion,
      modelWeightsSource: source.modelWeightsSource,
      trainedWeightsVerified: source.trainedWeightsVerified,
      sampleRateCompatibility: source.sampleRateCompatibility,
      modelAccuracy: source.modelAccuracy
    },
    uploaded: false,
    persisted: false,
    warnings: [
      "DH-68 exports only explicit human-approved phoneme decisions; it never auto-approves DH-67 candidates.",
      "The phonemeTimeline uses a DH-20-style target shape (durationSeconds/sourceAudioSha256/phonemes[{symbol,start,end}]); no DH-20 runtime file is present on main, so direct runtime compatibility is NOT VERIFIED and requires a tested adapter.",
      "A draft_needs_review result has phonemeTimeline=null and cannot be used for downstream viseme generation.",
      "A human-reviewed partial timeline omits explicitly rejected candidates; inspect rejectedCandidates before playback.",
      "Rights and evidence references are declarations/record references, not independent legal verification.",
      "DH-67 model accuracy and sample-rate compatibility remain NOT VERIFIED; reviewed timing does not prove model recognition quality."
    ]
  });
}
