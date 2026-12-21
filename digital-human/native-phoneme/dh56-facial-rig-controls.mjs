/**
 * DH-56 — rig-neutral facial control retargeter.
 * Converts DH-55 viseme frames plus caller-authored rig maps into bounded
 * blendshape/control frames. It does not deform a mesh or render a face.
 */
const finite = Number.isFinite;
const MAX_DURATION_MS = 600000;
const MAX_FRAMES = 36000;
const MAX_CONTROLS = 128;
const MAX_VISEMES = 512;
const MAX_EXPRESSIONS = 5000;
const MAX_WEIGHT_ABS = 2;

function fail(code, Type = TypeError) {
  throw new Type(code);
}

function validate(input) {
  const { timeline, rig, visemeControls, expressionEvents = [], smoothingMs = 0 } = input ?? {};
  if (!timeline || !Array.isArray(timeline.frames) || !timeline.frames.length ||
      timeline.frames.length > MAX_FRAMES || timeline.frameCount !== timeline.frames.length) {
    fail("DH56_TIMELINE_FRAMES_INVALID");
  }
  if (!finite(timeline.durationMs) || timeline.durationMs <= 0 || timeline.durationMs > MAX_DURATION_MS) {
    fail("DH56_DURATION_INVALID", RangeError);
  }
  if (!Number.isInteger(timeline.frameRate) || timeline.frameRate < 24 || timeline.frameRate > 60) {
    fail("DH56_FRAME_RATE_INVALID", RangeError);
  }
  if (typeof timeline.sourceAudioSha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(timeline.sourceAudioSha256)) {
    fail("DH56_SOURCE_AUDIO_SHA256_REQUIRED");
  }
  if (!rig || !Array.isArray(rig.controls) || !rig.controls.length || rig.controls.length > MAX_CONTROLS) {
    fail("DH56_RIG_CONTROLS_REQUIRED");
  }
  if (!visemeControls || typeof visemeControls !== "object" || Array.isArray(visemeControls) ||
      Object.keys(visemeControls).length > MAX_VISEMES) {
    fail("DH56_VISEME_CONTROLS_INVALID");
  }
  if (!Array.isArray(expressionEvents) || expressionEvents.length > MAX_EXPRESSIONS) {
    fail("DH56_EXPRESSION_EVENTS_INVALID");
  }
  if (!finite(smoothingMs) || smoothingMs < 0 || smoothingMs > 250) {
    fail("DH56_SMOOTHING_INVALID", RangeError);
  }

  const controls = new Map();
  for (const item of rig.controls) {
    if (!item || typeof item.name !== "string" || !item.name.trim() || controls.has(item.name)) {
      fail("DH56_CONTROL_NAME_INVALID");
    }
    const min = item.min ?? 0;
    const max = item.max ?? 1;
    const neutral = item.neutral ?? 0;
    if (![min, max, neutral].every(finite) || min >= max || neutral < min || neutral > max) {
      fail("DH56_CONTROL_RANGE_INVALID", RangeError);
    }
    controls.set(item.name, { name: item.name, min, max, neutral });
  }

  const validateWeights = (weights, code, additive = false) => {
    if (!weights || typeof weights !== "object" || Array.isArray(weights)) fail(code);
    for (const [name, value] of Object.entries(weights)) {
      if (!controls.has(name) || !finite(value) ||
          (additive ? Math.abs(value) > MAX_WEIGHT_ABS : value < controls.get(name).min || value > controls.get(name).max)) {
        fail(code, RangeError);
      }
    }
  };
  for (const [viseme, weights] of Object.entries(visemeControls)) {
    if (!viseme.trim()) fail("DH56_VISEME_NAME_INVALID");
    validateWeights(weights, "DH56_VISEME_WEIGHT_INVALID");
  }

  let previousTime = -Infinity;
  for (const [frameOffset, frame] of timeline.frames.entries()) {
    if (!frame || frame.frameIndex !== frameOffset || !Number.isInteger(frame.frameIndex) || !finite(frame.timeMs) ||
        frame.timeMs < 0 || frame.timeMs >= timeline.durationMs || frame.timeMs <= previousTime) {
      fail("DH56_TIMELINE_ORDER_INVALID", RangeError);
    }
    if (typeof frame.viseme !== "string" && frame.viseme !== null) fail("DH56_FRAME_VISEME_INVALID");
    previousTime = frame.timeMs;
  }

  let previousExpressionStart = -Infinity;
  for (const event of expressionEvents) {
    if (!event || typeof event.expression !== "string" || !event.expression.trim() ||
        !finite(event.startMs) || !finite(event.endMs) || event.startMs < 0 ||
        event.endMs <= event.startMs || event.endMs > timeline.durationMs ||
        event.startMs < previousExpressionStart) {
      fail("DH56_EXPRESSION_EVENT_RANGE_INVALID", RangeError);
    }
    validateWeights(event.controls, "DH56_EXPRESSION_WEIGHT_INVALID", true);
    previousExpressionStart = event.startMs;
  }
  return { timeline, controls, visemeControls, expressionEvents, smoothingMs };
}

