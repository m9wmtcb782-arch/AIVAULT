/**
 * DH-56 Mandarin phone -> Dark Star viseme profile registry.
 * Candidate rules are preview-only until a reviewer approves them against
 * a rights-cleared, consented and reviewed DH-39 singing/mixed corpus sample.
 */
import { INITIALS, FINALS } from "./dh37-native-phoneme-core.mjs";
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";

export const DH56_MANDARIN_MAP_SCHEMA = "aivault.dh56.mandarin-darkstar-map.v1";
const HASH64 = /^[a-f0-9]{64}$/i;
const HASH40 = /^[a-f0-9]{40}$/i;
const PHONE_INVENTORY = new Set([...INITIALS, ...FINALS, "sil", "sp", "pau"]);
const APPROVED_EVIDENCE_TYPES = new Set([
  "original_recording", "explicit_consent", "public_domain", "licensed"
]);
const REVIEW_METHODS = new Set(["human_audio_video_review", "human_frame_annotation"]);
const REQUIRED_USAGE_SCOPES = new Set([
  "digital-human-viseme-calibration", "digital-human-lip-sync-calibration"
]);

function fail(code, Type = TypeError) {
  throw new Type(code);
}

function normalizePhone(phone) {
  return String(phone ?? "").normalize("NFC").trim().toLowerCase();
}

function validateApprovedCorpusEvidence(entry, phone, mappingSet, corpusManifest) {
  if (!corpusManifest) fail("DH56_APPROVED_CORPUS_REQUIRED_" + phone);
  const corpusValidation = validateCorpusManifest(corpusManifest);
  if (!corpusValidation.ok) fail("DH56_CORPUS_MANIFEST_INVALID_" + phone);
  const sample = corpusManifest.samples.find(item => item.sampleId === entry.evidenceRef);
  if (!sample) fail("DH56_CORPUS_SAMPLE_NOT_FOUND_" + phone);
  if (sample.audio.sha256.toLowerCase() !== entry.evidenceAudioSha256.toLowerCase()) {
    fail("DH56_CORPUS_AUDIO_HASH_MISMATCH_" + phone);
  }
  if (sample.annotation.status !== "approved") fail("DH56_CORPUS_ANNOTATION_NOT_APPROVED_" + phone);
  if (sample.annotation.provenance.reviewerId !== entry.reviewedBy ||
      sample.annotation.provenance.reviewedOn !== entry.reviewedAt.slice(0, 10)) {
    fail("DH56_CORPUS_REVIEW_PROVENANCE_MISMATCH_" + phone);
  }
  if (sample.recording.language !== mappingSet.language ||
      !["singing", "mixed"].includes(sample.recording.mode)) {
    fail("DH56_CORPUS_LANGUAGE_OR_MODE_MISMATCH_" + phone);
  }
  const scopes = sample.rights.usageScope.split(/[\s,;]+/).filter(Boolean);
  if (!scopes.some(scope => REQUIRED_USAGE_SCOPES.has(scope))) {
    fail("DH56_CORPUS_USAGE_SCOPE_MISMATCH_" + phone);
  }
  if (sample.rights.basis !== entry.evidenceSourceType ||
      sample.rights.consentConfirmed !== true ||
      entry.rightsConfirmed !== true || entry.consentConfirmed !== true) {
    fail("DH56_CORPUS_RIGHTS_OR_CONSENT_MISMATCH_" + phone);
  }
  if (!sample.annotation.units.some(unit => normalizePhone(unit.phone) === phone)) {
    fail("DH56_CORPUS_PHONE_NOT_ANNOTATED_" + phone);
  }
}

