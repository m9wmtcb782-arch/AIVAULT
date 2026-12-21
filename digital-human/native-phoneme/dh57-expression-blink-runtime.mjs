/**
 * DH-57 CPU expression and blink runtime.
 * Explicitly applies caller-authored expression keyframes and blink events.
 * It does not infer emotions from speech or invent a face rig.
 */
const finite = Number.isFinite;

function requireMesh(mesh) {
  if (!mesh || !mesh.morphTargetDictionary || !Array.isArray(mesh.morphTargetInfluences)) {
    throw new TypeError("DH57_MORPH_TARGET_MESH_REQUIRED");
  }
}

function resolveTargets(map, mesh, prefix) {
  if (!map || typeof map !== "object" || Array.isArray(map)) {
    throw new TypeError(prefix + "_MAP_REQUIRED");
  }
  const result = new Map();
  for (const [name, weight] of Object.entries(map)) {
    const index = mesh.morphTargetDictionary[name];
    if (!Number.isInteger(index) || index < 0 || index >= mesh.morphTargetInfluences.length) {
      throw new RangeError(prefix + "_TARGET_NOT_FOUND:" + name);
    }
    if (!finite(weight) || weight < 0 || weight > 1) {
      throw new RangeError(prefix + "_WEIGHT_INVALID:" + name);
    }
    result.set(index, { name, weight });
  }
  return result;
}

function validateFrames(frames, profiles) {
  if (!Array.isArray(frames) || frames.length === 0) throw new TypeError("DH57_EXPRESSION_FRAMES_REQUIRED");
  let previous = -Infinity;
  for (const frame of frames) {
    if (!frame || !finite(frame.timeMs) || frame.timeMs < 0 || frame.timeMs < previous) {
      throw new RangeError("DH57_EXPRESSION_FRAME_ORDER_INVALID");
    }
    if (typeof frame.expression !== "string" || !Object.hasOwn(profiles, frame.expression)) {
      throw new RangeError("DH57_EXPRESSION_PROFILE_UNKNOWN");
    }
    previous = frame.timeMs;
  }
  return frames;
}

function validateBlinks(events, durationMs) {
  if (!Array.isArray(events)) throw new TypeError("DH57_BLINK_EVENTS_REQUIRED");
  let previousStart = -Infinity;
  return events.map(event => {
    if (!event || !finite(event.startMs) || !finite(event.durationMs) ||
        event.startMs < 0 || event.durationMs <= 0 || event.startMs < previousStart ||
        (durationMs !== undefined && event.startMs + event.durationMs > durationMs)) {
      throw new RangeError("DH57_BLINK_EVENT_INVALID");
    }
    previousStart = event.startMs;
    return { startMs: event.startMs, durationMs: event.durationMs };
  });
}

function sampleExpression(frames, profiles, timeMs) {
  let right = 0;
  while (right < frames.length && frames[right].timeMs <= timeMs) right++;
  const leftFrame = frames[Math.max(0, right - 1)];
  const rightFrame = frames[Math.min(frames.length - 1, right)];
  const left = profiles[leftFrame.expression];
  const next = profiles[rightFrame.expression];
  if (leftFrame === rightFrame || rightFrame.timeMs <= leftFrame.timeMs) return left;
  const t = Math.max(0, Math.min(1, (timeMs - leftFrame.timeMs) / (rightFrame.timeMs - leftFrame.timeMs)));
  const out = {};
  for (const key of new Set([...Object.keys(left), ...Object.keys(next)])) {
    out[key] = (left[key] ?? 0) * (1 - t) + (next[key] ?? 0) * t;
  }
  return out;
}

function blinkEnvelope(timeMs, events) {
  let weight = 0;
  for (const event of events) {
    const t = (timeMs - event.startMs) / event.durationMs;
    if (t < 0 || t > 1) continue;
    // Smooth close/open pulse: zero at endpoints, one at the midpoint.
    const pulse = Math.sin(Math.PI * t) ** 2;
    if (pulse > weight) weight = pulse;
  }
  return weight;
}

