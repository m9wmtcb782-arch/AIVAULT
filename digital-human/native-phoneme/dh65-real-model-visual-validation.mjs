/**
 * DH-65 builds a deterministic visual QA sequence from provisional Dark Star viseme profiles.
 * It does not infer speech or approve the candidate phoneme-to-viseme map.
 */
const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const REQUIRED_PROFILES = Object.freeze([
  "silence", "bilabial_closure", "vowel_a", "sibilant", "vowel_o", "vowel_u"
]);
const PROFILE_SEQUENCE = Object.freeze([
  "silence", "bilabial_closure", "vowel_a", "sibilant",
  "vowel_o", "vowel_u", "bilabial_closure", "silence"
]);
const DEFAULTS = Object.freeze({ frameRate: 30, transitionMs: 300, holdMs: 240, maxAllowedDelta: 0.2 });

function fail(code) { throw new TypeError(code); }
function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function smoothstep(value) { const t = Math.max(0, Math.min(1, value)); return t * t * (3 - 2 * t); }
function round(value) { return Number(value.toFixed(6)); }

function validateTiming({ frameRate, transitionMs, holdMs, maxAllowedDelta }) {
  if (!Number.isInteger(frameRate) || frameRate < 24 || frameRate > 60) fail("DH65_FRAME_RATE_INVALID");
  if (!Number.isInteger(transitionMs) || transitionMs < 100 || transitionMs > 1000) fail("DH65_TRANSITION_MS_INVALID");
  if (!Number.isInteger(holdMs) || holdMs < 100 || holdMs > 1500) fail("DH65_HOLD_MS_INVALID");
  if (typeof maxAllowedDelta !== "number" || !Number.isFinite(maxAllowedDelta) ||
      maxAllowedDelta <= 0 || maxAllowedDelta > 1) fail("DH65_MAX_DELTA_INVALID");
}

export function getDH65VisualSequenceDurationMs({
  transitionMs = DEFAULTS.transitionMs,
  holdMs = DEFAULTS.holdMs
} = {}) {
  validateTiming({ ...DEFAULTS, transitionMs, holdMs });
  return holdMs + (PROFILE_SEQUENCE.length - 1) * (transitionMs + holdMs);
}

export function analyzeDH65VisualSequence(timeline) {
  if (!isRecord(timeline) || !Array.isArray(timeline.frames) || !timeline.frames.length ||
      !SHA256.test(timeline.sourceAudioSha256 ?? "") ||
      !Number.isFinite(timeline.durationMs) || timeline.durationMs <= 0 ||
      !Number.isInteger(timeline.frameRate) || timeline.frameRate < 24 || timeline.frameRate > 60) {
    fail("DH65_TIMELINE_INVALID");
  }
  const channelNames = Object.keys(timeline.frames[0].controls ?? {});
  if (!channelNames.length) fail("DH65_TIMELINE_CHANNELS_REQUIRED");
  let maxFrameDelta = 0;
  let outOfRangeValues = 0;
  let nonFiniteValues = 0;
  let monotonicTimes = true;
  for (let i = 0; i < timeline.frames.length; i++) {
    const frame = timeline.frames[i];
    if (!frame || frame.frameIndex !== i || !Number.isFinite(frame.timeMs) ||
        (i > 0 && frame.timeMs <= timeline.frames[i - 1].timeMs)) monotonicTimes = false;
    if (!isRecord(frame?.controls) || Object.keys(frame.controls).length !== channelNames.length) {
      fail("DH65_FRAME_CHANNEL_SET_INVALID_" + i);
    }
    for (const channel of channelNames) {
      const value = frame.controls[channel];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        nonFiniteValues++;
        continue;
      }
      if (value < 0 || value > 1) outOfRangeValues++;
      if (i > 0) {
        const previous = timeline.frames[i - 1].controls[channel];
        if (Number.isFinite(previous)) maxFrameDelta = Math.max(maxFrameDelta, Math.abs(value - previous));
      }
    }
  }
  const withinContinuityBudget = monotonicTimes && nonFiniteValues === 0 &&
    outOfRangeValues === 0 && maxFrameDelta <= timeline.maxAllowedDelta + 1e-9;
  return {
    method: "DH65_SYNTHETIC_VISUAL_SEQUENCE_DIAGNOSTICS",
    frameCount: timeline.frames.length,
    channelCount: channelNames.length,
    durationMs: timeline.durationMs,
    maxFrameDelta: round(maxFrameDelta),
    maxAllowedDelta: timeline.maxAllowedDelta,
    monotonicTimes,
    nonFiniteValues,
    outOfRangeValues,
    withinContinuityBudget,
    status: withinContinuityBudget ? "CONTINUITY_CHECK_PASSED_SYNTHETIC_ONLY" : "VISUAL_REVIEW_REQUIRED",
    accepted: false,
    humanVisualReviewRequired: true,
    realSpeechVerified: false,
    realSingingVerified: false,
    iPhoneSafariVerified: false
  };
}

