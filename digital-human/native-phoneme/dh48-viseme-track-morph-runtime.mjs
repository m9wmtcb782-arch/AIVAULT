/**
 * DH-48 track runtime — Native CPU viseme-track to facial morph-target runtime.
 * Consumes DH-48 multi-channel visemeTracks and caller-supplied blendshape profiles.
 * This is deliberately separate from DH-56's categorical frame timeline API.
 */
const finite = Number.isFinite;
const MAX_TRACKS = 64;
const MAX_KEYFRAMES_PER_TRACK = 36000;
const MAX_TOTAL_KEYFRAMES = 500000;
const MAX_TARGETS = 256;
const MAX_INFLUENCES = 4096;
const MAX_DURATION_SECONDS = 600;

function fail(code, detail = "") {
  const error = new TypeError(detail ? code + ":" + detail : code);
  error.code = code;
  throw error;
}

function validateMesh(mesh) {
  if (!mesh || !mesh.morphTargetDictionary ||
      typeof mesh.morphTargetDictionary !== "object" ||
      Array.isArray(mesh.morphTargetDictionary) ||
      !Array.isArray(mesh.morphTargetInfluences) ||
      mesh.morphTargetInfluences.length > MAX_INFLUENCES) {
    fail("DH48_RUNTIME_MORPH_TARGET_MESH_REQUIRED");
  }
}

function validateProfiles(mesh, profiles) {
  if (!profiles || typeof profiles !== "object" || Array.isArray(profiles)) {
    fail("DH48_RUNTIME_VISEME_PROFILES_REQUIRED");
  }
  const entries = Object.entries(profiles);
  if (!entries.length || entries.length > MAX_TRACKS) fail("DH48_RUNTIME_PROFILE_COUNT_INVALID");
  const targets = new Map();
  const indices = new Map();
  for (const [channel, profile] of entries) {
    if (!channel.trim() || !profile || typeof profile !== "object" || Array.isArray(profile)) {
      fail("DH48_RUNTIME_PROFILE_INVALID");
    }
    const profileEntries = Object.entries(profile);
    if (!profileEntries.length) fail("DH48_RUNTIME_PROFILE_EMPTY", channel);
    for (const [name, weight] of profileEntries) {
      if (!Object.hasOwn(mesh.morphTargetDictionary, name)) fail("DH48_RUNTIME_TARGET_NOT_FOUND", name);
      const index = mesh.morphTargetDictionary[name];
      if (!Number.isInteger(index) || index < 0 || index >= mesh.morphTargetInfluences.length) {
        fail("DH48_RUNTIME_TARGET_INDEX_INVALID", name);
      }
      if (!finite(weight) || weight < 0 || weight > 1) fail("DH48_RUNTIME_PROFILE_WEIGHT_INVALID", name);
      const prior = indices.get(index);
      if (prior !== undefined && prior !== name) fail("DH48_RUNTIME_TARGET_INDEX_COLLISION", name);
      indices.set(index, name);
      targets.set(name, { index, weight });
    }
  }
  if (!targets.size || targets.size > MAX_TARGETS) fail("DH48_RUNTIME_TARGET_COUNT_INVALID");
  const neutral = new Map();
  for (const {index} of targets.values()) {
    const value = mesh.morphTargetInfluences[index] ?? 0;
    if (!finite(value) || value < 0 || value > 1) fail("DH48_RUNTIME_NEUTRAL_WEIGHT_INVALID");
    neutral.set(index, value);
  }
  return { targets, neutral };
}

function validateTimeline(timeline, profiles) {
  if (timeline?.schema !== "aivault.dh48.native-viseme-timeline.v1") {
    fail("DH48_RUNTIME_DH48_TIMELINE_REQUIRED");
  }
  if (typeof timeline.sourceAudioSha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(timeline.sourceAudioSha256)) fail("DH48_RUNTIME_SOURCE_HASH_REQUIRED");
  if (!finite(timeline.durationSeconds) || timeline.durationSeconds <= 0 ||
      timeline.durationSeconds > MAX_DURATION_SECONDS) fail("DH48_RUNTIME_DURATION_INVALID");
  if (!Array.isArray(timeline.visemeTracks) ||
      timeline.visemeTracks.length > MAX_TRACKS) fail("DH48_RUNTIME_TRACKS_INVALID");
  const channels = new Set();
  let total = 0;
  for (const track of timeline.visemeTracks) {
    if (!track || typeof track.channel !== "string" || !track.channel.trim() ||
        channels.has(track.channel)) fail("DH48_RUNTIME_TRACK_CHANNEL_INVALID");
    channels.add(track.channel);
    if (!Object.hasOwn(profiles, track.channel)) fail("DH48_RUNTIME_CHANNEL_PROFILE_MISSING", track.channel);
    if (!Array.isArray(track.keyframes) || track.keyframes.length < 2 ||
        track.keyframes.length > MAX_KEYFRAMES_PER_TRACK) fail("DH48_RUNTIME_KEYFRAMES_INVALID", track.channel);
    total += track.keyframes.length;
    let previous = -Infinity;
    for (const frame of track.keyframes) {
      if (!frame || !finite(frame.time) || frame.time < 0 ||
          frame.time > timeline.durationSeconds || frame.time <= previous ||
          !finite(frame.weight) || frame.weight < 0 || frame.weight > 1) {
        fail("DH48_RUNTIME_KEYFRAME_INVALID", track.channel);
      }
      previous = frame.time;
    }
    if (track.keyframes[0].time !== 0 ||
        Math.abs(track.keyframes.at(-1).time - timeline.durationSeconds) > 1e-9) {
      fail("DH48_RUNTIME_TRACK_DURATION_MISMATCH", track.channel);
    }
  }
  if (total > MAX_TOTAL_KEYFRAMES) fail("DH48_RUNTIME_TOTAL_KEYFRAME_LIMIT");
  return timeline.visemeTracks;
}