export function createDH57ExpressionBlinkController({
  mesh,
  expressionProfiles,
  expressionTargets,
  blinkTargets,
  smoothingMs = 45
} = {}) {
  requireMesh(mesh);
  if (!expressionProfiles || typeof expressionProfiles !== "object" || Array.isArray(expressionProfiles)) {
    throw new TypeError("DH57_EXPRESSION_PROFILES_REQUIRED");
  }
  if (!finite(smoothingMs) || smoothingMs < 0 || smoothingMs > 1000) {
    throw new RangeError("DH57_SMOOTHING_INVALID");
  }
  const expressionTargetMap = resolveTargets(expressionTargets, mesh, "DH57_EXPRESSION");
  const blinkTargetMap = resolveTargets(blinkTargets, mesh, "DH57_BLINK");
  for (const index of blinkTargetMap.keys()) {
    if (expressionTargetMap.has(index)) throw new Error("DH57_TARGET_OWNERSHIP_OVERLAP");
  }
  const profileCopy = {};
  for (const [profileName, profile] of Object.entries(expressionProfiles)) {
    if (!profileName || !profile || typeof profile !== "object" || Array.isArray(profile)) {
      throw new TypeError("DH57_EXPRESSION_PROFILE_INVALID");
    }
    const normalized = {};
    for (const [targetName, weight] of Object.entries(profile)) {
      const index = mesh.morphTargetDictionary[targetName];
      if (!expressionTargetMap.has(index)) throw new RangeError("DH57_PROFILE_TARGET_NOT_OWNED:" + targetName);
      if (!finite(weight) || weight < 0 || weight > 1) throw new RangeError("DH57_PROFILE_WEIGHT_INVALID:" + targetName);
      normalized[targetName] = weight;
    }
    profileCopy[profileName] = normalized;
  }
  const neutral = new Map([...expressionTargetMap.keys(), ...blinkTargetMap.keys()]
    .map(index => [index, mesh.morphTargetInfluences[index] ?? 0]));
  let frames = null;
  let blinks = [];
  let active = false;
  let lastTimeMs = null;
  let lastExpression = null;

  function setTimeline({ expressionFrames, blinkEvents = [], durationMs } = {}) {
    frames = validateFrames(expressionFrames, profileCopy);
    blinks = validateBlinks(blinkEvents, durationMs);
    active = true;
    lastTimeMs = null;
    lastExpression = null;
    return { expressionFrameCount: frames.length, blinkEventCount: blinks.length, active };
  }

  function updateAt(timeMs, deltaMs = 1000 / 60) {
    if (!active || !frames) throw new Error("DH57_TIMELINE_NOT_SET");
    if (!finite(timeMs) || timeMs < 0 || !finite(deltaMs) || deltaMs < 0 || deltaMs > 1000) {
      throw new RangeError("DH57_CLOCK_INVALID");
    }
    const sampled = sampleExpression(frames, profileCopy, timeMs);
    let frameIndex = 0;
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].timeMs <= timeMs) frameIndex = i;
      else break;
    }
    lastExpression = frames[frameIndex].expression;
    lastTimeMs = timeMs;
    const blink = blinkEnvelope(timeMs, blinks);
    const alpha = smoothingMs === 0 ? 1 : 1 - Math.exp(-deltaMs / smoothingMs);
    for (const [index, { name }] of expressionTargetMap) {
      const target = sampled[name] ?? neutral.get(index);
      const current = finite(mesh.morphTargetInfluences[index]) ? mesh.morphTargetInfluences[index] : neutral.get(index);
      mesh.morphTargetInfluences[index] = current + (target - current) * alpha;
    }
    for (const [index, { name, weight }] of blinkTargetMap) {
      const target = neutral.get(index) + (weight - neutral.get(index)) * blink;
      const current = finite(mesh.morphTargetInfluences[index]) ? mesh.morphTargetInfluences[index] : neutral.get(index);
      mesh.morphTargetInfluences[index] = current + (target - current) * alpha;
    }
    return { timeMs, expression: lastExpression, blinkWeight: blink, frameIndex };
  }

  function updateFromAudio(audioElement, deltaMs = 1000 / 60) {
    if (!audioElement || !finite(audioElement.currentTime)) throw new TypeError("DH57_AUDIO_CLOCK_REQUIRED");
    return updateAt(Math.max(0, audioElement.currentTime * 1000), deltaMs);
  }

  function reset() {
    for (const [index] of [...expressionTargetMap, ...blinkTargetMap]) mesh.morphTargetInfluences[index] = neutral.get(index);
    active = false;
    lastTimeMs = null;
    lastExpression = null;
    frames = null;
    blinks = [];
    return { reset: true, active };
  }

  return { setTimeline, updateAt, updateFromAudio, reset, getState: () => ({
    active, lastTimeMs, lastExpression,
    expressionTargets: [...expressionTargetMap.values()].map(x => x.name),
    blinkTargets: [...blinkTargetMap.values()].map(x => x.name)
  }) };
}
