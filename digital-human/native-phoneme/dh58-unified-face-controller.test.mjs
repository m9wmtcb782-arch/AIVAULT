import test from "node:test";
import assert from "node:assert/strict";
import { createDH56MorphTargetController } from "./dh56-morph-target-runtime.mjs";
import { createDH57ExpressionBlinkController } from "./dh57-expression-blink-runtime.mjs";
import { createDH58UnifiedFaceController } from "./dh58-unified-face-controller.mjs";

function createMesh() {
  return {
    morphTargetDictionary: { jawOpen: 0, mouthWide: 1, browInnerUp: 2, eyeBlinkLeft: 3, eyeBlinkRight: 4, noseSneer: 5 },
    morphTargetInfluences: [0, 0, 0, 0, 0, 0]
  };
}
function makeControllers(mesh) {
  const mouthController = createDH56MorphTargetController({
    mesh,
    visemeProfiles: { open: { jawOpen: 0.8, mouthWide: 0.2 }, close: { jawOpen: 0, mouthWide: 0 } },
    smoothingMs: 0
  });
  const expressionController = createDH57ExpressionBlinkController({
    mesh,
    expressionProfiles: { neutral: {}, focused: { browInnerUp: 0.7 } },
    expressionTargets: { browInnerUp: 0 },
    blinkTargets: { eyeBlinkLeft: 1, eyeBlinkRight: 1 },
    smoothingMs: 0
  });
  return { mouthController, expressionController };
}
const mouthTimeline = {
  frames: [
    { frameIndex: 0, timeMs: 0, viseme: "open" },
    { frameIndex: 1, timeMs: 100, viseme: "close" }
  ]
};
const expressionTimeline = {
  expressionFrames: [
    { timeMs: 0, expression: "neutral" },
    { timeMs: 100, expression: "focused" }
  ],
  blinkEvents: [{ startMs: 50, durationMs: 100 }],
  durationMs: 200
};

test("drives mouth, expression and blink layers on the same timestamp", () => {
  const mesh = createMesh();
  const c = createDH58UnifiedFaceController(makeControllers(mesh));
  c.setTimelines({ mouthTimeline, expressionTimeline });
  const result = c.updateAt(100);
  assert.equal(result.timeMs, 100);
  assert.equal(mesh.morphTargetInfluences[0], 0);
  assert.equal(mesh.morphTargetInfluences[2], 0.7);
  assert.equal(mesh.morphTargetInfluences[3], 1);
  assert.equal(mesh.morphTargetInfluences[4], 1);
});

test("uses one audio currentTime clock for both controllers", () => {
  const mesh = createMesh();
  const c = createDH58UnifiedFaceController(makeControllers(mesh));
  c.setTimelines({ mouthTimeline, expressionTimeline });
  const first = c.updateFromAudio({ currentTime: 0.05 });
  assert.equal(first.timeMs, 50);
  assert.equal(first.mouth.timeMs, 50);
  assert.equal(first.expression.timeMs, 50);
  assert.equal(mesh.morphTargetInfluences[0], 0.4);
  assert.equal(mesh.morphTargetInfluences[3], 0);
  const second = c.updateFromAudio({ currentTime: 0.1 });
  assert.equal(second.timeMs, 100);
  assert.equal(second.mouth.timeMs, 100);
  assert.equal(second.expression.timeMs, 100);
  assert.equal(mesh.morphTargetInfluences[3], 1);
});

test("leaves unowned facial targets untouched", () => {
  const mesh = createMesh();
  mesh.morphTargetInfluences[5] = 0.28;
  const c = createDH58UnifiedFaceController(makeControllers(mesh));
  c.setTimelines({ mouthTimeline, expressionTimeline });
  c.updateAt(100);
  assert.equal(mesh.morphTargetInfluences[5], 0.28);
});

test("resets both layers and controller state", () => {
  const mesh = createMesh();
  const c = createDH58UnifiedFaceController(makeControllers(mesh));
  c.setTimelines({ mouthTimeline, expressionTimeline });
  c.updateAt(100);
  const result = c.reset();
  assert.equal(result.reset, true);
  assert.equal(c.getState().active, false);
  assert.equal(mesh.morphTargetInfluences[0], 0);
  assert.equal(mesh.morphTargetInfluences[2], 0);
  assert.equal(mesh.morphTargetInfluences[3], 0);
});

test("rejects missing controllers, timelines and invalid clocks", () => {
  assert.throws(() => createDH58UnifiedFaceController({}), /MOUTH_CONTROLLER_REQUIRED/);
  const mesh = createMesh();
  const c = createDH58UnifiedFaceController(makeControllers(mesh));
  assert.throws(() => c.setTimelines({ mouthTimeline }), /BOTH_TIMELINES_REQUIRED/);
  assert.throws(() => c.updateAt(0), /TIMELINES_NOT_SET/);
  c.setTimelines({ mouthTimeline, expressionTimeline });
  assert.throws(() => c.updateAt(-1), /CLOCK_INVALID/);
  assert.throws(() => c.updateFromAudio({}), /AUDIO_CLOCK_REQUIRED/);
});
