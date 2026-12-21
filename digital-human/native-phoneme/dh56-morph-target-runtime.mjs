/**
 * DH-56 CPU morph-target runtime.
 * Applies a DH-55 viseme timeline to a caller-provided morph-target mesh.
 * No default viseme profiles or face rig are invented.
 */
const finite = Number.isFinite;
const MAX_PROFILES = 512;
const MAX_CONTROLLED_TARGETS = 256;
const MAX_INFLUENCES = 4096;
const MAX_FRAMES = 36000;
const MAX_DURATION_MS = 600000;

function assertMesh(mesh) {
  if (!mesh || !mesh.morphTargetDictionary ||
      typeof mesh.morphTargetDictionary !== "object" ||
      Array.isArray(mesh.morphTargetDictionary) ||
      !Array.isArray(mesh.morphTargetInfluences) ||
      mesh.morphTargetInfluences.length > MAX_INFLUENCES) {
    throw new TypeError("DH56_MORPH_TARGET_MESH_REQUIRED");
  }
}

function validateProfiles(profiles, mesh) {
  if (!profiles || typeof profiles !== "object" || Array.isArray(profiles)) {
    throw new TypeError("DH56_VISEME_PROFILES_REQUIRED");
  }
  const profileEntries = Object.entries(profiles);
  if (profileEntries.length === 0 || profileEntries.length > MAX_PROFILES) {
    throw new RangeError("DH56_VISEME_PROFILE_LIMIT");
  }
  const controlled = new Map();
  const usedIndices = new Map();
  for (const [viseme, profile] of profileEntries) {
    if (!viseme || !viseme.trim() || !profile ||
        typeof profile !== "object" || Array.isArray(profile)) {
      throw new TypeError("DH56_VISEME_PROFILE_INVALID");
    }
    const targets = Object.entries(profile);
    if (targets.length === 0 || targets.length > MAX_CONTROLLED_TARGETS) {
      throw new RangeError("DH56_VISEME_TARGET_LIMIT");
    }
    for (const [targetName, weight] of targets) {
      if (!Object.hasOwn(mesh.morphTargetDictionary, targetName)) {
        throw new RangeError("DH56_MORPH_TARGET_NOT_FOUND:" + targetName);
      }
      const index = mesh.morphTargetDictionary[targetName];
      if (!Number.isInteger(index) || index < 0 ||
          index >= mesh.morphTargetInfluences.length) {
        throw new RangeError("DH56_MORPH_TARGET_NOT_FOUND:" + targetName);
      }
      if (!finite(weight) || weight < 0 || weight > 1) {
        throw new RangeError("DH56_MORPH_WEIGHT_INVALID:" + targetName);
      }
      const priorName = usedIndices.get(index);
      if (priorName !== undefined && priorName !== targetName) {
        throw new RangeError("DH56_MORPH_TARGET_INDEX_COLLISION");
      }
      usedIndices.set(index, targetName);
      controlled.set(index, targetName);
    }
  }
  if (controlled.size > MAX_CONTROLLED_TARGETS) {
    throw new RangeError("DH56_CONTROLLED_TARGET_LIMIT");
  }
  const base = new Map();
  for (const index of controlled.keys()) {
    const value = mesh.morphTargetInfluences[index] ?? 0;
    if (!finite(value) || value < 0 || value > 1) {
      throw new RangeError("DH56_BASE_MORPH_WEIGHT_INVALID");
    }
    base.set(index, value);
  }
  return { controlled, base };
}

function validateTimeline(timeline) {
  if (!timeline || !Array.isArray(timeline.frames) ||
      timeline.frames.length === 0 || timeline.frames.length > MAX_FRAMES) {
    throw new TypeError("DH56_TIMELINE_FRAMES_REQUIRED");
  }
  if (!finite(timeline.durationMs) || timeline.durationMs <= 0 ||
      timeline.durationMs > MAX_DURATION_MS) {
    throw new RangeError("DH56_TIMELINE_DURATION_INVALID");
  }
  if (!Number.isInteger(timeline.frameRate) ||
      timeline.frameRate < 24 || timeline.frameRate > 60) {
    throw new RangeError("DH56_TIMELINE_FRAME_RATE_INVALID");
  }
  if (timeline.frameCount !== undefined &&
      timeline.frameCount !== timeline.frames.length) {
    throw new RangeError("DH56_TIMELINE_FRAME_COUNT_MISMATCH");
  }
  let previous = -Infinity;
  for (const frame of timeline.frames) {
    if (!frame || !finite(frame.timeMs) || frame.timeMs < 0 ||
        frame.timeMs <= previous || frame.timeMs > timeline.durationMs) {
      throw new RangeError("DH56_TIMELINE_FRAME_ORDER_INVALID");
    }
    if (frame.viseme !== null && frame.viseme !== undefined &&
        (typeof frame.viseme !== "string" || !frame.viseme.trim())) {
      throw new TypeError("DH56_TIMELINE_VISEME_INVALID");
    }
    previous = frame.timeMs;
  }
  return { frames: timeline.frames, durationMs: timeline.durationMs };
}