export function createDH56FacialRigControls(input) {
  const { timeline, controls, visemeControls, expressionEvents, smoothingMs } = validate(input);
  const controlList = [...controls.values()];
  const previous = new Map(controlList.map(control => [control.name, control.neutral]));
  const dtMs = 1000 / timeline.frameRate;
  const alpha = smoothingMs === 0 ? 1 : dtMs / (smoothingMs + dtMs);
  const frames = timeline.frames.map((sourceFrame, index) => {
    const target = new Map(controlList.map(control => [control.name, control.neutral]));
    const mapped = sourceFrame.viseme !== null &&
      sourceFrame.visemeStatus === "mapped" &&
      Object.prototype.hasOwnProperty.call(visemeControls, sourceFrame.viseme);
    if (mapped) {
      for (const [name, value] of Object.entries(visemeControls[sourceFrame.viseme])) target.set(name, value);
    }

    const activeExpressions = [];
    for (const event of expressionEvents) {
      if (event.startMs <= sourceFrame.timeMs && sourceFrame.timeMs < event.endMs) {
        activeExpressions.push(event.expression);
        for (const [name, value] of Object.entries(event.controls)) {
          target.set(name, target.get(name) + value);
        }
      }
    }

    const output = {};
    for (const control of controlList) {
      const raw = target.get(control.name);
      const bounded = Math.min(control.max, Math.max(control.min, raw));
      const smoothed = index === 0 && smoothingMs === 0
        ? bounded
        : previous.get(control.name) + alpha * (bounded - previous.get(control.name));
      const rounded = Number(smoothed.toFixed(6));
      output[control.name] = rounded;
      previous.set(control.name, rounded);
    }

    return {
      frameIndex: sourceFrame.frameIndex,
      timeMs: sourceFrame.timeMs,
      viseme: sourceFrame.viseme,
      visemeStatus: mapped ? "mapped" : sourceFrame.viseme === null ? "neutral" : "unmapped",
      activeExpressions,
      controls: output
    };
  });

  return {
    schemaVersion: "1.0.0",
    method: "DH56_CALLER_MAPPED_RIG_CONTROL_RETARGETING",
    sourceAudioSha256: timeline.sourceAudioSha256,
    durationMs: timeline.durationMs,
    frameRate: timeline.frameRate,
    frameCount: frames.length,
    smoothingMs,
    rigProfileId: typeof input.rig.id === "string" ? input.rig.id : null,
    frames,
    summary: {
      mappedFrames: frames.filter(frame => frame.visemeStatus === "mapped").length,
      neutralFrames: frames.filter(frame => frame.visemeStatus === "neutral").length,
      unmappedFrames: frames.filter(frame => frame.visemeStatus === "unmapped").length,
      expressionFrames: frames.filter(frame => frame.activeExpressions.length > 0).length
    },
    meshDeformed: false,
    rendererInvoked: false,
    limitations: [
      "Rig control ranges and viseme-to-control weights are supplied by the caller; no default face mapping is invented.",
      "This output is a rig-neutral control timeline, not mesh deformation, WebGL rendering, audio playback or real-time lip sync.",
      "Smoothing is a deterministic one-pole control filter; it is not a learned facial-motion model."
    ]
  };
}
