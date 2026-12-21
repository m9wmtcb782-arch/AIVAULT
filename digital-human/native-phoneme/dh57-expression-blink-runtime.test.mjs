import test from "node:test";
import assert from "node:assert/strict";
import { createDH57ExpressionBlinkController } from "./dh57-expression-blink-runtime.mjs";

function mesh() {
  return {
    morphTargetDictionary: { browInnerUp: 0, cheekSquint: 1, eyeBlinkLeft: 2, eyeBlinkRight: 3, jawOpen: 4 },
    morphTargetInfluences: [0, 0, 0, 0, 0]
  };
}
const expressionProfiles = {
  neutral: {},
  concerned: { browInnerUp: 0.8 },
  warm: { cheekSquint: 0.45 }
};
const options = {
  mesh: mesh(),
  expressionProfiles,
  expressionTargets: { browInnerUp: 0, cheekSquint: 0 },
  blinkTargets: { eyeBlinkLeft: 1, eyeBlinkRight: 1 },
  smoothingMs: 0
};
const timeline = {
  expressionFrames: [
    { timeMs: 0, expression: "neutral" },
    { timeMs: 100, expression: "concerned" },
    { timeMs: 200, expression: "warm" }
  ],
  blinkEvents: [{ startMs: 50, durationMs: 100 }],
  durationMs: 300
};

test("applies caller-authored expression profile to owned facial targets", () => {
  const m = mesh();
  const c = createDH57ExpressionBlinkController({ ...options, mesh: m });
  c.setTimeline(timeline);
  c.updateAt(100);
  assert.equal(m.morphTargetInfluences[0], 0.8);
  assert.equal(m.morphTargetInfluences[1], 0);
  assert.equal(m.morphTargetInfluences[4], 0);
});

test("interpolates expression weights between keyframes", () => {
  const m = mesh();
  const c = createDH57ExpressionBlinkController({ ...options, mesh: m });
  c.setTimeline(timeline);
  c.updateAt(150);
  assert.ok(Math.abs(m.morphTargetInfluences[0] - 0.4) < 1e-12);
  assert.ok(Math.abs(m.morphTargetInfluences[1] - 0.225) < 1e-12);
});

test("generates symmetric blink pulse from explicit event", () => {
  const m = mesh();
  const c = createDH57ExpressionBlinkController({ ...options, mesh: m });
  c.setTimeline(timeline);
  const result = c.updateAt(100);
  assert.equal(result.blinkWeight, 1);
  assert.equal(m.morphTargetInfluences[2], 1);
  assert.equal(m.morphTargetInfluences[3], 1);
});

test("does not alter mouth or unrelated morph targets", () => {
  const m = mesh();
  m.morphTargetInfluences[4] = 0.37;
  const c = createDH57ExpressionBlinkController({ ...options, mesh: m });
  c.setTimeline(timeline);
  c.updateAt(100);
  assert.equal(m.morphTargetInfluences[4], 0.37);
});

test("uses audio currentTime for expression and blink synchronization", () => {
  const m = mesh();
  const c = createDH57ExpressionBlinkController({ ...options, mesh: m });
  c.setTimeline(timeline);
  const result = c.updateFromAudio({ currentTime: 0.1 });
  assert.equal(result.timeMs, 100);
  assert.equal(result.blinkWeight, 1);
});

test("rejects unknown profile, bad target mapping, and overlapping ownership", () => {
  assert.throws(() => createDH57ExpressionBlinkController({
    ...options, mesh: mesh(), expressionTargets: { missing: 0 }
  }), /TARGET_NOT_FOUND/);
  assert.throws(() => createDH57ExpressionBlinkController({
    ...options, mesh: mesh(), expressionTargets: { eyeBlinkLeft: 0 }, blinkTargets: { eyeBlinkLeft: 1 }
  }), /OWNERSHIP_OVERLAP/);
  const c = createDH57ExpressionBlinkController({ ...options, mesh: mesh() });
  assert.throws(() => c.setTimeline({ expressionFrames: [{ timeMs: 0, expression: "unknown" }] }), /PROFILE_UNKNOWN/);
});

test("rejects out-of-range blink events and invalid clock values", () => {
  const c = createDH57ExpressionBlinkController({ ...options, mesh: mesh() });
  assert.throws(() => c.setTimeline({ expressionFrames: timeline.expressionFrames, blinkEvents: [{ startMs: 290, durationMs: 20 }], durationMs: 300 }), /BLINK_EVENT_INVALID/);
  c.setTimeline(timeline);
  assert.throws(() => c.updateAt(-2), /CLOCK_INVALID/);
  assert.throws(() => c.updateFromAudio({}), /AUDIO_CLOCK_REQUIRED/);
});

test("reset restores only expression and blink targets", () => {
  const m = mesh();
  m.morphTargetInfluences[4] = 0.25;
  const c = createDH57ExpressionBlinkController({ ...options, mesh: m });
  c.setTimeline(timeline);
  c.updateAt(100);
  c.reset();
  assert.equal(m.morphTargetInfluences[0], 0);
  assert.equal(m.morphTargetInfluences[2], 0);
  assert.equal(m.morphTargetInfluences[4], 0.25);
});