export function createDH65VisualValidationSession({ candidateMap, modelManifest, channelBindings }) {
  if (!isRecord(candidateMap) || candidateMap.schemaVersion !== "1.0.0" ||
      candidateMap.mappingStatus !== "CANDIDATE_NOT_APPROVED" ||
      typeof candidateMap.mappingSetId !== "string" || !candidateMap.mappingSetId.trim()) {
    fail("DH65_CANDIDATE_MAP_INVALID");
  }
  const assetSha = candidateMap.assetGitBlobSha1;
  const manifestSha = modelManifest?.asset?.gitBlobSha1;
  if (!SHA1.test(assetSha ?? "") || !SHA1.test(manifestSha ?? "") ||
      assetSha.toLowerCase() !== manifestSha.toLowerCase()) {
    fail("DH65_MODEL_ASSET_MISMATCH");
  }
  if (!isRecord(candidateMap.profiles) || !Array.isArray(candidateMap.entries) ||
      !candidateMap.entries.length || !Array.isArray(modelManifest.nodes) ||
      !Array.isArray(channelBindings) || !channelBindings.length) {
    fail("DH65_INPUT_MANIFESTS_REQUIRED");
  }
  const nodes = new Map(modelManifest.nodes.map(node => [node.nodeId, node]));
  const channels = new Set();
  for (const binding of channelBindings) {
    if (!isRecord(binding) || typeof binding.channel !== "string" || !binding.channel.trim() ||
        channels.has(binding.channel) || typeof binding.nodeId !== "string" ||
        !Number.isInteger(binding.targetIndex) || typeof binding.targetName !== "string") {
      fail("DH65_CHANNEL_BINDING_INVALID");
    }
    const node = nodes.get(binding.nodeId);
    const target = node?.morphTargets?.[binding.targetIndex];
    if (!target || target.name !== binding.targetName || target.index !== binding.targetIndex) {
      fail("DH65_BINDING_MANIFEST_MISMATCH_" + binding.channel);
    }
    channels.add(binding.channel);
  }
  for (const required of REQUIRED_PROFILES) {
    if (!Object.hasOwn(candidateMap.profiles, required)) fail("DH65_REQUIRED_PROFILE_MISSING_" + required);
  }
  for (const [profileName, profile] of Object.entries(candidateMap.profiles)) {
    if (!isRecord(profile)) fail("DH65_PROFILE_INVALID_" + profileName);
    for (const [channel, weight] of Object.entries(profile)) {
      if (!channels.has(channel)) fail("DH65_UNKNOWN_CHANNEL_" + channel);
      if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0 || weight > 1) {
        fail("DH65_PROFILE_WEIGHT_INVALID_" + profileName + "_" + channel);
      }
    }
  }
  const phones = new Set();
  for (const entry of candidateMap.entries) {
    if (!isRecord(entry) || typeof entry.phone !== "string" || !entry.phone.trim() ||
        typeof entry.viseme !== "string" || !Object.hasOwn(candidateMap.profiles, entry.viseme) ||
        entry.status !== "candidate" || phones.has(entry.phone)) {
      fail("DH65_CANDIDATE_ENTRY_INVALID");
    }
    phones.add(entry.phone);
  }
  const channelNames = Object.freeze([...channels]);

  function buildTimeline({
    sourceAudioSha256,
    frameRate = DEFAULTS.frameRate,
    transitionMs = DEFAULTS.transitionMs,
    holdMs = DEFAULTS.holdMs,
    maxAllowedDelta = DEFAULTS.maxAllowedDelta
  } = {}) {
    validateTiming({ frameRate, transitionMs, holdMs, maxAllowedDelta });
    if (!SHA256.test(sourceAudioSha256 ?? "")) fail("DH65_SOURCE_AUDIO_SHA256_REQUIRED");
    const durationMs = getDH65VisualSequenceDurationMs({ transitionMs, holdMs });
    const segments = [{ startMs: 0, endMs: holdMs, from: "silence", to: "silence", kind: "hold" }];
    const profileSampleTimes = { silence: holdMs / 2 };
    let cursor = holdMs;
    let previousProfile = PROFILE_SEQUENCE[0];
    for (const nextProfile of PROFILE_SEQUENCE.slice(1)) {
      segments.push({
        startMs: cursor, endMs: cursor + transitionMs,
        from: previousProfile, to: nextProfile, kind: "transition"
      });
      cursor += transitionMs;
      segments.push({
        startMs: cursor, endMs: cursor + holdMs,
        from: nextProfile, to: nextProfile, kind: "hold"
      });
      profileSampleTimes[nextProfile] = cursor + holdMs / 2;
      cursor += holdMs;
      previousProfile = nextProfile;
    }
    const vectors = Object.fromEntries(Object.entries(candidateMap.profiles).map(([name, profile]) => [
      name, Object.fromEntries(channelNames.map(channel => [channel, profile[channel] ?? 0]))
    ]));
    const frameCount = Math.ceil(durationMs * frameRate / 1000);
    const frames = [];
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
      const timeMs = frameIndex * 1000 / frameRate;
      const segment = segments.find((item, index) =>
        timeMs >= item.startMs && (timeMs < item.endMs || index === segments.length - 1));
      if (!segment) fail("DH65_SEQUENCE_SEGMENT_NOT_FOUND");
      const progress = segment.kind === "hold" ? 1 :
        smoothstep((timeMs - segment.startMs) / (segment.endMs - segment.startMs));
      const controls = {};
      for (const channel of channelNames) {
        const from = vectors[segment.from][channel];
        const to = vectors[segment.to][channel];
        controls[channel] = round(from + (to - from) * progress);
      }
      frames.push({
        frameIndex, timeMs, controls,
        activeProfile: segment.kind === "hold" ? segment.to : segment.from + "->" + segment.to,
        targetProfile: segment.to,
        transitionProgress: round(progress)
      });
    }
    return {
      schemaVersion: "1.0.0",
      method: "DH65_REAL_GLTF_CANDIDATE_VISUAL_SEQUENCE",
      mappingSetId: candidateMap.mappingSetId,
      modelAssetGitBlobSha1: assetSha,
      sourceAudioSha256,
      sourceAudioKind: "SYNTHETIC_SILENT_WAV_TEST_HASH",
      mappingStatus: "CANDIDATE_PREVIEW_ONLY",
      durationMs, frameRate, frameCount, maxAllowedDelta,
      profileSequence: [...PROFILE_SEQUENCE],
      profileSampleTimes,
      channelNames: [...channelNames],
      frames,
      accepted: false,
      humanVisualReviewRequired: true
    };
  }

  return Object.freeze({
    assetGitBlobSha1: assetSha,
    mappingSetId: candidateMap.mappingSetId,
    channelNames,
    profileSequence: PROFILE_SEQUENCE,
    requiredProfiles: REQUIRED_PROFILES,
    buildTimeline,
    analyzeTimeline: analyzeDH65VisualSequence
  });
}
