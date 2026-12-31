/**
 * AIVAULT Autonomous Human Behavior Core — Phase 1.
 * Converts structured AI non-verbal intent into bounded, smoothed face/gaze/head/body targets.
 * Renderer-neutral and preview-only: it does not load a model, deform a mesh, or claim photorealism.
 */

const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
const lerp = (a, b, t) => a + (b - a) * t;
const finite = Number.isFinite;

export const HUMAN_BEHAVIOR_ENUMS = Object.freeze({
  phases: Object.freeze(["idle", "listening", "thinking", "speaking"]),
  emotions: Object.freeze(["neutral", "warm", "joy", "sad", "concern", "serious", "curious", "surprised"]),
  attention: Object.freeze(["user", "side", "down", "away"]),
  gestures: Object.freeze(["none", "nod", "greet", "explain", "open_palm", "point"]),
});

const FACE_NEUTRAL = Object.freeze({
  browInnerUp: 0, browDownLeft: 0, browDownRight: 0,
  browOuterUpLeft: 0, browOuterUpRight: 0,
  eyeBlinkLeft: 0, eyeBlinkRight: 0,
  eyeSquintLeft: 0, eyeSquintRight: 0,
  eyeWideLeft: 0, eyeWideRight: 0,
  cheekSquintLeft: 0, cheekSquintRight: 0,
  noseSneerLeft: 0, noseSneerRight: 0,
  mouthSmileLeft: 0.04, mouthSmileRight: 0.04,
  mouthFrownLeft: 0, mouthFrownRight: 0,
  mouthDimpleLeft: 0, mouthDimpleRight: 0,
  mouthPressLeft: 0, mouthPressRight: 0,
  mouthPucker: 0, mouthFunnel: 0,
  jawOpen: 0, jawLeft: 0, jawRight: 0,
  upperLipRaiseLeft: 0, upperLipRaiseRight: 0,
  lowerLipDepressLeft: 0, lowerLipDepressRight: 0,
  chinRaise: 0,
});

const EMOTION_FACE = Object.freeze({
  neutral: {},
  warm: { mouthSmileLeft: 0.24, mouthSmileRight: 0.24, cheekSquintLeft: 0.08, cheekSquintRight: 0.08 },
  joy: { mouthSmileLeft: 0.72, mouthSmileRight: 0.72, cheekSquintLeft: 0.48, cheekSquintRight: 0.48, eyeSquintLeft: 0.22, eyeSquintRight: 0.22 },
  sad: { browInnerUp: 0.42, mouthFrownLeft: 0.24, mouthFrownRight: 0.24, lowerLipDepressLeft: 0.16, lowerLipDepressRight: 0.16 },
  concern: { browInnerUp: 0.32, browDownLeft: 0.12, browDownRight: 0.12, eyeWideLeft: 0.08, eyeWideRight: 0.08, mouthPressLeft: 0.08, mouthPressRight: 0.08 },
  serious: { browDownLeft: 0.28, browDownRight: 0.28, eyeSquintLeft: 0.14, eyeSquintRight: 0.14, mouthPressLeft: 0.12, mouthPressRight: 0.12 },
  curious: { browInnerUp: 0.18, browOuterUpLeft: 0.12, browOuterUpRight: 0.24, eyeWideLeft: 0.12, eyeWideRight: 0.16 },
  surprised: { browInnerUp: 0.62, browOuterUpLeft: 0.48, browOuterUpRight: 0.48, eyeWideLeft: 0.52, eyeWideRight: 0.52, jawOpen: 0.18 },
});

const ATTENTION_GAZE = Object.freeze({
  user: [0, 0], side: [0.42, 0.04], down: [0.04, -0.42], away: [-0.34, 0.16],
});

function validateIntent(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("AI_BEHAVIOR_INTENT_REQUIRED");
  const phase = input.phase ?? "idle";
  const emotion = input.emotion ?? "neutral";
  const attention = input.attention ?? "user";
  const gesture = input.gesture ?? "none";
  const intensity = input.intensity ?? 0.5;
  const speechLevel = input.speechLevel ?? 0;
  const durationMs = input.durationMs ?? 5000;
  if (!HUMAN_BEHAVIOR_ENUMS.phases.includes(phase)) throw new TypeError("AI_BEHAVIOR_PHASE_INVALID");
  if (!HUMAN_BEHAVIOR_ENUMS.emotions.includes(emotion)) throw new TypeError("AI_BEHAVIOR_EMOTION_INVALID");
  if (!HUMAN_BEHAVIOR_ENUMS.attention.includes(attention)) throw new TypeError("AI_BEHAVIOR_ATTENTION_INVALID");
  if (!HUMAN_BEHAVIOR_ENUMS.gestures.includes(gesture)) throw new TypeError("AI_BEHAVIOR_GESTURE_INVALID");
  if (!finite(intensity) || intensity < 0 || intensity > 1) throw new RangeError("AI_BEHAVIOR_INTENSITY_INVALID");
  if (!finite(speechLevel) || speechLevel < 0 || speechLevel > 1) throw new RangeError("AI_BEHAVIOR_SPEECH_LEVEL_INVALID");
  if (!finite(durationMs) || durationMs < 100 || durationMs > 30000) throw new RangeError("AI_BEHAVIOR_DURATION_INVALID");
  return { phase, emotion, attention, gesture, intensity, speechLevel, durationMs };
}

