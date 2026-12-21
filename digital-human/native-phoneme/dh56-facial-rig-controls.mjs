/**
 * DH-56 rig-neutral facial control retargeter.
 * Converts DH-55 viseme frames plus caller-authored rig maps into bounded
 * blendshape/control frames. It does not deform a mesh or render a face.
 */
const finite = Number.isFinite;
const MAX_DURATION_MS = 600000;
const MAX_FRAMES = 36000;
const MAX_CONTROLS = 128;
const MAX_VISEMES = 512;
const MAX_EXPRESSIONS = 5000;
const MAX_ACTIVE_EXPRESSIONS = 64;
const MAX_WEIGHT_ABS = 2;
const MAX_TOTAL_VISEME_WEIGHT_ENTRIES = 10000;
const MAX_TOTAL_EXPRESSION_WEIGHT_ENTRIES = 50000;
const VALID_VISEME_STATUSES = new Set(["mapped", "unmapped", "not_applicable", "neutral"]);

function fail(code, Type = TypeError) {
  throw new Type(code);
}

function validate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("DH56_INPUT_REQUIRED");
  const { timeline, rig, visemeControls, expressionEvents = [], smoothingMs = 0 } = input;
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
    if (![min, max, neutral].every(finite) || min >= max || min < -MAX_WEIGHT_ABS ||
        max > MAX_WEIGHT_ABS || neutral < min || neutral > max) {
      fail("DH56_CONTROL_RANGE_INVALID", RangeError);
    }
    controls.set(item.name, { name: item.name, min, max, neutral });
  }

  let totalVisemeWeights = 0;
  const validateWeights = (weights, code, additive = false, maxEntries = MAX_CONTROLS) => {
    if (!weights || typeof weights !== "object" || Array.isArray(weights)) fail(code);
    const entries = Object.entries(weights);
    if (entries.length > maxEntries) fail(code, RangeError);
    for (const [name, value] of entries) {
      if (!controls.has(name) || !finite(value) ||
          (additive ? Math.abs(value) > MAX_WEIGHT_ABS :
            value < controls.get(name).min || value > controls.get(name).max)) {
        fail(code, RangeError);
      }
    }
    return entries.length;
  };
  for (const [viseme, weights] of Object.entries(visemeControls)) {
    if (!viseme.trim()) fail("DH56_VISEME_NAME_INVALID");
    totalVisemeWeights += validateWeights(weights, "DH56_VISEME_WEIGHT_INVALID");
    if (totalVisemeWeights > MAX_TOTAL_VISEME_WEIGHT_ENTRIES) {
      fail("DH56_TOTAL_VISEME_WEIGHT_LIMIT", RangeError);
    }
  }

  let previousTime = -Infinity;
  for (const [frameOffset, frame] of timeline.frames.entries()) {
    if (!frame || frame.frameIndex !== frameOffset || !Number.isInteger(frame.frameIndex) ||
        !finite(frame.timeMs) || frame.timeMs < 0 || frame.timeMs >= timeline.durationMs ||
        frame.timeMs <= previousTime) {
      fail("DH56_TIMELINE_ORDER_INVALID", RangeError);
    }
    if (frame.viseme !== null && (typeof frame.viseme !== "string" || !frame.viseme.trim())) {
      fail("DH56_FRAME_VISEME_INVALID");
    }
    if (!VALID_VISEME_STATUSES.has(frame.visemeStatus)) fail("DH56_FRAME_VISEME_STATUS_INVALID");
    if (frame.phone !== undefined && frame.phone !== null && typeof frame.phone !== "string") {
      fail("DH56_FRAME_PHONE_INVALID");
    }
    if (frame.phonemeStatus !== undefined && frame.phonemeStatus !== null &&
        typeof frame.phonemeStatus !== "string") fail("DH56_FRAME_PHONEME_STATUS_INVALID");
    if (frame.pitchEventType !== undefined && frame.pitchEventType !== null &&
        typeof frame.pitchEventType !== "string") fail("DH56_FRAME_PITCH_EVENT_INVALID");
    if (frame.medianF0Hz !== undefined && frame.medianF0Hz !== null &&
        (!finite(frame.medianF0Hz) || frame.medianF0Hz <= 0)) fail("DH56_FRAME_F0_INVALID", RangeError);
    previousTime = frame.timeMs;
  }

  let previousExpressionStart = -Infinity;
  let activeEnds = [];
  let totalExpressionWeights = 0;
  for (const event of expressionEvents) {
    if (!event || typeof event.expression !== "string" || !event.expression.trim() ||
        !finite(event.startMs) || !finite(event.endMs) || event.startMs < 0 ||
        event.endMs <= event.startMs || event.endMs > timeline.durationMs ||
        event.startMs < previousExpressionStart) {
      fail("DH56_EXPRESSION_EVENT_RANGE_INVALID", RangeError);
    }
    totalExpressionWeights += validateWeights(event.controls, "DH56_EXPRESSION_WEIGHT_INVALID", true);
    if (totalExpressionWeights > MAX_TOTAL_EXPRESSION_WEIGHT_ENTRIES) {
      fail("DH56_TOTAL_EXPRESSION_WEIGHT_LIMIT", RangeError);
    }
    activeEnds = activeEnds.filter(endMs => endMs > event.startMs);
    if (activeEnds.length >= MAX_ACTIVE_EXPRESSIONS) {
      fail("DH56_ACTIVE_EXPRESSION_LIMIT", RangeError);
    }
    activeEnds.push(event.endMs);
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
  const frames = [];
  const activeEvents = [];
  let expressionCursor = 0;

  for (const sourceFrame of timeline.frames) {
    const timeMs = sourceFrame.timeMs;
    while (expressionCursor < expressionEvents.length &&
        expressionEvents[expressionCursor].startMs <= timeMs) {
      activeEvents.push(expressionEvents[expressionCursor++]);
    }
    for (let i = activeEvents.length - 1; i >= 0; i--) {
      if (activeEvents[i].endMs <= timeMs) activeEvents.splice(i, 1);
    }

    const target = new Map(controlList.map(control => [control.name, control.neutral]));
    const mapped = sourceFrame.viseme !== null &&
      sourceFrame.visemeStatus === "mapped" &&
      Object.prototype.hasOwnProperty.call(visemeControls, sourceFrame.viseme);
    if (mapped) {
      for (const [name, value] of Object.entries(visemeControls[sourceFrame.viseme])) {
        target.set(name, value);
      }
    }

    const activeExpressions = [];
    for (const event of activeEvents) {
      activeExpressions.push(event.expression);
      for (const [name, value] of Object.entries(event.controls)) {
        target.set(name, target.get(name) + value);
      }
    }

    const output = {};
    for (const control of controlList) {
      const raw = target.get(control.name);
      const bounded = Math.min(control.max, Math.max(control.min, raw));
      const smoothed = previous.get(control.name) +
        alpha * (bounded - previous.get(control.name));
      const rounded = Number(smoothed.toFixed(6));
      output[control.name] = rounded;
      previous.set(control.name, rounded);
    }

    frames.push({
      frameIndex: sourceFrame.frameIndex,
      timeMs,
      phone: sourceFrame.phone ?? null,
      phonemeStatus: sourceFrame.phonemeStatus ?? null,
      viseme: sourceFrame.viseme,
      visemeStatus: mapped ? "mapped" : sourceFrame.viseme === null ? "neutral" : "unmapped",
      pitchEventType: sourceFrame.pitchEventType ?? null,
      medianF0Hz: sourceFrame.medianF0Hz ?? null,
      activeExpressions,
      controls: output
    });
  }

  return {
    schemaVersion: "1.0.0",
    method: "DH56_CALLER_MAPPED_RIG_CONTROL_RETARGETING",
    sourceAudioSha256: timeline.sourceAudioSha256.toLowerCase(),
    durationMs: timeline.durationMs,
    frameRate: timeline.frameRate,
    frameCount: frames.length,
    smoothingMs,
    rigProfileId: typeof input.rig.id === "string" && input.rig.id.length <= 128 ? input.rig.id : null,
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
