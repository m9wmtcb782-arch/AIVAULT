/**
 * DH-56 CPU morph-target runtime.
 * Applies a DH-55 viseme timeline to a caller-provided morph-target mesh.
 * No default viseme profiles or face rig are invented.
 */
const finite = Number.isFinite;

function assertMesh(mesh) {
  if (!mesh || !mesh.morphTargetDictionary || !Array.isArray(mesh.morphTargetInfluences)) {
    throw new TypeError("DH56_MORPH_TARGET_MESH_REQUIRED");
  }
}

function validateProfiles(profiles, dictionary, influences) {
  if (!profiles || typeof profiles !== "object" || Array.isArray(profiles)) {
    throw new TypeError("DH56_VISEME_PROFILES_REQUIRED");
  }
  const controlled = new Map();
  for (const [viseme, profile] of Object.entries(profiles)) {
    if (!viseme || !profile || typeof profile !== "object" || Array.isArray(profile)) {
      throw new TypeError("DH56_VISEME_PROFILE_INVALID");
    }
    for (const [targetName, weight] of Object.entries(profile)) {
      const index = dictionary[targetName];
      if (!Number.isInteger(index) || index < 0 || index >= influences.length) {
        throw new RangeError("DH56_MORPH_TARGET_NOT_FOUND:" + targetName);
      }
      if (!finite(weight) || weight < 0 || weight > 1) {
        throw new RangeError("DH56_MORPH_WEIGHT_INVALID:" + targetName);
      }
      controlled.set(index, targetName);
    }
  }
  return controlled;
}

function validateTimeline(timeline) {
  if (!timeline || !Array.isArray(timeline.frames) || timeline.frames.length === 0) {
    throw new TypeError("DH56_TIMELINE_FRAMES_REQUIRED");
  }
  let previous = -Infinity;
  for (const frame of timeline.frames) {
    if (!frame || !finite(frame.timeMs) || frame.timeMs < 0 || frame.timeMs < previous) {
      throw new RangeError("DH56_TIMELINE_FRAME_ORDER_INVALID");
    }
    if (frame.viseme !== null && frame.viseme !== undefined && typeof frame.viseme !== "string") {
      throw new TypeError("DH56_TIMELINE_VISEME_INVALID");
    }
    previous = frame.timeMs;
  }
  return timeline.frames;
}

function frameProfile(frames, profiles, timeMs) {
  let right = 0;
  while (right < frames.length && frames[right].timeMs <= timeMs) right++;
  const leftFrame = frames[Math.max(0, right - 1)];
  const rightFrame = frames[Math.min(frames.length - 1, right)];
  const left = leftFrame.viseme ? profiles[leftFrame.viseme] ?? {} : {};
  const next = rightFrame.viseme ? profiles[rightFrame.viseme] ?? {} : {};
  if (leftFrame === rightFrame || rightFrame.timeMs <= leftFrame.timeMs) return left;
  const ratio = Math.max(0, Math.min(1, (timeMs - leftFrame.timeMs) / (rightFrame.timeMs - leftFrame.timeMs)));
  const mixed = {};
  for (const key of new Set([...Object.keys(left), ...Object.keys(next)])) {
    mixed[key] = (left[key] ?? 0) * (1 - ratio) + (next[key] ?? 0) * ratio;
  }
  return mixed;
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
  const controlled = validateProfiles(visemeProfiles, mesh.morphTargetDictionary, mesh.morphTargetInfluences);
  const base = new Map([...controlled.keys()].map(index => [index, mesh.morphTargetInfluences[index] ?? 0]));
  let frames = null;
  let lastTimeMs = null;
  let lastViseme = null;
  let active = false;

  function setTimeline(timeline) {
    frames = validateTimeline(timeline);
    lastTimeMs = null;
    lastViseme = null;
    active = true;
    return { frameCount: frames.length, active: true };
  }

  function updateAt(timeMs, deltaMs = 1000 / 60) {
    if (!active || !frames) throw new Error("DH56_TIMELINE_NOT_SET");
    if (!finite(timeMs) || timeMs < 0 || !finite(deltaMs) || deltaMs < 0 || deltaMs > 1000) {
      throw new RangeError("DH56_CLOCK_INVALID");
    }
    const sample = frameProfile(frames, visemeProfiles, timeMs);
    let frameIndex = 0;
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].timeMs <= timeMs) frameIndex = i;
      else break;
    }
    lastViseme = frames[frameIndex].viseme ?? null;
    const alpha = smoothingMs === 0 ? 1 : 1 - Math.exp(-deltaMs / smoothingMs);
    for (const [index] of controlled) {
      const target = sample[mesh.morphTargetDictionary && [...controlled.entries()].find(([i]) => i === index)?.[1]] ?? base.get(index);
      const current = finite(mesh.morphTargetInfluences[index]) ? mesh.morphTargetInfluences[index] : base.get(index);
      mesh.morphTargetInfluences[index] = current + (target - current) * alpha;
    }
    return { timeMs, viseme: lastViseme, frameIndex, controlledTargetCount: controlled.size };
  }

  function updateFromAudio(audioElement, deltaMs = 1000 / 60) {
    if (!audioElement || !finite(audioElement.currentTime)) {
      throw new TypeError("DH56_AUDIO_CLOCK_REQUIRED");
    }
    return updateAt(Math.max(0, audioElement.currentTime * 1000), deltaMs);
  }

  function reset({ immediate = true } = {}) {
    for (const [index] of controlled) {
      if (immediate || smoothingMs === 0) mesh.morphTargetInfluences[index] = base.get(index);
      else {
        const current = mesh.morphTargetInfluences[index] ?? base.get(index);
        mesh.morphTargetInfluences[index] = current + (base.get(index) - current) * 0.5;
      }
    }
    lastViseme = null;
    lastTimeMs = null;
    if (immediate) active = false;
    return { reset: true, active };
  }

  function getState() {
    return {
      active,
      lastTimeMs,
      lastViseme,
      controlledTargets: [...controlled.values()],
      weights: Object.fromEntries([...controlled].map(([index, name]) => [name, mesh.morphTargetInfluences[index]]))
    };
  }

  return { setTimeline, updateAt, updateFromAudio, reset, getState };
}
