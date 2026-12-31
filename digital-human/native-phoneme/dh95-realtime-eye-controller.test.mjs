import test from "node:test";
import assert from "node:assert/strict";
import { createRealtimeEyeController } from "./dh95-realtime-eye-controller.mjs";

test("produces bounded independent left/right eye controls", () => {
  const c = createRealtimeEyeController({ random: () => 0.5 });
  const out = c.update({ nowMs: 0, headYawDeg: 55, headPitchDeg: 12, gazeYawDeg: 10 });
  for (const value of Object.values(out.controls)) {
    assert.ok(Number.isFinite(value));
    assert.ok(value >= 0 && value <= 1);
  }
  assert.notEqual(out.controls.eyeCloseLeft, out.controls.eyeCloseRight);
});

test("speech energy and head pose update locally without transcript/LLM", () => {
  const c = createRealtimeEyeController({ random: () => 0.5 });
  const a = c.update({ nowMs: 0, speechActive: false, speechEnergy: 0 });
  const b = c.update({ nowMs: 16, speechActive: true, speechEnergy: 0.9, headPitchDeg: 25 });
  assert.equal(b.telemetry.mode, "LOCAL_REALTIME");
  assert.equal(b.telemetry.speechActive, true);
  assert.notDeepEqual(a.controls, b.controls);
});

test("manual blink creates a time-sampled pulse", () => {
  const c = createRealtimeEyeController({ random: () => 0.5 });
  c.reset(0);
  c.triggerBlink(10);
  const closed = c.update({ nowMs: 90 });
  assert.ok(closed.controls.eyeCloseLeft > 0);
  assert.ok(closed.controls.eyeCloseRight > 0);
  const later = c.update({ nowMs: 400 });
  assert.equal(later.telemetry.blinking, false);
});

test("rejects reversed time", () => {
  const c = createRealtimeEyeController({ random: () => 0.5 });
  c.update({ nowMs: 100 });
  assert.throws(() => c.update({ nowMs: 99 }), /EYE_TIME_REVERSED/);
});