function sampleTrack(keyframes, timeSeconds) {
  let lo = 0, hi = keyframes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keyframes[mid].time <= timeSeconds) lo = mid + 1;
    else hi = mid;
  }
  const leftIndex = Math.max(0, lo - 1);
  const rightIndex = Math.min(keyframes.length - 1, lo);
  const left = keyframes[leftIndex], right = keyframes[rightIndex];
  if (leftIndex === rightIndex || right.time <= left.time) return left.weight;
  const ratio = Math.max(0, Math.min(1, (timeSeconds - left.time) / (right.time - left.time)));
  return left.weight + (right.weight - left.weight) * ratio;
}

export function createDH48VisemeTrackMorphController({
  mesh, visemeProfiles, smoothingMs = 35, aggregation = "max"
} = {}) {
  validateMesh(mesh);
  if (!finite(smoothingMs) || smoothingMs < 0 || smoothingMs > 1000) fail("DH48_RUNTIME_SMOOTHING_INVALID");
  if (!["max", "sum-clamped"].includes(aggregation)) fail("DH48_RUNTIME_AGGREGATION_INVALID");
  const normalizedProfiles = Object.fromEntries(Object.entries(visemeProfiles ?? {}).map(([channel, profile]) =>
    [channel, Object.freeze({...profile})]));
  const {targets, neutral} = validateProfiles(mesh, normalizedProfiles);
  let tracks = null, durationSeconds = null, sourceAudioSha256 = null;
  let lastTimeMs = null, active = false;

  function setTimeline(timeline) {
    const nextTracks = validateTimeline(timeline, normalizedProfiles);
    tracks = nextTracks.map(track => Object.freeze({
      channel: track.channel,
      keyframes: Object.freeze(track.keyframes.map(frame => Object.freeze({time:frame.time,weight:frame.weight})))
    }));
    durationSeconds = timeline.durationSeconds;
    sourceAudioSha256 = timeline.sourceAudioSha256.toLowerCase();
    lastTimeMs = null;
    active = true;
    return {active, trackCount:tracks.length, durationMs:durationSeconds * 1000, sourceAudioSha256};
  }

  function updateAt(timeMs, deltaMs = 1000 / 60) {
    if (!active || !tracks) fail("DH48_RUNTIME_TIMELINE_NOT_SET");
    if (!finite(timeMs) || timeMs < 0 || !finite(deltaMs) || deltaMs < 0 || deltaMs > 1000) {
      fail("DH48_RUNTIME_CLOCK_INVALID");
    }
    const timeSeconds = Math.min(timeMs / 1000, durationSeconds);
    const desired = new Map([...neutral].map(([index, value]) => [index, value]));
    for (const track of tracks) {
      const activity = sampleTrack(track.keyframes, timeSeconds);
      if (activity <= 0) continue;
      for (const [name, profileWeight] of Object.entries(normalizedProfiles[track.channel])) {
        const index = targets.get(name).index;
        const contribution = activity * profileWeight;
        if (aggregation === "max") desired.set(index, Math.max(desired.get(index), contribution));
        else desired.set(index, Math.min(1, desired.get(index) + contribution));
      }
    }
    const alpha = smoothingMs === 0 ? 1 : 1 - Math.exp(-deltaMs / smoothingMs);
    for (const [index, target] of desired) {
      const current = finite(mesh.morphTargetInfluences[index])
        ? mesh.morphTargetInfluences[index] : neutral.get(index);
      mesh.morphTargetInfluences[index] = current + (target - current) * alpha;
    }
    lastTimeMs = timeMs;
    return {timeMs, timeSeconds, activeTrackCount:tracks.length, controlledTargetCount:targets.size};
  }

  function updateFromAudio(audioElement, deltaMs = 1000 / 60) {
    if (!audioElement || !finite(audioElement.currentTime) || audioElement.currentTime < 0) {
      fail("DH48_RUNTIME_AUDIO_CLOCK_REQUIRED");
    }
    return updateAt(audioElement.currentTime * 1000, deltaMs);
  }

  function reset() {
    for (const [index, value] of neutral) mesh.morphTargetInfluences[index] = value;
    lastTimeMs = null;
    return {reset:true, active};
  }

  function clearTimeline() {
    reset();
    tracks = null; durationSeconds = null; sourceAudioSha256 = null; active = false;
    return {cleared:true, active:false};
  }

  function getState() {
    return {active, durationSeconds, sourceAudioSha256, lastTimeMs,
      controlledTargets:[...targets.keys()],
      weights:Object.fromEntries([...targets].map(([name,{index}])=>[name,mesh.morphTargetInfluences[index]]))};
  }

  return {setTimeline, updateAt, updateFromAudio, reset, clearTimeline, getState};
}