function sampleTimeline(frames, profiles, baseProfile, timeMs, durationMs) {
  if (timeMs >= durationMs) {
    return { profile: baseProfile, frameIndex: frames.length - 1, viseme: null };
  }
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].timeMs <= timeMs) lo = mid + 1;
    else hi = mid;
  }
  const leftIndex = Math.max(0, lo - 1);
  const rightIndex = Math.min(frames.length - 1, lo);
  const leftFrame = frames[leftIndex];
  const rightFrame = frames[rightIndex];
  const left = leftFrame.viseme ? profiles[leftFrame.viseme] : baseProfile;
  const next = rightFrame.viseme ? profiles[rightFrame.viseme] : baseProfile;
  if (leftIndex === rightIndex || rightFrame.timeMs <= leftFrame.timeMs) {
    return { profile: left, frameIndex: leftIndex, viseme: leftFrame.viseme ?? null };
  }
  const ratio = Math.max(0, Math.min(1,
    (timeMs - leftFrame.timeMs) / (rightFrame.timeMs - leftFrame.timeMs)));
  const mixed = {};
  for (const key of new Set([
    ...Object.keys(baseProfile), ...Object.keys(left), ...Object.keys(next)
  ])) {
    const neutral = baseProfile[key] ?? 0;
    const a = left[key] ?? neutral;
    const b = next[key] ?? neutral;
    mixed[key] = a * (1 - ratio) + b * ratio;
  }
  return { profile: mixed, frameIndex: leftIndex, viseme: leftFrame.viseme ?? null };
}

export function createDH56MorphTargetController({
  mesh,
  visemeProfiles,
  smoothingMs = 35
} = {}) {
  assertMesh(mesh);
  if (!finite(smoothingMs) || smoothingMs < 0 || smoothingMs > 1000) {
    throw new RangeError("DH56_SMOOTHING_INVALID");
  }
  const { controlled, base } = validateProfiles(visemeProfiles, mesh);
  const baseByName = Object.fromEntries(
    [...controlled].map(([index, name]) => [name, base.get(index)])
  );
  let frames = null;
  let durationMs = null;
  let lastTimeMs = null;
  let lastViseme = null;
  let active = false;

  function setTimeline(timeline) {
    const checked = validateTimeline(timeline);
    for (const frame of checked.frames) {
      if (frame.viseme && !Object.hasOwn(visemeProfiles, frame.viseme)) {
        throw new RangeError("DH56_VISEME_PROFILE_NOT_FOUND:" + frame.viseme);
      }
    }
    frames = checked.frames;
    durationMs = checked.durationMs;
    lastTimeMs = null;
    lastViseme = null;
    active = true;
    return { frameCount: frames.length, durationMs, active: true };
  }

  function updateAt(timeMs, deltaMs = 1000 / 60) {
    if (!active || !frames) throw new Error("DH56_TIMELINE_NOT_SET");
    if (!finite(timeMs) || timeMs < 0 || !finite(deltaMs) ||
        deltaMs < 0 || deltaMs > 1000) {
      throw new RangeError("DH56_CLOCK_INVALID");
    }
    const sample = sampleTimeline(frames, visemeProfiles, baseByName, timeMs, durationMs);
    lastViseme = sample.viseme;
    lastTimeMs = timeMs;
    const alpha = smoothingMs === 0 ? 1 : 1 - Math.exp(-deltaMs / smoothingMs);
    for (const [index, targetName] of controlled) {
      const target = sample.profile[targetName] ?? base.get(index);
      const current = finite(mesh.morphTargetInfluences[index])
        ? mesh.morphTargetInfluences[index]
        : base.get(index);
      mesh.morphTargetInfluences[index] = current + (target - current) * alpha;
    }
    return {
      timeMs, viseme: lastViseme, frameIndex: sample.frameIndex,
      controlledTargetCount: controlled.size
    };
  }

  function updateFromAudio(audioElement, deltaMs = 1000 / 60) {
    if (!audioElement || !finite(audioElement.currentTime) || audioElement.currentTime < 0) {
      throw new TypeError("DH56_AUDIO_CLOCK_REQUIRED");
    }
    return updateAt(audioElement.currentTime * 1000, deltaMs);
  }

  function reset({ immediate = true, deltaMs = 1000 / 60 } = {}) {
    if (typeof immediate !== "boolean" || !finite(deltaMs) ||
        deltaMs < 0 || deltaMs > 1000) {
      throw new RangeError("DH56_RESET_OPTIONS_INVALID");
    }
    const alpha = immediate || smoothingMs === 0
      ? 1
      : 1 - Math.exp(-deltaMs / smoothingMs);
    for (const [index] of controlled) {
      const current = finite(mesh.morphTargetInfluences[index])
        ? mesh.morphTargetInfluences[index]
        : base.get(index);
      mesh.morphTargetInfluences[index] = current + (base.get(index) - current) * alpha;
    }
    lastViseme = null;
    lastTimeMs = null;
    return { reset: true, active };
  }

  function clearTimeline() {
    reset({ immediate: true });
    frames = null;
    durationMs = null;
    active = false;
    return { cleared: true, active: false };
  }

  function getState() {
    return {
      active, durationMs, frameCount: frames?.length ?? 0,
      lastTimeMs, lastViseme,
      controlledTargets: [...controlled.values()],
      weights: Object.fromEntries(
        [...controlled].map(([index, name]) => [name, mesh.morphTargetInfluences[index]])
      )
    };
  }

  return { setTimeline, updateAt, updateFromAudio, reset, clearTimeline, getState };
}
