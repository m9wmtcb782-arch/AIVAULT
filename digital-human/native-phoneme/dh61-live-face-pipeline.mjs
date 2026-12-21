/**
 * DH-61 — end-to-end live facial pipeline composer.
 * Composes DH-60 coarticulation, DH-59 media-clock interpolation and DH-57
 * morph-target binding. The host owns audio playback and render scheduling.
 */
import { createDH60VisemeCoarticulationTimeline } from "./dh60-viseme-coarticulation.mjs";
import { createDH59SubframeInterpolator } from "./dh59-subframe-interpolation.mjs";
import { createDH57MorphTargetBinding } from "./dh57-morph-target-binding.mjs";

function fail(code, Type = TypeError) { throw new Type(code); }

export function createDH61LiveFacePipeline(input) {
  const {
    audioClock, phonemeTimeline, rig, visemeControls, targets,
    expectedSourceAudioSha256, frameRate, anticipationMs, releaseMs,
    presentationOffsetMs = 0, strictBinding = true
  } = input ?? {};

  if (!audioClock || typeof audioClock !== "object") fail("DH61_AUDIO_CLOCK_REQUIRED");
  if (typeof expectedSourceAudioSha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(expectedSourceAudioSha256)) fail("DH61_EXPECTED_SOURCE_HASH_REQUIRED");
  if (!phonemeTimeline || typeof phonemeTimeline.sourceAudioSha256 !== "string" ||
      phonemeTimeline.sourceAudioSha256.toLowerCase() !== expectedSourceAudioSha256.toLowerCase()) {
    fail("DH61_SOURCE_AUDIO_HASH_MISMATCH");
  }
  if (typeof strictBinding !== "boolean") fail("DH61_STRICT_BINDING_FLAG_INVALID");

  const controlTimeline = createDH60VisemeCoarticulationTimeline({
    phonemeTimeline, rig, visemeControls, frameRate, anticipationMs, releaseMs
  });
  let binding = null;
  let interpolator = null;
  try {
    binding = createDH57MorphTargetBinding({ targets, strict: strictBinding });
    interpolator = createDH59SubframeInterpolator({
      audioClock,
      timeline: controlTimeline,
      expectedSourceAudioSha256,
      presentationOffsetMs,
      applyFrame: frame => binding.apply(frame)
    });
  } catch (error) {
    if (binding) binding.dispose({ restoreBaseline: true });
    throw error;
  }

  let disposed = false;
  function assertLive() { if (disposed) fail("DH61_PIPELINE_DISPOSED"); }

  function sample() {
    assertLive();
    return interpolator.sample();
  }

  function dispose({ restoreBaseline = true } = {}) {
    if (disposed) return { disposed: true, alreadyDisposed: true };
    if (typeof restoreBaseline !== "boolean") fail("DH61_RESTORE_FLAG_INVALID");
    interpolator.dispose();
    const bindingResult = binding.dispose({ restoreBaseline });
    disposed = true;
    return { disposed: true, binding: bindingResult };
  }

  return {
    sample,
    dispose,
    getTimelineSummary: () => ({
      sourceAudioSha256: controlTimeline.sourceAudioSha256,
      durationMs: controlTimeline.durationMs,
      frameRate: controlTimeline.frameRate,
      frameCount: controlTimeline.frameCount,
      coarticulation: controlTimeline.summary
    }),
    getStatus: () => ({
      disposed,
      interpolator: interpolator.getStatus(),
      binding: binding.getStatus()
    })
  };
}
