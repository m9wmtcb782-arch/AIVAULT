/**
 * DH-56 CPU morph-target runtime.
 * Applies a DH-55 frame timeline to caller-provided facial morph targets.
 * No default face rig or viseme profile is invented.
 */
const finite = Number.isFinite;
const MAX_FRAMES = 36000;
const MAX_DURATION_MS = 600000;

function assertMesh(mesh) {
  if (!mesh || !mesh.morphTargetDictionary ||
      typeof mesh.morphTargetDictionary !== "object" ||
      !Array.isArray(mesh.morphTargetInfluences)) {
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
      if (!Object.prototype.hasOwnProperty.call(dictionary, targetName)) {
        throw new RangeError("DH56_MORPH_TARGET_NOT_FOUND:" + targetName);
      }
      const index = dictionary[targetName];
      if (!Number.isInteger(index) || index < 0 || index >= influences.length) {
        throw new RangeError("DH56_MORPH_TARGET_INDEX_INVALID:" + targetName);
      }
      if (!finite(weight) || weight < 0 || weight > 1) {
        throw new RangeError("DH56_MORPH_WEIGHT_INVALID:" + targetName);
      }
      if (!finite(influences[index]) || influences[index] < 0 || influences[index] > 1) {
        throw new RangeError("DH56_BASE_WEIGHT_INVALID:" + targetName);
      }
      const existing = controlled.get(index);
      if (existing && existing.name !== targetName) {
        throw new RangeError("DH56_MORPH_TARGET_ALIAS:" + targetName);
      }
      if (!existing) controlled.set(index, { name: targetName, base: influences[index] });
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

function frameProfile(frames, profiles, controlled, timeMs) {
  let right = 0;
  while (right < frames.length && frames[right].timeMs <= timeMs) right++;
  const leftFrame = frames[Math.max(0, right - 1)];
  const rightFrame = frames[Math.min(frames.length - 1, right)];
  const left = leftFrame.viseme ? profiles[leftFrame.viseme] : {};
  const next = rightFrame.viseme ? profiles[rightFrame.viseme] : {};
  if (leftFrame === rightFrame || rightFrame.timeMs <= leftFrame.timeMs) return left;
  const ratio = Math.max(0, Math.min(1,
    (timeMs - leftFrame.timeMs) / (rightFrame.timeMs - leftFrame.timeMs)));
  const mixed = {};
  for (const { name, base } of controlled.values()) {
    mixed[name] = (left[name] ?? base) * (1 - ratio) + (next[name] ?? base) * ratio;
  }
  return mixed;
}

export function createDH56MorphTargetController({
  mesh, visemeProfiles, smoothingMs = 35
} = {}) {
  assertMesh(mesh);
  if (!finite(smoothingMs) || smoothingMs < 0 || smoothingMs > 1000) {
    throw new RangeError("DH56_SMOOTHING_INVALID");
  }
  const controlled = validateProfiles(visemeProfiles, mesh.morphTargetDictionary, mesh.morphTargetInfluences);
  const base = new Map([...controlled].map(([index, value]) => [index, value.base]));
  let frames = null;
  let lastTimeMs = null;
  let lastViseme = null;
  let active = false;

  function setTimeline(timeline) {
    const nextFrames = validateTimeline(timeline, visemeProfiles);
    frames = nextFrames;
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
    const sample = frameProfile(frames, visemeProfiles, controlled, timeMs);
    let frameIndex = 0;
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].timeMs <= timeMs) frameIndex = i;
      else break;
    }
    lastViseme = frames[frameIndex].viseme ?? null;
    lastTimeMs = timeMs;
    const alpha = smoothingMs === 0 ? 1 : 1 - Math.exp(-deltaMs / smoothingMs);
    for (const [index, { name }] of controlled) {
      const target = sample[name] ?? base.get(index);
      const current = finite(mesh.morphTargetInfluences[index]) ?
        mesh.morphTargetInfluences[index] : base.get(index);
      mesh.morphTargetInfluences[index] = current + (target - current) * alpha;
    }
    return { timeMs, viseme: lastViseme, frameIndex, controlledTargetCount: controlled.size };
  }

  function updateFromAudio(audioElement, deltaMs = 1000 / 60) {
    if (!audioElement || !finite(audioElement.currentTime) || audioElement.currentTime < 0) {
      throw new TypeError("DH56_AUDIO_CLOCK_REQUIRED");
    }
    return updateAt(audioElement.currentTime * 1000, deltaMs);
  }

  function reset() {
    for (const [index] of controlled) mesh.morphTargetInfluences[index] = base.get(index);
    lastViseme = null;
    lastTimeMs = null;
    active = false;
    return { reset: true, active: false };
  }

  function getState() {
    return {
      active, lastTimeMs, lastViseme,
      controlledTargets: [...controlled.values()].map(value => value.name),
      weights: Object.fromEntries([...controlled].map(([index, value]) =>
        [value.name, mesh.morphTargetInfluences[index]]))
    };
  }

  return { setTimeline, updateAt, updateFromAudio, reset, getState };
}
