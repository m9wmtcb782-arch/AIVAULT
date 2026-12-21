/**
 * DH-64 local visual calibration session for provisional Mandarin viseme profiles.
 * This module edits candidate weights only. It has no approval or persistence API.
 */
const SHA1 = /^[a-f0-9]{40}$/i;
const PHONE = /^[^\\s]{1,24}$/u;

function fail(code) { throw new TypeError(code); }
function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function validateInputs(candidateMap, modelManifest, channelBindings) {
  if (!isRecord(candidateMap) || candidateMap.schemaVersion !== "1.0.0" ||
      candidateMap.mappingStatus !== "CANDIDATE_NOT_APPROVED" ||
      typeof candidateMap.mappingSetId !== "string" || !candidateMap.mappingSetId.trim()) {
    fail("DH64_CANDIDATE_MAP_INVALID");
  }
  const assetHash = candidateMap.assetGitBlobSha1;
  if (!SHA1.test(assetHash ?? "") || !SHA1.test(modelManifest?.asset?.gitBlobSha1 ?? "") ||
      assetHash.toLowerCase() !== modelManifest.asset.gitBlobSha1.toLowerCase()) {
    fail("DH64_ASSET_PROVENANCE_MISMATCH");
  }
  if (!isRecord(candidateMap.profiles) || !Object.keys(candidateMap.profiles).length ||
      !Array.isArray(candidateMap.entries) || !candidateMap.entries.length) {
    fail("DH64_CANDIDATE_PROFILES_REQUIRED");
  }
  if (!Array.isArray(channelBindings) || !channelBindings.length) fail("DH64_CHANNEL_BINDINGS_REQUIRED");
  const channels = new Set();
  for (const binding of channelBindings) {
    if (!isRecord(binding) || typeof binding.channel !== "string" || !binding.channel.trim() ||
        !Number.isInteger(binding.targetIndex) || binding.targetIndex < 0 ||
        typeof binding.nodeId !== "string" || typeof binding.targetName !== "string" ||
        channels.has(binding.channel)) fail("DH64_CHANNEL_BINDING_INVALID");
    channels.add(binding.channel);
  }
  for (const [profileName, profile] of Object.entries(candidateMap.profiles)) {
    if (!profileName.trim() || !isRecord(profile)) fail("DH64_PROFILE_INVALID_" + profileName);
    for (const [channel, weight] of Object.entries(profile)) {
      if (!channels.has(channel)) fail("DH64_UNKNOWN_CHANNEL_" + channel);
      if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0 || weight > 1) {
        fail("DH64_WEIGHT_OUT_OF_RANGE_" + channel);
      }
    }
  }
  const phones = new Set();
  for (const entry of candidateMap.entries) {
    if (!isRecord(entry) || typeof entry.phone !== "string" || !PHONE.test(entry.phone) ||
        typeof entry.viseme !== "string" || !Object.hasOwn(candidateMap.profiles, entry.viseme) ||
        entry.status !== "candidate" || phones.has(entry.phone)) {
      fail("DH64_CANDIDATE_ENTRY_INVALID");
    }
    phones.add(entry.phone);
  }
  return { channels, phones };
}

export function createDH64VisualCalibrationSession({ candidateMap, modelManifest, channelBindings }) {
  const { channels } = validateInputs(candidateMap, modelManifest, channelBindings);
  const baseline = clone(candidateMap.profiles);
  let profiles = clone(baseline);
  let selectedProfile = null;

  function setProfile(profileName) {
    if (!Object.hasOwn(profiles, profileName)) fail("DH64_PROFILE_NOT_FOUND");
    selectedProfile = profileName;
    return getSnapshot();
  }

  function setWeight(channel, weight) {
    if (!selectedProfile) fail("DH64_PROFILE_NOT_SELECTED");
    if (!Object.hasOwn(profiles[selectedProfile], channel) || !channels.has(channel)) {
      fail("DH64_PROFILE_CHANNEL_NOT_FOUND");
    }
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0 || weight > 1) {
      fail("DH64_WEIGHT_OUT_OF_RANGE");
    }
    profiles[selectedProfile][channel] = Number(weight.toFixed(4));
    return getSnapshot();
  }

  function resetProfile() {
    if (!selectedProfile) fail("DH64_PROFILE_NOT_SELECTED");
    profiles[selectedProfile] = clone(baseline[selectedProfile]);
    return getSnapshot();
  }

  function getSnapshot() {
    return {
      selectedProfile,
      profiles: clone(profiles),
      status: "DRAFT_NOT_APPROVED",
      approvalEligible: false
    };
  }

  function exportDraft() {
    return {
      schemaVersion: "1.0.0",
      calibrationSchema: "aivault.dh64.visual-calibration-draft.v1",
      mappingSetId: candidateMap.mappingSetId,
      assetGitBlobSha1: candidateMap.assetGitBlobSha1,
      mappingStatus: "DRAFT_NOT_APPROVED",
      approvalEligible: false,
      sourceCandidateMapStatus: candidateMap.mappingStatus,
      profiles: clone(profiles),
      entries: clone(candidateMap.entries),
      reviewEvidence: null,
      corpusEvidence: null,
      notes: [
        "Locally adjusted visual calibration draft only.",
        "No reviewer approval, consent, rights evidence or real-recording validation is asserted.",
        "All phone-to-viseme entries remain candidate and are excluded from production compilation."
      ]
    };
  }

  return Object.freeze({
    profileNames: Object.freeze(Object.keys(profiles)),
    setProfile,
    setWeight,
    resetProfile,
    getSnapshot,
    exportDraft
  });
}
