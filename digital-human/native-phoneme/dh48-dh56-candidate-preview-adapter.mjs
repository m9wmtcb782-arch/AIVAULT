/**
 * Candidate-only bridge from DH-48 per-phone metadata to DH-56 Dark Star
 * facial controls and the existing DH-57 glTF morph-weight timeline.
 *
 * It intentionally uses the phone identity retained in DH-48. It does NOT
 * map aggregate DH-48 viseme channels to one morph profile, because several
 * aggregate channels contain phones with different DH-56 profiles.
 */
import { compileDH56MandarinVisemeMap } from "./dh56-mandarin-darkstar-profile-map.mjs";
import { createDH57GltfMorphTimeline } from "./dh57-gltf-morph-target-adapter.mjs";

const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const MAX_DURATION_MS = 600_000;
const MAX_FRAMES = 30_000;
const finite = Number.isFinite;

function fail(code, Type = TypeError) {
  const error = new Type(code);
  error.code = code;
  throw error;
}
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function envelope(time, event, attackSeconds, releaseSeconds) {
  if (event.dh48Viseme === "sil" || time < event.startSeconds || time > event.endSeconds) return 0;
  const duration = event.endSeconds - event.startSeconds;
  const attack = Math.min(attackSeconds, duration / 2);
  const release = Math.min(releaseSeconds, duration / 2);
  const attackWeight = attack > 0 ? clamp((time - event.startSeconds) / attack, 0, 1) : 1;
  const releaseWeight = release > 0 ? clamp((event.endSeconds - time) / release, 0, 1) : 1;
  return Math.min(attackWeight, releaseWeight);
}

/**
 * Build an explicitly non-production preview from a DH-48 alignment result.
 *
 * includeCandidates must be true. Unmapped/rejected phones block the complete
 * preview rather than being dropped or assigned a guessed profile.
 */