function gestureTargets(gesture, phase, progress, intensity) {
  const p = clamp(progress);
  const pulse = Math.sin(Math.PI * p) * intensity;
  const out = { headPitch: 0, headYaw: 0, headRoll: 0, shoulderLiftLeft: 0, shoulderLiftRight: 0,
    armRaiseLeft: 0, armRaiseRight: 0, elbowFlexLeft: 0, elbowFlexRight: 0, wristTurnLeft: 0, wristTurnRight: 0,
    torsoYaw: 0, weightShift: 0 };
  if (gesture === "nod") out.headPitch = 0.22 * pulse;
  if (gesture === "greet") { out.armRaiseRight = 0.68 * pulse; out.elbowFlexRight = 0.62 * pulse; out.wristTurnRight = Math.sin(p * Math.PI * 6) * 0.28 * pulse; out.headRoll = -0.04 * pulse; }
  if (gesture === "explain") { out.armRaiseRight = 0.34 * pulse; out.elbowFlexRight = 0.32 * pulse; out.armRaiseLeft = 0.22 * pulse; out.elbowFlexLeft = 0.28 * pulse; out.torsoYaw = 0.035 * pulse; }
  if (gesture === "open_palm") { out.armRaiseRight = 0.48 * pulse; out.elbowFlexRight = 0.48 * pulse; out.wristTurnRight = 0.18 * pulse; }
  if (gesture === "point") { out.armRaiseRight = 0.44 * pulse; out.elbowFlexRight = 0.3 * pulse; out.wristTurnRight = 0.12 * pulse; out.torsoYaw = 0.025 * pulse; }
  if (phase === "listening") { out.shoulderLiftLeft += 0.012; out.shoulderLiftRight += 0.012; }
  return out;
}

/**
 * @param {{random?:()=>number, smoothing?:number, blinkMinMs?:number, blinkMaxMs?:number}} options
 * Call setIntent() with structured intent emitted by the AI dialogue layer, then tick(nowMs) per render frame.
 */
