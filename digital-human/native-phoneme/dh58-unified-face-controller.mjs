/**
 * DH-58 unified face animation controller.
 * Drives DH-56 mouth visemes and DH-57 expression/blink layers from one clock.
 */
const finite = Number.isFinite;

function requireMethod(value, method, label) {
  if (!value || typeof value[method] !== "function") {
    throw new TypeError("DH58_" + label + "_CONTROLLER_REQUIRED");
  }
}

export function createDH58UnifiedFaceController({ mouthController, expressionController } = {}) {
  requireMethod(mouthController, "setTimeline", "MOUTH");
  requireMethod(mouthController, "updateAt", "MOUTH");
  requireMethod(mouthController, "updateFromAudio", "MOUTH");
  requireMethod(mouthController, "reset", "MOUTH");
  requireMethod(expressionController, "setTimeline", "EXPRESSION");
  requireMethod(expressionController, "updateAt", "EXPRESSION");
  requireMethod(expressionController, "updateFromAudio", "EXPRESSION");
  requireMethod(expressionController, "reset", "EXPRESSION");

  let active = false;
  let lastTimeMs = null;

  function setTimelines({ mouthTimeline, expressionTimeline } = {}) {
    if (!mouthTimeline || !expressionTimeline) throw new TypeError("DH58_BOTH_TIMELINES_REQUIRED");
    const mouth = mouthController.setTimeline(mouthTimeline);
    const expression = expressionController.setTimeline(expressionTimeline);
    active = true;
    lastTimeMs = null;
    return { active, mouth, expression };
  }

  function updateAt(timeMs, deltaMs = 1000 / 60) {
    if (!active) throw new Error("DH58_TIMELINES_NOT_SET");
    if (!finite(timeMs) || timeMs < 0 || !finite(deltaMs) || deltaMs < 0 || deltaMs > 1000) {
      throw new RangeError("DH58_CLOCK_INVALID");
    }
    const mouth = mouthController.updateAt(timeMs, deltaMs);
    const expression = expressionController.updateAt(timeMs, deltaMs);
    lastTimeMs = timeMs;
    return { timeMs, mouth, expression };
  }

  function updateFromAudio(audioElement, deltaMs = 1000 / 60) {
    if (!audioElement || !finite(audioElement.currentTime)) throw new TypeError("DH58_AUDIO_CLOCK_REQUIRED");
    return updateAt(Math.max(0, audioElement.currentTime * 1000), deltaMs);
  }

  function reset() {
    const mouth = mouthController.reset();
    const expression = expressionController.reset();
    active = false;
    lastTimeMs = null;
    return { reset: true, active, mouth, expression };
  }

  return {
    setTimelines,
    updateAt,
    updateFromAudio,
    reset,
    getState: () => ({ active, lastTimeMs })
  };
}