export function createDH48DH56CandidatePreview({
  dh48Timeline,
  mappingSet,
  bindingManifest,
  modelManifest,
  corpusManifest = null,
  includeCandidates = false,
  frameRate = 30,
  attackSeconds = 0.018,
  releaseSeconds = 0.032
} = {}) {
  if (includeCandidates !== true) fail("DH48_DH56_EXPLICIT_CANDIDATE_PREVIEW_REQUIRED");
  if (dh48Timeline?.schema !== "aivault.dh48.native-viseme-timeline.v1" ||
      dh48Timeline.mappingStatus !== "RULE_BASED_REQUIRES_PHONETIC_REVIEW" ||
      !Array.isArray(dh48Timeline.phones) || !dh48Timeline.phones.length ||
      !SHA256.test(dh48Timeline.sourceAudioSha256 ?? "")) {
    fail("DH48_DH56_DH48_TIMELINE_INVALID");
  }
  if (!finite(dh48Timeline.durationSeconds) || dh48Timeline.durationSeconds <= 0 ||
      dh48Timeline.durationSeconds * 1000 > MAX_DURATION_MS) {
    fail("DH48_DH56_DURATION_INVALID", RangeError);
  }
  if (!Number.isInteger(frameRate) || frameRate < 24 || frameRate > 60 ||
      !finite(attackSeconds) || attackSeconds < 0 || attackSeconds > 0.08 ||
      !finite(releaseSeconds) || releaseSeconds < 0 || releaseSeconds > 0.12) {
    fail("DH48_DH56_PREVIEW_OPTIONS_INVALID", RangeError);
  }
  if (!SHA1.test(mappingSet?.assetGitBlobSha1 ?? "") ||
      mappingSet.assetGitBlobSha1.toLowerCase() !==
        bindingManifest?.assetGitBlobSha1?.toLowerCase() ||
      mappingSet.assetGitBlobSha1.toLowerCase() !==
        modelManifest?.asset?.gitBlobSha1?.toLowerCase()) {
    fail("DH48_DH56_ASSET_FINGERPRINT_MISMATCH");
  }

  const compiled = compileDH56MandarinVisemeMap(mappingSet, bindingManifest, {
    includeCandidates: true,
    corpusManifest
  });
  const entryByPhone = new Map(mappingSet.entries.map(entry => [
    String(entry.phone).normalize("NFC").trim().toLowerCase(), entry
  ]));
  const events = [];
  const blockedPhones = [];
  let previousEnd = -Infinity;

  for (const [index, phoneEvent] of dh48Timeline.phones.entries()) {
    const phone = String(phoneEvent?.phone ?? "").normalize("NFC").trim().toLowerCase();
    const startSeconds = phoneEvent?.startSeconds;
    const endSeconds = phoneEvent?.endSeconds;
    if (!phone || !finite(startSeconds) || !finite(endSeconds) ||
        startSeconds < 0 || endSeconds <= startSeconds ||
        endSeconds > dh48Timeline.durationSeconds + 1e-9 ||
        startSeconds < previousEnd - 1e-9 ||
        typeof phoneEvent.viseme !== "string" || !phoneEvent.viseme) {
      fail("DH48_DH56_PHONE_EVENT_INVALID_" + index, RangeError);
    }
    previousEnd = endSeconds;

    const entry = entryByPhone.get(phone);
    const profileName = compiled.visemeMap[phone];
    const profile = profileName ? compiled.visemeControls[profileName] : null;
    if (!entry || !profile || entry.status === "rejected") {
      blockedPhones.push(phone);
      continue;
    }
    events.push({
      phone,
      dh48Viseme: phoneEvent.viseme,
      dh56Profile: profileName,
      mappingDecisionStatus: entry.status,
      startSeconds,
      endSeconds,
      profile
    });
  }

  const durationMs = dh48Timeline.durationSeconds * 1000;
  const frameCount = Math.ceil(durationMs * frameRate / 1000);
  if (frameCount < 1 || frameCount > MAX_FRAMES) {
    fail("DH48_DH56_FRAME_BUDGET_EXCEEDED", RangeError);
  }
  const base = {
    schema: "aivault.dh48-dh56.candidate-preview.v1",
    previewOnly: true,
    productionEligible: false,
    requiresDH68HumanReview: true,
    requiresDH70MappingEvidence: true,
    sourceAudioSha256: dh48Timeline.sourceAudioSha256.toLowerCase(),
    durationMs,
    frameRate,
    frameCount,
    mappingSetId: mappingSet.mappingSetId,
    registryMappingStatus: mappingSet.mappingStatus,
    compiledMappingStatus: compiled.mappingStatus,
    assetGitBlobSha1: mappingSet.assetGitBlobSha1.toLowerCase(),
    candidatePhones: events.filter(event => event.mappingDecisionStatus === "candidate")
      .map(event => event.phone),
    approvedProfilePhones: events.filter(event => event.mappingDecisionStatus === "approved")
      .map(event => event.phone),
    blockedPhones: [...new Set(blockedPhones)].sort()
  };

  if (blockedPhones.length) {
    return {
      ...base,
      status: "BLOCKED_UNMAPPED_OR_REJECTED_PHONES",
      phoneEvents: events.map(({profile, ...event}) => event),
      faceControlTimeline: null,
      morphTimeline: null
    };
  }

  const controlChannels = bindingManifest.bindings.map(binding => binding.channel);
  const frames = [];
  for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
    const timeMs = frameIndex * 1000 / frameRate;
    const timeSeconds = timeMs / 1000;
    const controls = Object.fromEntries(controlChannels.map(channel => [channel, 0]));
    for (const event of events) {
      const activity = envelope(timeSeconds, event, attackSeconds, releaseSeconds);
      if (activity <= 0) continue;
      for (const [channel, profileWeight] of Object.entries(event.profile)) {
        if (!Object.hasOwn(controls, channel)) fail("DH48_DH56_PROFILE_CHANNEL_NOT_BOUND_" + channel);
        controls[channel] = Math.max(controls[channel], activity * profileWeight);
      }
    }
    frames.push({ frameIndex, timeMs, controls });
  }

  const faceControlTimeline = {
    schema: "aivault.dh48-dh56.candidate-face-control-timeline.v1",
    sourceAudioSha256: dh48Timeline.sourceAudioSha256.toLowerCase(),
    durationMs,
    frameRate,
    frames,
    previewOnly: true,
    productionEligible: false,
    mappingSetId: mappingSet.mappingSetId,
    mappingStatus: compiled.mappingStatus
  };
  const morphTimeline = createDH57GltfMorphTimeline({
    faceControlTimeline,
    modelManifest,
    channelBindings: bindingManifest.bindings
  });
  morphTimeline.previewOnly = true;
  morphTimeline.productionEligible = false;
  morphTimeline.mappingStatus = compiled.mappingStatus;

  return {
    ...base,
    status: "PREVIEW_ONLY_CANDIDATES_INCLUDED",
    phoneEvents: events.map(({profile, ...event}) => event),
    faceControlTimeline,
    morphTimeline,
    limitations: [
      "DH-48 alignment is not human-reviewed; this output is preview-only.",
      "Candidate DH-56 profiles are hypotheses, not approved production mappings.",
      "DH-68 human phoneme review and DH-70 rights-cleared visual evidence review remain required.",
      "No audio playback, GLB loading, renderer mutation, upload or persistence occurs here."
    ]
  };
}