export function createAutonomousHumanBehaviorEngine(options = {}) {
  const random = options.random ?? Math.random;
  const smoothing = options.smoothing ?? 9;
  const blinkMinMs = options.blinkMinMs ?? 2600;
  const blinkMaxMs = options.blinkMaxMs ?? 5600;
  if (typeof random !== "function" || !finite(smoothing) || smoothing <= 0 ||
      !finite(blinkMinMs) || !finite(blinkMaxMs) || blinkMinMs < 800 || blinkMaxMs < blinkMinMs) {
    throw new TypeError("AI_BEHAVIOR_OPTIONS_INVALID");
  }

  let intent = validateIntent({});
  let intentStartedAt = 0;
  let gestureStartedAt = 0;
  let lastTime = null;
  let nextBlinkAt = blinkMinMs + random() * (blinkMaxMs - blinkMinMs);
  let blinkStartedAt = null;
  let nextSaccadeAt = 900 + random() * 1500;
  let gazeOffset = [0, 0];
  let smoothed = { face: { ...FACE_NEUTRAL }, gazeX: 0, gazeY: 0,
    headPitch: 0, headYaw: 0, headRoll: 0, torsoYaw: 0, weightShift: 0,
    shoulderLiftLeft: 0, shoulderLiftRight: 0, armRaiseLeft: 0, armRaiseRight: 0,
    elbowFlexLeft: 0, elbowFlexRight: 0, wristTurnLeft: 0, wristTurnRight: 0,
    breath: 0.5 };

  function setIntent(input, nowMs = 0) {
    if (!finite(nowMs) || nowMs < 0) throw new RangeError("AI_BEHAVIOR_TIME_INVALID");
    const next = validateIntent(input);
    if (next.gesture !== intent.gesture || next.phase !== intent.phase) gestureStartedAt = nowMs;
    intent = next;
    intentStartedAt = nowMs;
    return { accepted: true, intent: { ...intent }, rendererBound: false, previewOnly: true };
  }

  function tick(nowMs) {
    if (!finite(nowMs) || nowMs < 0 || (lastTime !== null && nowMs < lastTime)) throw new RangeError("AI_BEHAVIOR_CLOCK_INVALID");
    const dtMs = lastTime === null ? 16.67 : Math.min(100, nowMs - lastTime);
    const dt = dtMs / 1000;
    lastTime = nowMs;

    if (nowMs - intentStartedAt > intent.durationMs) {
      intent = validateIntent({ phase: "idle", emotion: "neutral", attention: "user", gesture: "none", intensity: 0.25, durationMs: 30000 });
      intentStartedAt = nowMs;
      gestureStartedAt = nowMs;
    }

    const faceTarget = { ...FACE_NEUTRAL, ...(EMOTION_FACE[intent.emotion] || {}) };
    if (intent.phase === "speaking") faceTarget.jawOpen = Math.max(faceTarget.jawOpen, intent.speechLevel * 0.62);
    if (intent.phase === "thinking") { faceTarget.browInnerUp = Math.max(faceTarget.browInnerUp, 0.1); faceTarget.eyeSquintLeft = Math.max(faceTarget.eyeSquintLeft, 0.08); faceTarget.eyeSquintRight = Math.max(faceTarget.eyeSquintRight, 0.08); }
    if (intent.phase === "listening") { faceTarget.browInnerUp = Math.max(faceTarget.browInnerUp, 0.08); }

    const baseGaze = ATTENTION_GAZE[intent.attention];
    if (nowMs >= nextSaccadeAt) {
      gazeOffset = [(random() - 0.5) * 0.12, (random() - 0.5) * 0.08];
      nextSaccadeAt = nowMs + 1100 + random() * 2100;
    }
    const gazeX = clamp(baseGaze[0] + gazeOffset[0], -1, 1);
    const gazeY = clamp(baseGaze[1] + gazeOffset[1], -1, 1);

    if (blinkStartedAt === null && nowMs >= nextBlinkAt) blinkStartedAt = nowMs;
    let blink = 0;
    if (blinkStartedAt !== null) {
      const progress = (nowMs - blinkStartedAt) / 170;
      if (progress >= 1) {
        blinkStartedAt = null;
        nextBlinkAt = nowMs + blinkMinMs + random() * (blinkMaxMs - blinkMinMs);
      } else blink = Math.sin(Math.PI * clamp(progress));
    }
    faceTarget.eyeBlinkLeft = Math.max(faceTarget.eyeBlinkLeft, blink);
    faceTarget.eyeBlinkRight = Math.max(faceTarget.eyeBlinkRight, blink * 0.985);

    const gestureProgress = clamp((nowMs - gestureStartedAt) / Math.max(100, intent.durationMs));
    const bodyTarget = gestureTargets(intent.gesture, intent.phase, gestureProgress, intent.intensity);
    const breath = 0.5 + 0.5 * Math.sin(nowMs / 1900 * Math.PI * 2);
    const alpha = 1 - Math.exp(-smoothing * dt);
    for (const [key, value] of Object.entries(faceTarget)) smoothed.face[key] = lerp(smoothed.face[key] ?? 0, clamp(value, -1, 1), alpha);
    const targets = { gazeX, gazeY, ...bodyTarget, breath };
    for (const [key, value] of Object.entries(targets)) smoothed[key] = lerp(smoothed[key] ?? 0, value, alpha);

    return {
      timestampMs: nowMs,
      phase: intent.phase,
      emotion: intent.emotion,
      attention: intent.attention,
      face: { ...smoothed.face },
      gaze: { x: smoothed.gazeX, y: smoothed.gazeY },
      body: {
        headPitch: smoothed.headPitch, headYaw: smoothed.headYaw, headRoll: smoothed.headRoll,
        torsoYaw: smoothed.torsoYaw, weightShift: smoothed.weightShift,
        shoulderLiftLeft: smoothed.shoulderLiftLeft, shoulderLiftRight: smoothed.shoulderLiftRight,
        armRaiseLeft: smoothed.armRaiseLeft, armRaiseRight: smoothed.armRaiseRight,
        elbowFlexLeft: smoothed.elbowFlexLeft, elbowFlexRight: smoothed.elbowFlexRight,
        wristTurnLeft: smoothed.wristTurnLeft, wristTurnRight: smoothed.wristTurnRight,
        breath: smoothed.breath,
      },
      provenance: { intentSource: "structured-ai-intent", rendererBound: false, photorealModelVerified: false, previewOnly: true },
    };
  }

  function reset() {
    intent = validateIntent({}); intentStartedAt = 0; gestureStartedAt = 0; lastTime = null;
    blinkStartedAt = null; nextBlinkAt = blinkMinMs + random() * (blinkMaxMs - blinkMinMs);
    nextSaccadeAt = 900 + random() * 1500; gazeOffset = [0, 0];
    smoothed = { face: { ...FACE_NEUTRAL }, gazeX: 0, gazeY: 0,
      headPitch: 0, headYaw: 0, headRoll: 0, torsoYaw: 0, weightShift: 0,
      shoulderLiftLeft: 0, shoulderLiftRight: 0, armRaiseLeft: 0, armRaiseRight: 0,
      elbowFlexLeft: 0, elbowFlexRight: 0, wristTurnLeft: 0, wristTurnRight: 0, breath: 0.5 };
  }

  function status() {
    return { mode: "RENDERER_NEUTRAL_PREVIEW", intent: { ...intent }, rendererBound: false,
      photorealModelVerified: false, productionActuationAllowed: false };
  }
  return Object.freeze({ setIntent, tick, reset, status });
}
