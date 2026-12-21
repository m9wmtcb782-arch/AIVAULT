/**
 * DH-60 — caller-mapped phoneme-to-viseme coarticulation timeline.
 * Generates overlapping, smooth control envelopes around phone boundaries.
 * It does not infer phonemes, invent viseme mappings, or deform a mesh.
 */
const finite = Number.isFinite;
const MAX_DURATION_MS = 600000;
const MAX_FRAMES = 36000;
const MAX_SEGMENTS = 50000;
const MAX_CONTROLS = 128;
const MAX_VISEMES = 512;
const MAX_ACTIVE = 64;
function fail(code, Type = TypeError) { throw new Type(code); }
const smoothstep = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

function validate(input) {
  const {
    phonemeTimeline, rig, visemeControls,
    frameRate = phonemeTimeline?.frameRate ?? 30,
    anticipationMs = 70, releaseMs = 90
  } = input ?? {};
  if (!phonemeTimeline || !Array.isArray(phonemeTimeline.phonemes) ||
      phonemeTimeline.phonemes.length > MAX_SEGMENTS) fail("DH60_PHONEME_TIMELINE_REQUIRED");
  if (!finite(phonemeTimeline.durationMs) || phonemeTimeline.durationMs <= 0 ||
      phonemeTimeline.durationMs > MAX_DURATION_MS) fail("DH60_DURATION_INVALID", RangeError);
  if (typeof phonemeTimeline.sourceAudioSha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(phonemeTimeline.sourceAudioSha256)) fail("DH60_SOURCE_AUDIO_SHA256_REQUIRED");
  if (!Number.isInteger(frameRate) || frameRate < 24 || frameRate > 60) fail("DH60_FRAME_RATE_INVALID", RangeError);
  if (Math.ceil(phonemeTimeline.durationMs * frameRate / 1000) > MAX_FRAMES) fail("DH60_FRAME_LIMIT_EXCEEDED", RangeError);
  if (!finite(anticipationMs) || anticipationMs < 0 || anticipationMs > 250 ||
      !finite(releaseMs) || releaseMs < 0 || releaseMs > 250) fail("DH60_TRANSITION_WINDOW_INVALID", RangeError);
  if (!rig || !Array.isArray(rig.controls) || !rig.controls.length || rig.controls.length > MAX_CONTROLS) {
    fail("DH60_RIG_CONTROLS_REQUIRED");
  }
  if (!visemeControls || typeof visemeControls !== "object" || Array.isArray(visemeControls) ||
      Object.keys(visemeControls).length > MAX_VISEMES) fail("DH60_VISEME_CONTROLS_REQUIRED");

  const controls = new Map();
  for (const item of rig.controls) {
    if (!item || typeof item.name !== "string" || !item.name.trim() || controls.has(item.name)) {
      fail("DH60_CONTROL_NAME_INVALID");
    }
    const min = item.min ?? 0, max = item.max ?? 1, neutral = item.neutral ?? 0;
    if (![min, max, neutral].every(finite) || min >= max || neutral < min || neutral > max) {
      fail("DH60_CONTROL_RANGE_INVALID", RangeError);
    }
    controls.set(item.name, { min, max, neutral });
  }
  for (const [viseme, weights] of Object.entries(visemeControls)) {
    if (!viseme.trim() || !weights || typeof weights !== "object" || Array.isArray(weights)) {
      fail("DH60_VISEME_MAPPING_INVALID");
    }
    for (const [name, value] of Object.entries(weights)) {
      const spec = controls.get(name);
      if (!spec || !finite(value) || value < spec.min || value > spec.max) {
        fail("DH60_VISEME_WEIGHT_INVALID", RangeError);
      }
    }
  }

  let previousStart = -Infinity, previousEnd = 0;
  const segments = phonemeTimeline.phonemes.map((segment, index) => {
    if (!segment || !finite(segment.startMs) || !finite(segment.endMs) ||
        segment.startMs < 0 || segment.endMs <= segment.startMs ||
        segment.endMs > phonemeTimeline.durationMs ||
        segment.startMs < previousStart || segment.startMs < previousEnd - 0.001) {
      fail("DH60_PHONE_SEGMENT_RANGE_INVALID", RangeError);
    }
    previousStart = segment.startMs;
    previousEnd = segment.endMs;
    const resolved = segment.status === "resolved" && segment.mappingStatus === "mapped" &&
      typeof segment.viseme === "string" && Object.prototype.hasOwnProperty.call(visemeControls, segment.viseme);
    return {
      index, startMs: segment.startMs, endMs: segment.endMs,
      phone: typeof segment.phone === "string" ? segment.phone : null,
      viseme: resolved ? segment.viseme : null,
      mapped: resolved,
      onsetMs: Math.max(0, segment.startMs - anticipationMs),
      offsetMs: Math.min(phonemeTimeline.durationMs, segment.endMs + releaseMs)
    };
  });
  return { phonemeTimeline, controls, visemeControls, frameRate, anticipationMs, releaseMs, segments };
}

