/**
 * Realtime eye-motion controller (isolated Phase 1).
 *
 * Converts head pose, gaze intent and live speech energy into bounded,
 * asymmetric per-eye facial controls. It does not call an LLM per frame,
 * parse a GLB, or write to a renderer. A renderer adapter must map these
 * semantic channels to verified model morph targets.
 *
 * Angles are degrees. update() is intended to be called from the render loop
 * (typically 30-60 Hz); blink scheduling and interpolation are local.
 */
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v, fallback = 0) => Number.isFinite(v) ? v : fallback;
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const DEFAULTS = Object.freeze({
  minBlinkIntervalMs: 2200,
  maxBlinkIntervalMs: 5200,
  blinkDurationMs: 190,
  doubleBlinkChance: 0.08,
  smoothingHz: 18,
  maxHeadYawDeg: 75,
  maxHeadPitchDeg: 45,
});

function validateOptions(options) {
  const o = { ...DEFAULTS, ...(options || {}) };
  if (!(o.minBlinkIntervalMs >= 500) ||
      !(o.maxBlinkIntervalMs >= o.minBlinkIntervalMs) ||
      !(o.blinkDurationMs >= 80 && o.blinkDurationMs <= 600) ||
      !(o.doubleBlinkChance >= 0 && o.doubleBlinkChance <= 1) ||
      !(o.smoothingHz > 0 && o.smoothingHz <= 60)) {
    throw new RangeError("EYE_CONTROLLER_OPTIONS_INVALID");
  }
  return o;
}

function blinkPulse(elapsed, duration) {
  if (elapsed < 0 || elapsed >= duration) return 0;
  const closeMs = duration * 0.42;
  const holdMs = duration * 0.10;
  const openMs = duration - closeMs - holdMs;
  if (elapsed < closeMs) return smoothstep(0, closeMs, elapsed);
  if (elapsed < closeMs + holdMs) return 1;
  return 1 - smoothstep(closeMs + holdMs, duration, elapsed);
}

