import {
  AIVAULT_FACE_CHANNELS,
  createHumanAnimationClip
} from "../animation-core.mjs";

const finite = Number.isFinite;
const EVENT_TYPES = new Set(["breath", "sustain", "melisma", "vibrato", "pitch_turn", "accent"]);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Compile explicit, human-reviewed performance cues into DH-18 face channels.
 * No cue-to-expression mapping is guessed: each cue must name its face channel.
 */
export function compilePerformanceExpressionTracks(input, {
  sampleRateHz = 30,
  attackMs = 45,
  releaseMs = 70,
  maxEvents = 5000
} = {}) {
  assert(input?.schemaVersion === "1.0.0" &&
    input.method === "DH56_REVIEWED_VOWEL_SUSTAIN_TIMELINE", "DH56_TIMELINE_REQUIRED");
  assert(typeof input.sourceAudioSha256 === "string" &&
    /^[a-f0-9]{64}$/i.test(input.sourceAudioSha256), "SOURCE_AUDIO_HASH_REQUIRED");
  assert(finite(input.durationMs) && input.durationMs > 0 && input.durationMs <= 600000,
    "DURATION_MS_INVALID");
  assert(Array.isArray(input.performanceCues) && input.performanceCues.length <= maxEvents,
    "PERFORMANCE_CUES_INVALID");
  assert(Number.isInteger(sampleRateHz) && sampleRateHz >= 12 && sampleRateHz <= 60,
    "SAMPLE_RATE_HZ_INVALID");
  assert(finite(attackMs) && attackMs >= 0 && attackMs <= 500 &&
    finite(releaseMs) && releaseMs >= 0 && releaseMs <= 500, "ENVELOPE_CONFIG_INVALID");
  assert(Number.isInteger(maxEvents) && maxEvents >= 1 && maxEvents <= 5000,
    "MAX_EVENTS_INVALID");

  const baseClip = input.baseClip ?? null;
  if (baseClip) {
    assert(baseClip.version === "aivault-human-animation-v1" &&
      finite(baseClip.durationSeconds) &&
      Math.abs(baseClip.durationSeconds * 1000 - input.durationMs) < 0.001,
      "BASE_CLIP_DURATION_MISMATCH");
    const baseHash = baseClip.metadata?.sourceAudioSha256;
    assert(!baseHash || baseHash === input.sourceAudioSha256, "BASE_CLIP_AUDIO_HASH_MISMATCH");
  }

  const cues = input.performanceCues.map((cue, index) => {
    assert(cue && EVENT_TYPES.has(cue.eventType), "EVENT_TYPE_INVALID:" + index);
    assert(cue.reviewStatus === "human_reviewed" && cue.accepted === true,
      "PERFORMANCE_CUE_NOT_REVIEWED:" + index);
    assert(typeof cue.reviewerId === "string" && cue.reviewerId.trim() &&
      validDate(cue.reviewedOn), "REVIEW_PROVENANCE_INVALID:" + index);
    assert(AIVAULT_FACE_CHANNELS.includes(cue.faceChannel), "FACE_CHANNEL_INVALID:" + index);
    assert(finite(cue.startMs) && finite(cue.endMs) &&
      cue.startMs >= 0 && cue.endMs > cue.startMs && cue.endMs <= input.durationMs,
      "CUE_INTERVAL_INVALID:" + index);
    assert(finite(cue.intensity) && cue.intensity > 0 && cue.intensity <= 1,
      "CUE_INTENSITY_INVALID:" + index);
    const mode = cue.mode ?? (cue.eventType === "vibrato" ? "oscillate" : "pulse");
    assert(mode === "pulse" || mode === "hold" || mode === "oscillate", "CUE_MODE_INVALID:" + index);
    const frequencyHz = cue.frequencyHz ?? 5;
    if (mode === "oscillate") assert(finite(frequencyHz) && frequencyHz >= 3 && frequencyHz <= 9,
      "OSCILLATION_FREQUENCY_INVALID:" + index);
    const cueAttackMs = cue.attackMs ?? attackMs;
    const cueReleaseMs = cue.releaseMs ?? releaseMs;
    assert(finite(cueAttackMs) && cueAttackMs >= 0 && cueAttackMs <= 500 &&
      finite(cueReleaseMs) && cueReleaseMs >= 0 && cueReleaseMs <= 500,
      "CUE_ENVELOPE_INVALID:" + index);
    return {
      ...cue,
      mode,
      frequencyHz,
      attackMs: cueAttackMs,
      releaseMs: cueReleaseMs
    };
  });

  const baseFaceChannels = new Set((baseClip?.faceTracks ?? []).map(track => track.channel));
  for (const cue of cues) assert(!baseFaceChannels.has(cue.faceChannel),
    "BASE_FACE_CHANNEL_CONFLICT:" + cue.faceChannel);

  const frameCount = Math.ceil(input.durationMs * sampleRateHz / 1000);
  assert(frameCount <= 36000, "FRAME_LIMIT_EXCEEDED");
  const times = new Set([0, input.durationMs]);
  for (let frame = 0; frame <= frameCount; frame++) {
    times.add(Number(Math.min(input.durationMs, frame * 1000 / sampleRateHz).toFixed(6)));
  }
  for (const cue of cues) {
    times.add(cue.startMs);
    times.add(cue.endMs);
    times.add(Math.min(cue.endMs, cue.startMs + cue.attackMs));
    times.add(Math.max(cue.startMs, cue.endMs - cue.releaseMs));
  }
  const orderedTimes = [...times].sort((a, b) => a - b);
  const channels = [...new Set(cues.map(cue => cue.faceChannel))];
  const faceTracks = channels.map(channel => ({
    channel,
    keyframes: orderedTimes.map(time => {
      let weight = 0;
      for (const cue of cues) {
        if (cue.faceChannel !== channel || time < cue.startMs || time > cue.endMs) continue;
        const attack = cue.mode === "hold" ? 1 : cue.attackMs > 0
          ? clamp((time - cue.startMs) / cue.attackMs, 0, 1) : 1;
        const release = cue.mode === "hold" ? 1 : cue.releaseMs > 0
          ? clamp((cue.endMs - time) / cue.releaseMs, 0, 1) : 1;
        let modulation = 1;
        if (cue.mode === "oscillate") {
          modulation = 0.55 + 0.45 * Math.sin(2 * Math.PI *
            cue.frequencyHz * (time - cue.startMs) / 1000);
        }
        const candidate = cue.intensity * Math.min(attack, release) * modulation;
        weight = Math.max(weight, candidate);
      }
      return { time: Number((time / 1000).toFixed(6)), weight: Number(clamp(weight, 0, 1).toFixed(6)) };
    })
  }));

  const clip = createHumanAnimationClip({
    version: "aivault-human-animation-v1",
    durationSeconds: input.durationMs / 1000,
    loop: false,
    jointTracks: baseClip?.jointTracks ?? [],
    faceTracks: [...(baseClip?.faceTracks ?? []), ...faceTracks],
    visemeTracks: baseClip?.visemeTracks ?? [],
    sourceAudioSha256: input.sourceAudioSha256,
    sourceMotion: "DH57_HUMAN_REVIEWED_PERFORMANCE_EXPRESSION"
  });

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH57_REVIEWED_PERFORMANCE_EXPRESSION_TRACKS",
    sourceAudioSha256: input.sourceAudioSha256,
    durationMs: input.durationMs,
    animationClip: clip,
    cueCount: cues.length,
    generatedFaceChannels: channels,
    cueAudit: cues.map(cue => ({
      eventType: cue.eventType,
      faceChannel: cue.faceChannel,
      startMs: cue.startMs,
      endMs: cue.endMs,
      mode: cue.mode,
      reviewerId: cue.reviewerId,
      reviewedOn: cue.reviewedOn
    })),
    modelInference: false,
    automaticExpressionInference: false,
    sourceTimelineMutated: false,
    uploaded: false,
    limitations: [
      "Every event-to-face-channel mapping is explicitly supplied and human-reviewed; no expression is inferred from singing audio.",
      "Vibrato oscillation is a visual control curve, not measured vocal pitch modulation.",
      "The output is compatible animation data; actual face-mesh deformation and renderer playback are separate tasks.",
      "No emotion, identity, or psychological state is inferred."
    ]
  });
}