function envelope(segment, timeMs, anticipationMs, releaseMs) {
  let attack = 1, decay = 1;
  if (anticipationMs > 0 && timeMs < segment.startMs) {
    attack = smoothstep((timeMs - segment.onsetMs) / anticipationMs);
  }
  if (releaseMs > 0 && timeMs > segment.endMs) {
    decay = 1 - smoothstep((timeMs - segment.endMs) / releaseMs);
  }
  return Math.min(1, Math.max(0, attack * decay));
}

export function createDH60VisemeCoarticulationTimeline(input) {
  const cfg = validate(input ?? {});
  const { phonemeTimeline, controls, visemeControls, frameRate, anticipationMs, releaseMs, segments } = cfg;
  const controlList = [...controls.entries()];
  const frames = [];
  const active = new Set();
  let nextSegment = 0;
  const stepMs = 1000 / frameRate;
  const frameCount = Math.ceil(phonemeTimeline.durationMs * frameRate / 1000);

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
    const timeMs = frameIndex * stepMs;
    while (nextSegment < segments.length && segments[nextSegment].onsetMs <= timeMs) {
      if (segments[nextSegment].mapped && segments[nextSegment].offsetMs > timeMs) active.add(nextSegment);
      nextSegment++;
    }
    for (const index of active) if (segments[index].offsetMs <= timeMs) active.delete(index);
    if (active.size > MAX_ACTIVE) fail("DH60_ACTIVE_TRANSITION_LIMIT_EXCEEDED", RangeError);

    const contributions = [];
    let total = 0;
    for (const index of active) {
      const segment = segments[index];
      const weight = envelope(segment, timeMs, anticipationMs, releaseMs);
      if (weight > 0) { contributions.push({ segment, weight }); total += weight; }
    }
    const scale = total > 1 ? 1 / total : 1;
    const neutralWeight = Math.max(0, 1 - total);
    const output = {};
    for (const [name, spec] of controlList) {
      let value = spec.neutral * neutralWeight;
      for (const contribution of contributions) {
        value += (visemeControls[contribution.segment.viseme][name] ?? spec.neutral) *
          contribution.weight * scale;
      }
      output[name] = Number(Math.min(spec.max, Math.max(spec.min, value)).toFixed(6));
    }
    contributions.sort((a,b) => b.weight - a.weight || a.segment.index - b.segment.index);
    const dominant = contributions[0] ?? null;
    frames.push({
      frameIndex,
      timeMs: Number(timeMs.toFixed(3)),
      viseme: dominant?.segment.viseme ?? null,
      phone: dominant?.segment.phone ?? null,
      visemeStatus: dominant ? "mapped" : "neutral",
      activeVisemes: contributions.map(item => ({
        phone: item.segment.phone,
        viseme: item.segment.viseme,
        weight: Number((item.weight * scale).toFixed(6))
      })),
      controls: output
    });
  }

  return {
    schemaVersion: "1.0.0",
    method: "DH60_SMOOTH_PHONEME_VISEME_COARTICULATION",
    sourceAudioSha256: phonemeTimeline.sourceAudioSha256,
    durationMs: phonemeTimeline.durationMs,
    frameRate,
    frameDurationMs: Number(stepMs.toFixed(4)),
    frameCount: frames.length,
    anticipationMs,
    releaseMs,
    frames,
    summary: {
      mappedPhoneSegments: segments.filter(x => x.mapped).length,
      unresolvedOrUnmappedSegments: segments.filter(x => !x.mapped).length,
      framesWithActiveViseme: frames.filter(x => x.activeVisemes.length > 0).length,
      transitionFrames: frames.filter(x => x.activeVisemes.length > 1).length
    },
    inferencePerformed: false,
    meshDeformed: false,
    limitations: [
      "Phone boundaries and viseme controls are caller-supplied; no recognition or alignment is performed.",
      "Anticipation and release windows are deterministic heuristics, not learned coarticulation.",
      "This produces control frames only; DH-57 or a host renderer must apply them to a real rig."
    ]
  };
}
