import {
  AIVAULT_FACE_CHANNELS,
  createHumanAnimationClip
} from "../animation-core.mjs";

const finite = Number.isFinite;
const EVENT_TYPES = new Set(["breath", "sustain", "melisma", "vibrato", "pitch_turn", "accent"]);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
function assert(condition, code) { if (!condition) throw new TypeError(code); }
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Consumes the actual DH-56 result shape and a separate human-reviewed
 * performance annotation list. DH-56 has no breath/vibrato fields, so those
 * events are never fabricated or inferred from its vowel-extension records.
 */
export function compilePerformanceExpressionTracks(dh56Result, faceCueAnnotations, {
  sampleRateHz = 30,
  attackMs = 45,
  releaseMs = 70,
  visemeResult = null
} = {}) {
  assert(dh56Result?.schemaVersion === "1.0.0" &&
    dh56Result.method === "DH56_REVIEWED_VOWEL_SUSTAIN_TIMELINE", "DH56_TIMELINE_REQUIRED");
  assert(typeof dh56Result.sourceAudioSha256 === "string" &&
    /^[a-f0-9]{64}$/i.test(dh56Result.sourceAudioSha256), "SOURCE_AUDIO_HASH_REQUIRED");
  assert(finite(dh56Result.durationMs) && dh56Result.durationMs > 0 &&
    dh56Result.durationMs <= 600000, "DURATION_MS_INVALID");
  assert(Array.isArray(dh56Result.phonemes) &&
    Array.isArray(dh56Result.appliedExtensions) &&
    Array.isArray(dh56Result.blockedExtensions), "DH56_RESULT_SHAPE_INVALID");
  assert(Array.isArray(faceCueAnnotations) && faceCueAnnotations.length <= 5000,
    "FACE_CUE_ANNOTATIONS_INVALID");
  assert(Number.isInteger(sampleRateHz) && sampleRateHz >= 12 && sampleRateHz <= 60,
    "SAMPLE_RATE_HZ_INVALID");
  assert(finite(attackMs) && attackMs >= 0 && attackMs <= 500 &&
    finite(releaseMs) && releaseMs >= 0 && releaseMs <= 500, "ENVELOPE_CONFIG_INVALID");

  if (visemeResult !== null) {
    assert(visemeResult?.version === "aivault-phoneme-viseme-v1" &&
      visemeResult.durationSeconds * 1000 === dh56Result.durationMs,
      "DH20_VISEME_RESULT_INVALID");
    assert(visemeResult.sourceAudioSha256 === dh56Result.sourceAudioSha256,
      "SOURCE_AUDIO_HASH_MISMATCH");
    assert(Array.isArray(visemeResult.visemeTracks), "DH20_VISEME_TRACKS_REQUIRED");
  }

  const phonemeKeys = new Set(dh56Result.phonemes.map(phone =>
    phone.syllableId + ":" + phone.phone));
  const cues = faceCueAnnotations.map((cue, index) => {
    assert(cue && EVENT_TYPES.has(cue.eventType), "EVENT_TYPE_INVALID:" + index);
    assert(cue.reviewStatus === "human_reviewed" && cue.accepted === true,
      "PERFORMANCE_CUE_NOT_REVIEWED:" + index);
    assert(typeof cue.reviewerId === "string" && cue.reviewerId.trim() &&
      validDate(cue.reviewedOn), "REVIEW_PROVENANCE_INVALID:" + index);
    assert(AIVAULT_FACE_CHANNELS.includes(cue.faceChannel), "FACE_CHANNEL_INVALID:" + index);
    assert(finite(cue.startMs) && finite(cue.endMs) &&
      cue.startMs >= 0 && cue.endMs > cue.startMs && cue.endMs <= dh56Result.durationMs,
      "CUE_INTERVAL_INVALID:" + index);
    assert(finite(cue.intensity) && cue.intensity > 0 && cue.intensity <= 1,
      "CUE_INTENSITY_INVALID:" + index);
    if (cue.eventType === "sustain" || cue.eventType === "melisma") {
      assert(typeof cue.syllableId === "string" && typeof cue.phone === "string" &&
        phonemeKeys.has(cue.syllableId + ":" + cue.phone),
        "CUE_PHONEME_REFERENCE_INVALID:" + index);
    }
    const mode = cue.mode ?? (cue.eventType === "vibrato" ? "oscillate" : "pulse");
    assert(["pulse", "hold", "oscillate"].includes(mode), "CUE_MODE_INVALID:" + index);
    const frequencyHz = cue.frequencyHz ?? 5;
    if (mode === "oscillate") assert(finite(frequencyHz) && frequencyHz >= 3 &&
      frequencyHz <= 9, "OSCILLATION_FREQUENCY_INVALID:" + index);
    const cueAttackMs = cue.attackMs ?? attackMs;
    const cueReleaseMs = cue.releaseMs ?? releaseMs;
    assert(finite(cueAttackMs) && cueAttackMs >= 0 && cueAttackMs <= 500 &&
      finite(cueReleaseMs) && cueReleaseMs >= 0 && cueReleaseMs <= 500,
      "CUE_ENVELOPE_INVALID:" + index);
    return { ...cue, mode, frequencyHz, attackMs: cueAttackMs, releaseMs: cueReleaseMs };
  });

  const channels = [...new Set(cues.map(cue => cue.faceChannel))];
  const frameCount = Math.ceil(dh56Result.durationMs * sampleRateHz / 1000);
  assert(frameCount <= 36000, "FRAME_LIMIT_EXCEEDED");
  const times = new Set([0, dh56Result.durationMs]);
  for (let frame = 0; frame <= frameCount; frame++)
    times.add(Number(Math.min(dh56Result.durationMs, frame * 1000 / sampleRateHz).toFixed(6)));
  for (const cue of cues) {
    times.add(cue.startMs);
    times.add(cue.endMs);
    times.add(Math.min(cue.endMs, cue.startMs + cue.attackMs));
    times.add(Math.max(cue.startMs, cue.endMs - cue.releaseMs));
  }
  const orderedTimes = [...times].sort((a, b) => a - b);
  const faceTracks = channels.map(channel => ({
    channel,
    keyframes: orderedTimes.map(time => {
      let weight = 0;
      for (const cue of cues) {
        if (cue.faceChannel !== channel || time < cue.startMs || time > cue.endMs) continue;
        const attack = cue.mode === "hold" ? 1 :
          cue.attackMs > 0 ? clamp((time - cue.startMs) / cue.attackMs, 0, 1) : 1;
        const release = cue.mode === "hold" ? 1 :
          cue.releaseMs > 0 ? clamp((cue.endMs - time) / cue.releaseMs, 0, 1) : 1;
        const modulation = cue.mode === "oscillate"
          ? 0.55 + 0.45 * Math.sin(2 * Math.PI * cue.frequencyHz *
            (time - cue.startMs) / 1000) : 1;
        weight = Math.max(weight, cue.intensity * Math.min(attack, release) * modulation);
      }
      return { time: Number((time / 1000).toFixed(6)), weight: Number(clamp(weight, 0, 1).toFixed(6)) };
    })
  }));

  const animationClip = createHumanAnimationClip({
    version: "aivault-human-animation-v1",
    durationSeconds: dh56Result.durationMs / 1000,
    loop: false,
    faceTracks,
    visemeTracks: visemeResult?.visemeTracks ?? [],
    sourceAudioSha256: dh56Result.sourceAudioSha256,
    sourceMotion: "DH57_REVIEWED_PERFORMANCE_EXPRESSION"
  });

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH57_REVIEWED_PERFORMANCE_EXPRESSION_TRACKS",
    sourceAudioSha256: dh56Result.sourceAudioSha256,
    durationMs: dh56Result.durationMs,
    animationClip,
    cueCount: cues.length,
    generatedFaceChannels: channels,
    cueAudit: cues.map(cue => ({
      eventType: cue.eventType, faceChannel: cue.faceChannel,
      startMs: cue.startMs, endMs: cue.endMs, mode: cue.mode,
      reviewerId: cue.reviewerId, reviewedOn: cue.reviewedOn
    })),
    modelInference: false,
    automaticExpressionInference: false,
    sourceTimelineMutated: false,
    uploaded: false,
    limitations: [
      "DH-56 supplies reviewed vowel timing, not breath or vibrato detections; those require separate human annotations.",
      "Event-to-face-channel mappings are explicitly supplied; no emotion or expression is inferred from audio.",
      "Vibrato oscillation is an authored visual curve, not measured vocal pitch modulation.",
      "The output is animation data; face-mesh deformation and renderer playback are separate."
    ]
  });
}
