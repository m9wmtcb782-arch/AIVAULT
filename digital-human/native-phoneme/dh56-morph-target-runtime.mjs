/**
 * DH-56 CPU morph-target runtime.
 * Applies a DH-55 viseme timeline to caller-provided facial morph-target mesh(es).
 * No default viseme profiles or face rig are invented.
 */
const finite = Number.isFinite;
const MAX_PROFILES = 512;
const MAX_CONTROLLED_TARGETS = 256;
const MAX_INFLUENCES = 4096;
const MAX_FRAMES = 36000;
const MAX_DURATION_MS = 600000;

function normalizeMeshes(mesh, meshes) {
  const list = Array.isArray(meshes) ? meshes : mesh ? [mesh] : [];
  if (list.length === 0) throw new TypeError("DH56_MORPH_TARGET_MESH_REQUIRED");
  if (list.length > 128) throw new RangeError("DH56_MESH_LIMIT");
  const seen = new Set();
  for (const item of list) {
    if (!item || !item.morphTargetDictionary ||
        typeof item.morphTargetDictionary !== "object" ||
        Array.isArray(item.morphTargetDictionary) ||
        !Array.isArray(item.morphTargetInfluences) ||
        item.morphTargetInfluences.length > MAX_INFLUENCES) {
      throw new TypeError("DH56_MORPH_TARGET_MESH_REQUIRED");
    }
    if (seen.has(item)) throw new RangeError("DH56_DUPLICATE_MESH");
    seen.add(item);
  }
  return list;
}

function validateProfiles(profiles, meshes) {
  if (!profiles || typeof profiles !== "object" || Array.isArray(profiles)) {
    throw new TypeError("DH56_VISEME_PROFILES_REQUIRED");
  }
  const profileEntries = Object.entries(profiles);
  if (profileEntries.length === 0 || profileEntries.length > MAX_PROFILES) {
    throw new RangeError("DH56_VISEME_PROFILE_LIMIT");
  }
  const controlled = new Map();
  const aliases = new Map(meshes.map(item => [item, new Map()]));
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
      if (!finite(weight) || weight < 0 || weight > 1) {
        throw new RangeError("DH56_MORPH_WEIGHT_INVALID:" + targetName);
      }
      const bindings = controlled.get(targetName) ?? [];
      for (const item of meshes) {
        if (!Object.hasOwn(item.morphTargetDictionary, targetName)) continue;
        const index = item.morphTargetDictionary[targetName];
        if (!Number.isInteger(index) || index < 0 ||
            index >= item.morphTargetInfluences.length) {
          throw new RangeError("DH56_MORPH_TARGET_NOT_FOUND:" + targetName);
        }
        const aliasMap = aliases.get(item);
        const priorName = aliasMap.get(index);
        if (priorName !== undefined && priorName !== targetName) {
          throw new RangeError("DH56_MORPH_TARGET_INDEX_COLLISION");
        }
        aliasMap.set(index, targetName);
        if (!bindings.some(binding => binding.mesh === item)) {
          const base = item.morphTargetInfluences[index] ?? 0;
          if (!finite(base) || base < 0 || base > 1) {
            throw new RangeError("DH56_BASE_MORPH_WEIGHT_INVALID");
          }
          bindings.push({ mesh: item, index, base });
        }
      }
      if (bindings.length === 0) {
        throw new RangeError("DH56_MORPH_TARGET_NOT_FOUND:" + targetName);
      }
      controlled.set(targetName, bindings);
    }
  }
  if (controlled.size > MAX_CONTROLLED_TARGETS) {
    throw new RangeError("DH56_CONTROLLED_TARGET_LIMIT");
  }
  return controlled;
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

function sampleTimeline(frames, timeMs, durationMs) {
  if (timeMs >= durationMs) {
    return { leftViseme: null, rightViseme: null,
      frameIndex: frames.length - 1, viseme: null, ratio: 0 };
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
  if (leftIndex === rightIndex || rightFrame.timeMs <= leftFrame.timeMs) {
    return { leftViseme: leftFrame.viseme ?? null,
      rightViseme: leftFrame.viseme ?? null,
      frameIndex: leftIndex, viseme: leftFrame.viseme ?? null, ratio: 0 };
  }
  const ratio = Math.max(0, Math.min(1,
    (timeMs - leftFrame.timeMs) / (rightFrame.timeMs - leftFrame.timeMs)));
  return { leftViseme: leftFrame.viseme ?? null,
    rightViseme: rightFrame.viseme ?? null,
    frameIndex: leftIndex, viseme: leftFrame.viseme ?? null, ratio };
}

export function createDH56MorphTargetController({
  mesh,
  meshes,
  visemeProfiles,
  smoothingMs = 35
} = {}) {
  const targets = normalizeMeshes(mesh, meshes);
  if (!finite(smoothingMs) || smoothingMs < 0 || smoothingMs > 1000) {
    throw new RangeError("DH56_SMOOTHING_INVALID");
  }
  const controlled = validateProfiles(visemeProfiles, targets);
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
    return { frameCount: frames.length, durationMs, active: true, meshCount: targets.length };
  }

  function updateAt(timeMs, deltaMs = 1000 / 60) {
    if (!active || !frames) throw new Error("DH56_TIMELINE_NOT_SET");
    if (!finite(timeMs) || timeMs < 0 || !finite(deltaMs) ||
        deltaMs < 0 || deltaMs > 1000) {
      throw new RangeError("DH56_CLOCK_INVALID");
    }
    const sample = sampleTimeline(frames, timeMs, durationMs);
    lastViseme = sample.viseme;
    lastTimeMs = timeMs;
    const leftProfile = sample.leftViseme ? visemeProfiles[sample.leftViseme] : {};
    const rightProfile = sample.rightViseme ? visemeProfiles[sample.rightViseme] : {};
    const alpha = smoothingMs === 0 ? 1 : 1 - Math.exp(-deltaMs / smoothingMs);
    for (const [targetName, bindings] of controlled) {
      for (const binding of bindings) {
        const from = leftProfile[targetName] ?? binding.base;
        const to = rightProfile[targetName] ?? binding.base;
        const target = from + (to - from) * sample.ratio;
        const current = finite(binding.mesh.morphTargetInfluences[binding.index])
          ? binding.mesh.morphTargetInfluences[binding.index]
          : binding.base;
        binding.mesh.morphTargetInfluences[binding.index] =
          current + (target - current) * alpha;
      }
    }
    return {
      timeMs, viseme: lastViseme, frameIndex: sample.frameIndex,
      controlledTargetCount: controlled.size, meshCount: targets.length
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
    for (const bindings of controlled.values()) {
      for (const binding of bindings) {
        const current = finite(binding.mesh.morphTargetInfluences[binding.index])
          ? binding.mesh.morphTargetInfluences[binding.index]
          : binding.base;
        binding.mesh.morphTargetInfluences[binding.index] =
          current + (binding.base - current) * alpha;
      }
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
    const weights = {};
    for (const [name, bindings] of controlled) {
      const values = bindings.map(binding =>
        binding.mesh.morphTargetInfluences[binding.index]);
      weights[name] = values.length === 1 ? values[0] : values;
    }
    return {
      active, durationMs, frameCount: frames?.length ?? 0,
      lastTimeMs, lastViseme,
      controlledTargets: [...controlled.keys()],
      meshCount: targets.length,
      weights
    };
  }

  return { setTimeline, updateAt, updateFromAudio, reset, clearTimeline, getState };
}