export function createRealtimeEyeController({ options, random = Math.random } = {}) {
  const config = validateOptions(options);
  if (typeof random !== "function") throw new TypeError("EYE_RANDOM_REQUIRED");

  let nextBlinkAt = null;
  let blinkStartedAt = null;
  let queuedSecondBlinkAt = null;
  let lastTime = null;
  let last = {
    eyeCloseLeft: 0, eyeCloseRight: 0,
    eyeOpenLeft: 1, eyeOpenRight: 1,
    squintLeft: 0, squintRight: 0,
    lowLidLeft: 0, lowLidRight: 0,
  };

  const nextInterval = () =>
    config.minBlinkIntervalMs +
    clamp(finiteOr(random(), 0.5), 0, 0.999999) *
    (config.maxBlinkIntervalMs - config.minBlinkIntervalMs);

  function schedule(fromMs) {
    nextBlinkAt = fromMs + nextInterval();
  }

  function triggerBlink(nowMs) {
    if (!Number.isFinite(nowMs)) throw new TypeError("EYE_TIME_REQUIRED");
    blinkStartedAt = nowMs;
    queuedSecondBlinkAt = random() < config.doubleBlinkChance
      ? nowMs + config.blinkDurationMs + 110
      : null;
    schedule(nowMs);
  }

  function reset(nowMs = 0) {
    if (!Number.isFinite(nowMs)) throw new TypeError("EYE_TIME_REQUIRED");
    nextBlinkAt = null;
    blinkStartedAt = null;
    queuedSecondBlinkAt = null;
    lastTime = null;
    last = {
      eyeCloseLeft: 0, eyeCloseRight: 0,
      eyeOpenLeft: 1, eyeOpenRight: 1,
      squintLeft: 0, squintRight: 0,
      lowLidLeft: 0, lowLidRight: 0,
    };
    schedule(nowMs);
  }

  function update(input = {}) {
    const nowMs = input.nowMs;
    if (!Number.isFinite(nowMs)) throw new TypeError("EYE_TIME_REQUIRED");
    if (lastTime !== null && nowMs < lastTime) throw new RangeError("EYE_TIME_REVERSED");
    const dt = lastTime === null ? 1 / 60 : Math.min(0.1, (nowMs - lastTime) / 1000);
    lastTime = nowMs;
    if (nextBlinkAt === null) schedule(nowMs);

    const yaw = clamp(finiteOr(input.headYawDeg), -config.maxHeadYawDeg, config.maxHeadYawDeg);
    const pitch = clamp(finiteOr(input.headPitchDeg), -config.maxHeadPitchDeg, config.maxHeadPitchDeg);
    const gazeYaw = clamp(finiteOr(input.gazeYawDeg), -35, 35);
    const gazePitch = clamp(finiteOr(input.gazePitchDeg), -25, 25);
    const speechEnergy = clamp(finiteOr(input.speechEnergy), 0, 1);
    const speechActive = input.speechActive === true;
    const listening = input.listening === true;

    if (queuedSecondBlinkAt !== null && nowMs >= queuedSecondBlinkAt) {
      blinkStartedAt = queuedSecondBlinkAt;
      queuedSecondBlinkAt = null;
      schedule(nowMs);
    } else if (nowMs >= nextBlinkAt && blinkStartedAt === null) {
      triggerBlink(nowMs);
    }

    let pulse = blinkStartedAt === null ? 0 :
      blinkPulse(nowMs - blinkStartedAt, config.blinkDurationMs);
    if (blinkStartedAt !== null && nowMs - blinkStartedAt >= config.blinkDurationMs) {
      blinkStartedAt = null;
      pulse = 0;
    }

    // Head yaw creates a small, bounded left/right presentation difference.
    // It is deliberately subtle: the 3D camera projection handles occlusion;
    // this term only avoids mechanically identical eyelid timing/shape.
    const yawFactor = yaw / config.maxHeadYawDeg;
    const pitchFactor = pitch / config.maxHeadPitchDeg;
    const leftNear = clamp(0.5 + yawFactor * 0.18);
    const rightNear = 1 - leftNear;
    const leftBlink = clamp(pulse * (0.94 + leftNear * 0.12));
    const rightBlink = clamp(pulse * (0.94 + rightNear * 0.12));

    // Looking down slightly lowers the upper-lid aperture; looking up opens it.
    // Gaze direction adds a small side-specific lid response.
    const downward = clamp((pitchFactor + gazePitch / 25) * 0.5, -1, 1);
    const leftSquint = clamp(Math.max(0, downward) * 0.16 + speechEnergy * (speechActive ? 0.025 : 0));
    const rightSquint = clamp(Math.max(0, downward) * 0.16 + speechEnergy * (speechActive ? 0.025 : 0));
    const leftLowLid = clamp(Math.max(0, -downward) * 0.08 + Math.max(0, gazeYaw / 35) * 0.025);
    const rightLowLid = clamp(Math.max(0, -downward) * 0.08 + Math.max(0, -gazeYaw / 35) * 0.025);

    // During listening, retain a slightly more open attentive baseline.
    const attentiveOpen = listening ? 1.025 : 1;
    const leftOpen = clamp(attentiveOpen + Math.max(0, -downward) * 0.035 - leftSquint);
    const rightOpen = clamp(attentiveOpen + Math.max(0, -downward) * 0.035 - rightSquint);

    const target = {
      eyeCloseLeft: leftBlink,
      eyeCloseRight: rightBlink,
      eyeOpenLeft: leftOpen * (1 - leftBlink),
      eyeOpenRight: rightOpen * (1 - rightBlink),
      squintLeft: leftSquint,
      squintRight: rightSquint,
      lowLidLeft: leftLowLid,
      lowLidRight: rightLowLid,
    };
    const alpha = 1 - Math.exp(-config.smoothingHz * dt);
    for (const key of Object.keys(last)) last[key] += (target[key] - last[key]) * alpha;

    return {
      controls: { ...last },
      telemetry: {
        headYawDeg: yaw, headPitchDeg: pitch,
        gazeYawDeg: gazeYaw, gazePitchDeg: gazePitch,
        speechActive, speechEnergy,
        blinking: pulse > 0,
        mode: "LOCAL_REALTIME",
        rendererApplied: false,
      },
    };
  }

  return Object.freeze({ update, triggerBlink, reset });
}

export const REALTIME_EYE_CONTROLLER_STATUS = Object.freeze({
  status: "ISOLATED_PHASE1",
  llmPerFrameRequired: false,
  rendererBound: false,
  glbParsed: false,
  calibratedForHumanAnatomy: false,
});
