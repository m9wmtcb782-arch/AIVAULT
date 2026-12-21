/**
 * DH-56 CPU morph-target runtime.
 * Applies a DH-55 frame timeline to caller-provided facial morph targets.
 * Supports one mesh or multiple GLTF meshes with shared target names.
 * No default face rig or viseme profile is invented.
 */
const finite = Number.isFinite;
const MAX_FRAMES = 36000;
const MAX_DURATION_MS = 600000;

function normalizeMeshes({ mesh, meshes }) {
  const list = Array.isArray(meshes) ? meshes : mesh ? [mesh] : [];
  if (!list.length) throw new TypeError("DH56_MORPH_TARGET_MESH_REQUIRED");
  const seen = new Set();
  for (const item of list) {
    if (!item || !item.morphTargetDictionary ||
        typeof item.morphTargetDictionary !== "object" ||
        !Array.isArray(item.morphTargetInfluences)) {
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
  const controlled = new Map();
  const aliases = new Map(meshes.map(item => [item, new Map()]));
  for (const [viseme, profile] of Object.entries(profiles)) {
    if (!viseme || !profile || typeof profile !== "object" || Array.isArray(profile)) {
      throw new TypeError("DH56_VISEME_PROFILE_INVALID");
    }
    for (const [targetName, weight] of Object.entries(profile)) {
      if (!finite(weight) || weight < 0 || weight > 1) {
        throw new RangeError("DH56_MORPH_WEIGHT_INVALID:" + targetName);
      }
      const bindings = [];
      for (const item of meshes) {
        if (!Object.prototype.hasOwnProperty.call(item.morphTargetDictionary, targetName)) continue;
        const index = item.morphTargetDictionary[targetName];
        if (!Number.isInteger(index) || index < 0 || index >= item.morphTargetInfluences.length) {
          throw new RangeError("DH56_MORPH_TARGET_INDEX_INVALID:" + targetName);
        }
        if (!finite(item.morphTargetInfluences[index]) ||
            item.morphTargetInfluences[index] < 0 || item.morphTargetInfluences[index] > 1) {
          throw new RangeError("DH56_BASE_WEIGHT_INVALID:" + targetName);
        }
        const aliasMap = aliases.get(item);
        const existing = aliasMap.get(index);
        if (existing && existing !== targetName) {
          throw new RangeError("DH56_MORPH_TARGET_ALIAS:" + targetName);
        }
        aliasMap.set(index, targetName);
        bindings.push({ mesh: item, index, base: item.morphTargetInfluences[index] });
      }
      if (!bindings.length) throw new RangeError("DH56_MORPH_TARGET_NOT_FOUND:" + targetName);
      const existing = controlled.get(targetName);
      if (!existing) controlled.set(targetName, bindings);
    }
  }
  if (controlled.size === 0) throw new RangeError("DH56_EMPTY_VISEME_PROFILES");
  return controlled;
}

function validateTimeline(timeline, profiles) {
  if (!timeline || !Array.isArray(timeline.frames) || timeline.frames.length === 0) {
    throw new TypeError("DH56_TIMELINE_FRAMES_REQUIRED");
  }
  if (timeline.frames.length > MAX_FRAMES) throw new RangeError("DH56_FRAME_LIMIT_EXCEEDED");
  if (!finite(timeline.durationMs) || timeline.durationMs <= 0 ||
      timeline.durationMs > MAX_DURATION_MS) {
    throw new RangeError("DH56_DURATION_INVALID");
  }
  if (!Number.isInteger(timeline.frameRate) || timeline.frameRate < 24 || timeline.frameRate > 60) {
    throw new RangeError("DH56_FRAME_RATE_INVALID");
  }
  if (typeof timeline.sourceAudioSha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(timeline.sourceAudioSha256)) {
    throw new TypeError("DH56_SOURCE_AUDIO_SHA256_REQUIRED");
  }
  let previous = -Infinity;
  for (const frame of timeline.frames) {
    if (!frame || !finite(frame.timeMs) || frame.timeMs < 0 ||
        frame.timeMs <= previous || frame.timeMs >= timeline.durationMs) {
      throw new RangeError("DH56_TIMELINE_FRAME_ORDER_INVALID");
    }
    if (frame.viseme !== null && frame.viseme !== undefined) {
      if (typeof frame.viseme !== "string" || !Object.prototype.hasOwnProperty.call(profiles, frame.viseme)) {
        throw new RangeError("DH56_VISEME_PROFILE_NOT_FOUND");
      }
    }
    previous = frame.timeMs;
  }
  return timeline.frames;
}

function sampleTimeline(frames, timeMs) {
  let right = 0;
  while (right < frames.length && frames[right].timeMs <= timeMs) right++;
  const leftFrame = frames[Math.max(0, right - 1)];
  const rightFrame = frames[Math.min(frames.length - 1, right)];
  if (leftFrame === rightFrame || rightFrame.timeMs <= leftFrame.timeMs) {
    return { left: leftFrame.viseme ?? null, right: leftFrame.viseme ?? null, ratio: 0,
      frameIndex: Math.max(0, right - 1) };
  }
  const ratio = Math.max(0, Math.min(1,
    (timeMs - leftFrame.timeMs) / (rightFrame.timeMs - leftFrame.timeMs)));
  return { left: leftFrame.viseme ?? null, right: rightFrame.viseme ?? null, ratio,
    frameIndex: Math.max(0, right - 1) };
}

export function createDH56MorphTargetController({
  mesh, meshes, visemeProfiles, smoothingMs = 35
} = {}) {
  const targets = normalizeMeshes({ mesh, meshes });
  if (!finite(smoothingMs) || smoothingMs < 0 || smoothingMs > 1000) {
    throw new RangeError("DH56_SMOOTHING_INVALID");
  }
  const controlled = validateProfiles(visemeProfiles, targets);
  let frames = null;
  let lastTimeMs = null;
  let lastViseme = null;
  let active = false;

  function setTimeline(timeline) {
    frames = validateTimeline(timeline, visemeProfiles);
    lastTimeMs = null;
    lastViseme = null;
    active = true;
    return { frameCount: frames.length, active: true, sourceAudioSha256: timeline.sourceAudioSha256 };
  }

  function updateAt(timeMs, deltaMs = 1000 / 60) {
    if (!active || !frames) throw new Error("DH56_TIMELINE_NOT_SET");
    if (!finite(timeMs) || timeMs < 0 || !finite(deltaMs) || deltaMs < 0 || deltaMs > 1000) {
      throw new RangeError("DH56_CLOCK_INVALID");
    }
    const sample = sampleTimeline(frames, timeMs);
    lastViseme = sample.left;
    lastTimeMs = timeMs;
    const alpha = smoothingMs === 0 ? 1 : 1 - Math.exp(-deltaMs / smoothingMs);
    for (const [name, bindings] of controlled) {
      const leftProfile = sample.left ? visemeProfiles[sample.left] : {};
      const rightProfile = sample.right ? visemeProfiles[sample.right] : {};
      for (const binding of bindings) {
        const from = leftProfile[name] ?? binding.base;
        const to = rightProfile[name] ?? binding.base;
        const target = from + (to - from) * sample.ratio;
        const current = finite(binding.mesh.morphTargetInfluences[binding.index]) ?
          binding.mesh.morphTargetInfluences[binding.index] : binding.base;
        binding.mesh.morphTargetInfluences[binding.index] = current + (target - current) * alpha;
      }
    }
    return { timeMs, viseme: lastViseme, frameIndex: sample.frameIndex,
      controlledTargetCount: controlled.size, meshCount: targets.length };
  }

  function updateFromAudio(audioElement, deltaMs = 1000 / 60) {
    if (!audioElement || !finite(audioElement.currentTime) || audioElement.currentTime < 0) {
      throw new TypeError("DH56_AUDIO_CLOCK_REQUIRED");
    }
    return updateAt(audioElement.currentTime * 1000, deltaMs);
  }

  function reset() {
    for (const bindings of controlled.values()) {
      for (const binding of bindings) {
        binding.mesh.morphTargetInfluences[binding.index] = binding.base;
      }
    }
    lastViseme = null;
    lastTimeMs = null;
    active = false;
    return { reset: true, active: false };
  }

  function getState() {
    const weights = {};
    for (const [name, bindings] of controlled) {
      weights[name] = bindings.map(binding => binding.mesh.morphTargetInfluences[binding.index]);
    }
    return {
      active, lastTimeMs, lastViseme,
      controlledTargets: [...controlled.keys()],
      meshCount: targets.length,
      weights
    };
  }

  return { setTimeline, updateAt, updateFromAudio, reset, getState };
}
