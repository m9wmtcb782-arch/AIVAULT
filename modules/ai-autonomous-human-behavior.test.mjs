import test from "node:test";
import assert from "node:assert/strict";
import { createAutonomousHumanBehaviorEngine } from "./ai-autonomous-human-behavior.mjs";

const fixedRandom = () => 0.5;

test("accepts structured AI intent and emits bounded facial/body controls", () => {
  const engine = createAutonomousHumanBehaviorEngine({ random: fixedRandom });
  const accepted = engine.setIntent({ phase: "speaking", emotion: "serious", attention: "user", gesture: "explain", intensity: 0.8, speechLevel: 0.6, durationMs: 4000 }, 100);
  assert.equal(accepted.accepted, true);
  const frame = engine.tick(116.67);
  assert.equal(frame.phase, "speaking");
  assert.equal(frame.emotion, "serious");
  assert.ok(frame.face.jawOpen >= 0 && frame.face.jawOpen <= 1);
  assert.ok(frame.face.browDownLeft >= 0 && frame.face.browDownLeft <= 1);
  assert.ok(frame.body.armRaiseRight >= 0 && frame.body.armRaiseRight <= 1);
  assert.equal(frame.provenance.rendererBound, false);
});

test("rejects invalid emotion, gesture, and out-of-range controls", () => {
  const engine = createAutonomousHumanBehaviorEngine({ random: fixedRandom });
  assert.throws(() => engine.setIntent({ emotion: "rage" }, 0), /AI_BEHAVIOR_EMOTION_INVALID/);
  assert.throws(() => engine.setIntent({ gesture: "teleport" }, 0), /AI_BEHAVIOR_GESTURE_INVALID/);
  assert.throws(() => engine.setIntent({ intensity: 1.5 }, 0), /AI_BEHAVIOR_INTENSITY_INVALID/);
});

test("smooths a gesture and never reports production actuation", () => {
  const engine = createAutonomousHumanBehaviorEngine({ random: fixedRandom, smoothing: 8 });
  engine.setIntent({ phase: "speaking", emotion: "warm", attention: "user", gesture: "greet", intensity: 1, durationMs: 3000 }, 0);
  const first = engine.tick(16);
  const second = engine.tick(32);
  assert.ok(second.body.armRaiseRight >= first.body.armRaiseRight);
  assert.equal(engine.status().productionActuationAllowed, false);
  assert.equal(engine.status().photorealModelVerified, false);
});

test("intent expires back to neutral idle and clock cannot run backwards", () => {
  const engine = createAutonomousHumanBehaviorEngine({ random: fixedRandom });
  engine.setIntent({ phase: "thinking", emotion: "curious", attention: "side", gesture: "nod", intensity: 0.6, durationMs: 500 }, 0);
  assert.equal(engine.tick(100).phase, "thinking");
  assert.equal(engine.tick(600).phase, "idle");
  assert.throws(() => engine.tick(500), /AI_BEHAVIOR_CLOCK_INVALID/);
});

test("idle frame exposes natural breathing and eye control channels", () => {
  const engine = createAutonomousHumanBehaviorEngine({ random: fixedRandom });
  const frame = engine.tick(1000);
  assert.ok(frame.body.breath >= 0 && frame.body.breath <= 1);
  assert.ok("eyeBlinkLeft" in frame.face && "eyeBlinkRight" in frame.face);
  assert.ok("eyeSquintLeft" in frame.face && "mouthSmileRight" in frame.face);
});