function validateMappingSet(mappingSet, bindingManifest, corpusManifest) {
  if (!mappingSet || typeof mappingSet !== "object" || Array.isArray(mappingSet) ||
      mappingSet.schemaVersion !== "1.0.0" ||
      typeof mappingSet.mappingSetId !== "string" || !mappingSet.mappingSetId.trim()) {
    fail("DH56_MAP_SET_REQUIRED");
  }
  if (mappingSet.phoneInventory !== "DH37_INITIAL_FINAL") {
    fail("DH56_PHONE_INVENTORY_MISMATCH");
  }
  if (!HASH40.test(mappingSet.assetGitBlobSha1 ?? "") ||
      !bindingManifest || !HASH40.test(bindingManifest.assetGitBlobSha1 ?? "") ||
      mappingSet.assetGitBlobSha1.toLowerCase() !== bindingManifest.assetGitBlobSha1.toLowerCase()) {
    fail("DH56_ASSET_FINGERPRINT_MISMATCH");
  }
  if (!Array.isArray(bindingManifest.bindings) || !bindingManifest.bindings.length) {
    fail("DH56_BINDING_MANIFEST_REQUIRED");
  }
  const allowedChannels = new Set(bindingManifest.bindings.map(item => item?.channel).filter(Boolean));
  if (!mappingSet.profiles || typeof mappingSet.profiles !== "object" ||
      Array.isArray(mappingSet.profiles) || Object.keys(mappingSet.profiles).length > 128) {
    fail("DH56_PROFILE_SET_INVALID");
  }
  const profileNames = Object.keys(mappingSet.profiles);
  for (const [profileName, profile] of Object.entries(mappingSet.profiles)) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(profileName) ||
        !profile || typeof profile !== "object" || Array.isArray(profile)) {
      fail("DH56_PROFILE_INVALID");
    }
    for (const [channel, weight] of Object.entries(profile)) {
      if (!allowedChannels.has(channel) || !Number.isFinite(weight) || weight < 0 || weight > 1) {
        fail("DH56_PROFILE_CONTROL_INVALID");
      }
    }
  }
  if (!Array.isArray(mappingSet.entries) || mappingSet.entries.length > 256) {
    fail("DH56_MAPPING_ENTRIES_INVALID");
  }
  const seenPhones = new Set();
  for (const [index, entry] of mappingSet.entries.entries()) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      fail("DH56_MAPPING_ENTRY_INVALID_" + index);
    }
    const phone = normalizePhone(entry.phone);
    if (!phone || !PHONE_INVENTORY.has(phone)) {
      fail("DH56_PHONE_NOT_IN_DH37_INVENTORY_" + index);
    }
    if (seenPhones.has(phone)) fail("DH56_DUPLICATE_PHONE_" + phone);
    seenPhones.add(phone);
    if (typeof entry.viseme !== "string" || !profileNames.includes(entry.viseme)) {
      fail("DH56_PROFILE_NOT_FOUND_" + phone);
    }
    if (typeof entry.rationale !== "string" || !entry.rationale.trim()) {
      fail("DH56_MAPPING_RATIONALE_REQUIRED_" + phone);
    }
    if (!["candidate", "approved", "rejected"].includes(entry.status)) {
      fail("DH56_MAPPING_STATUS_INVALID_" + phone);
    }
    if (entry.status === "candidate" && entry.sourceType !== "linguistic_hypothesis") {
      fail("DH56_CANDIDATE_SOURCE_INVALID_" + phone);
    }
    if (entry.status === "rejected" &&
        (typeof entry.rejectionReason !== "string" || !entry.rejectionReason.trim())) {
      fail("DH56_REJECTION_REASON_REQUIRED_" + phone);
    }
    if (entry.status === "approved") {
      if (typeof entry.reviewedBy !== "string" || !entry.reviewedBy.trim() ||
          typeof entry.reviewedAt !== "string" || !Number.isFinite(Date.parse(entry.reviewedAt)) ||
          typeof entry.evidenceRef !== "string" || !entry.evidenceRef.trim() ||
          !HASH64.test(entry.evidenceAudioSha256 ?? "") ||
          !APPROVED_EVIDENCE_TYPES.has(entry.evidenceSourceType) ||
          !REVIEW_METHODS.has(entry.reviewMethod) ||
          entry.rightsConfirmed !== true || entry.consentConfirmed !== true) {
        fail("DH56_APPROVAL_EVIDENCE_INCOMPLETE_" + phone);
      }
      validateApprovedCorpusEvidence(entry, phone, mappingSet, corpusManifest);
    }
  }
  return { allowedChannels, entryCount: mappingSet.entries.length };
}

/**
 * Compile approved entries for DH-55/DH-56.
 * includeCandidates=true is for isolated preview only and is explicitly marked non-production.
 * Any approved entry must reference a matching DH-39 singing/mixed sample with approved annotation,
 * explicit rights/consent and a matching audio SHA-256.
 */
export function compileDH56MandarinVisemeMap(mappingSet, bindingManifest, {
  includeCandidates = false,
  corpusManifest = null
} = {}) {
  if (typeof includeCandidates !== "boolean") fail("DH56_PREVIEW_FLAG_INVALID");
  const { allowedChannels } = validateMappingSet(mappingSet, bindingManifest, corpusManifest);
  const visemeMap = {};
  const visemeControls = {};
  let approvedCount = 0;
  let candidateCount = 0;
  let rejectedCount = 0;
  for (const entry of mappingSet.entries) {
    if (entry.status === "approved") approvedCount++;
    else if (entry.status === "candidate") candidateCount++;
    else rejectedCount++;
    const shouldEmit = entry.status === "approved" ||
      (includeCandidates && entry.status === "candidate");
    if (!shouldEmit) continue;
    const phone = normalizePhone(entry.phone);
    visemeMap[phone] = entry.viseme;
    const controls = mappingSet.profiles[entry.viseme];
    for (const channel of Object.keys(controls)) {
      if (!allowedChannels.has(channel)) fail("DH56_PROFILE_CHANNEL_NOT_BOUND_" + channel);
    }
    visemeControls[entry.viseme] = { ...controls };
  }
  const emittedPhones = new Set(Object.keys(visemeMap));
  const unmappedPhones = [...PHONE_INVENTORY].filter(phone => !emittedPhones.has(phone)).sort();
  return {
    schema: DH56_MANDARIN_MAP_SCHEMA,
    mappingSetId: mappingSet.mappingSetId,
    assetGitBlobSha1: mappingSet.assetGitBlobSha1.toLowerCase(),
    phoneInventory: mappingSet.phoneInventory,
    visemeMap,
    visemeControls,
    summary: {
      totalEntries: mappingSet.entries.length,
      approvedCount,
      candidateCount,
      rejectedCount,
      emittedPhoneCount: Object.keys(visemeMap).length,
      emittedProfileCount: Object.keys(visemeControls).length,
      unmappedPhoneCount: unmappedPhones.length
    },
    unmappedPhones,
    mappingStatus: includeCandidates && candidateCount > 0
      ? "PREVIEW_ONLY_CANDIDATES_INCLUDED"
      : approvedCount > 0
        ? "APPROVED_ENTRIES_ONLY"
        : "NO_APPROVED_ENTRIES"
  };
}

export function validateDH56MandarinVisemeMap(mappingSet, bindingManifest, corpusManifest = null) {
  const checked = validateMappingSet(mappingSet, bindingManifest, corpusManifest);
  return {
    valid: true,
    mappingSetId: mappingSet.mappingSetId,
    assetGitBlobSha1: mappingSet.assetGitBlobSha1,
    entryCount: checked.entryCount,
    approvedCount: mappingSet.entries.filter(entry => entry.status === "approved").length,
    candidateCount: mappingSet.entries.filter(entry => entry.status === "candidate").length,
    rejectedCount: mappingSet.entries.filter(entry => entry.status === "rejected").length
  };
}
