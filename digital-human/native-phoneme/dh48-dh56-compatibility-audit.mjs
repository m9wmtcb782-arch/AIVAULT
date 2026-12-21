/**
 * Read-only compatibility audit between DH-48 phone→viseme rules and the
 * DH-56 candidate phone→Dark-Star profile registry.
 *
 * Never infers or emits a production channel→morph map.
 */
import { DH48_VISEMES, buildDH48VisemeTimeline } from "./dh48-native-viseme-bridge.mjs";
import { validateDH56MandarinVisemeMap } from "./dh56-mandarin-darkstar-profile-map.mjs";

const SHA1 = /^[a-f0-9]{40}$/i;
const PROBE_HASH = "0".repeat(64);
function fail(code) { const error = new TypeError(code); error.code = code; throw error; }

function validatePinnedBindings(mappingSet, bindingManifest, modelManifest) {
  const asset = mappingSet?.assetGitBlobSha1;
  if (!SHA1.test(asset ?? "") ||
      !SHA1.test(bindingManifest?.assetGitBlobSha1 ?? "") ||
      !SHA1.test(modelManifest?.asset?.gitBlobSha1 ?? "") ||
      asset.toLowerCase() !== bindingManifest.assetGitBlobSha1.toLowerCase() ||
      asset.toLowerCase() !== modelManifest.asset.gitBlobSha1.toLowerCase()) {
    fail("DH48_DH56_ASSET_FINGERPRINT_MISMATCH");
  }
  const nodes = new Map((modelManifest.nodes ?? []).map(node => [node.nodeId, node]));
  const seenChannels = new Set(), seenTargets = new Set();
  for (const binding of bindingManifest.bindings ?? []) {
    if (!binding || typeof binding.channel !== "string" || seenChannels.has(binding.channel) ||
        typeof binding.nodeId !== "string" || !Number.isInteger(binding.targetIndex)) {
      fail("DH48_DH56_BINDING_INVALID");
    }
    const target = nodes.get(binding.nodeId)?.morphTargets?.[binding.targetIndex];
    if (!target || target.index !== binding.targetIndex || target.name !== binding.targetName) {
      fail("DH48_DH56_BINDING_TARGET_MISMATCH_" + binding.channel);
    }
    const key = binding.nodeId + ":" + binding.targetIndex;
    if (seenTargets.has(key)) fail("DH48_DH56_DUPLICATE_TARGET_BINDING");
    seenChannels.add(binding.channel); seenTargets.add(key);
  }
}

function probePhone(phone) {
  const result = buildDH48VisemeTimeline({
    schema: "aivault.dh47.forced-alignment.v1",
    modelVersion: "DH48_DH56_COMPATIBILITY_PROBE_NOT_A_MODEL",
    sourceAudioSha256: PROBE_HASH,
    segments: [{ phone, startMs: 0, endMs: 100 }]
  });
  return result.phones[0].viseme;
}

/** Returns read-only compatibility facts, never production profiles. */
export function auditDH48DH56Compatibility({
  mappingSet, bindingManifest, modelManifest, corpusManifest = null
} = {}) {
  validatePinnedBindings(mappingSet, bindingManifest, modelManifest);
  const validation = validateDH56MandarinVisemeMap(mappingSet, bindingManifest, corpusManifest);
  const byChannel = new Map(), unmappedPhones = [];
  for (const entry of mappingSet.entries) {
    const phone = String(entry.phone ?? "").normalize("NFC").trim().toLowerCase();
    let channel;
    try { channel = probePhone(phone); }
    catch (error) {
      if (error?.code === "DH48_PHONE_UNMAPPED") { unmappedPhones.push(phone); continue; }
      throw error;
    }
    const group = byChannel.get(channel) ?? [];
    group.push({ phone, dh56Profile: entry.viseme, dh56Status: entry.status });
    byChannel.set(channel, group);
  }
  const channelAudit = DH48_VISEMES.map(channel => {
    const phones = byChannel.get(channel) ?? [];
    const profiles = [...new Set(phones.map(item => item.dh56Profile))].sort();
    return {
      channel, phoneCount: phones.length,
      phones: phones.map(item => item.phone).sort(),
      dh56Profiles: profiles,
      profileConflict: profiles.length > 1,
      containsUnapprovedCandidates: phones.some(item => item.dh56Status !== "approved")
    };
  });
  const active = channelAudit.filter(item => item.channel !== "sil" && item.phoneCount > 0);
  const unused = channelAudit.filter(item => item.channel !== "sil" && item.phoneCount === 0)
    .map(item => item.channel);
  const conflicts = active.filter(item => item.profileConflict).map(item => item.channel);
  const oneProfile = active.filter(item => item.dh56Profiles.length === 1).map(item => item.channel);
  const statusCounts = mappingSet.entries.reduce((counts, entry) => {
    counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    return counts;
  }, { candidate: 0, approved: 0, rejected: 0 });
  return {
    schema: "aivault.dh48-dh56.compatibility-audit.v1",
    auditOnly: true, productionEligible: false,
    mappingStatus: statusCounts.approved === 0 && statusCounts.rejected === 0
      ? "CANDIDATE_NOT_APPROVED" : "REVIEWED_MAPPING_REQUIRES_DH70_EVIDENCE_GATE",
    source: {
      dh48MappingVersion: "aivault-dh48-mandarin-map-v1",
      dh56MappingSetId: mappingSet.mappingSetId,
      assetGitBlobSha1: mappingSet.assetGitBlobSha1.toLowerCase(),
      syntheticProbeHashUsedOnlyForPhoneLookup: true
    },
    inventory: {
      dh48DeclaredChannels: DH48_VISEMES.length,
      dh48ActiveNonSilenceChannels: active.length,
      dh48UnusedNonSilenceChannels: unused,
      dh56PhoneEntries: validation.entryCount,
      dh56ProfileCount: Object.keys(mappingSet.profiles).length,
      dh56StatusCounts: statusCounts,
      glbBindingCount: bindingManifest.bindings.length,
      faceMorphTargetCount: modelManifest.nodes.find(node => node.nodeId === "H_DDS_HighRes")?.morphTargets.length ?? null,
      teethMorphTargetCount: modelManifest.nodes.find(node => node.nodeId === "h_TeethDown")?.morphTargets.length ?? null
    },
    channelAudit,
    compatibility: {
      channelsWithOneDH56Profile: oneProfile,
      channelsWithMultipleDH56Profiles: conflicts,
      unmappedPhones: unmappedPhones.sort(),
      directChannelToProfileAdapterSafe:
        conflicts.length === 0 && unmappedPhones.length === 0 &&
        statusCounts.candidate === 0 && statusCounts.approved === validation.entryCount
    },
    limitations: [
      "A DH-48 viseme channel may combine phones assigned to different DH-56 morph profiles.",
      "A single channel-level profile would discard phone identity retained by DH-48 phones metadata.",
      "One-profile channel groups remain candidate-only until DH-70 evidence review approves them.",
      "This audit does not create, approve, export or apply any morph profile.",
      "The synthetic probe hash is not a real audio recording or rights evidence."
    ]
  };
}
