import test from "node:test";
import assert from "node:assert/strict";
import { createDH56MorphTargetController } from "./dh56-morph-target-runtime.mjs";

function makeMesh() {
  return {
    morphTargetDictionary: { jawOpen: 0, mouthWide: 1, blinkLeft: 2 },
    morphTargetInfluences: [0, 0, 0]
  };
}
const profiles = {
  open: { jawOpen: 0.8, mouthWide: 0.1 },
  wide: { jawOpen: 0.15, mouthWide: 0.9 }
};
const timeline = {
  frameRate: 30,
  frames: [
    { frameIndex: 0, timeMs: 0, viseme: "open" },
    { frameIndex: 1, timeMs: 100, viseme: "wide" },
    { frameIndex: 2, timeMs: 200, viseme: null }
  ]
};

test("applies caller-supplied viseme profile to real morph target indices", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  const state = controller.updateAt(0);
  assert.equal(state.viseme, "open");
  assert.equal(mesh.morphTargetInfluences[0], 0.8);
  assert.equal(mesh.morphTargetInfluences[1], 0.1);
  assert.equal(mesh.morphTargetInfluences[2], 0);
});

test("interpolates between adjacent viseme frames without changing unrelated targets", () => {
  const mesh = makeMesh();
  mesh.morphTargetInfluences[2] = 0.42;
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  controller.updateAt(50);
  assert.ok(Math.abs(mesh.morphTargetInfluences[0] - 0.475) < 1e-12);
  assert.ok(Math.abs(mesh.morphTargetInfluences[1] - 0.5) < 1e-12);
  assert.equal(mesh.morphTargetInfluences[2], 0.42);
});

test("returns controlled targets to captured neutral weights on null viseme", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  controller.updateAt(0);
  controller.updateAt(200);
  assert.equal(mesh.morphTargetInfluences[0], 0);
  assert.equal(mesh.morphTargetInfluences[1], 0);
});

test("uses audio element currentTime as the synchronization clock", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  const result = controller.updateFromAudio({ currentTime: 0.1 });
  assert.equal(result.timeMs, 100);
  assert.equal(result.viseme, "wide");
});

test("supports exponential smoothing for frame-to-frame movement", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 35 });
  controller.setTimeline(timeline);
  controller.updateAt(0, 16);
  assert.ok(mesh.morphTargetInfluences[0] > 0 && mesh.morphTargetInfluences[0] < 0.8);
});

test("rejects missing morph target names and invalid weights", () => {
  assert.throws(() => createDH56MorphTargetController({
    mesh: makeMesh(), visemeProfiles: { open: { noSuchTarget: 0.5 } }
  }), /MORPH_TARGET_NOT_FOUND/);
  assert.throws(() => createDH56MorphTargetController({
    mesh: makeMesh(), visemeProfiles: { open: { jawOpen: 1.5 } }
  }), /MORPH_WEIGHT_INVALID/);
});

test("rejects invalid timelines and clock values", () => {
  const controller = createDH56MorphTargetController({ mesh: makeMesh(), visemeProfiles: profiles });
  assert.throws(() => controller.setTimeline({ frames: [{ timeMs: 20, viseme: "open" }, { timeMs: 10, viseme: "wide" }] }), /FRAME_ORDER_INVALID/);
  controller.setTimeline(timeline);
  assert.throws(() => controller.updateAt(-1), /CLOCK_INVALID/);
  assert.throws(() => controller.updateFromAudio({}), /AUDIO_CLOCK_REQUIRED/);
});

test("reset restores only the morph targets owned by this controller", () => {
  const mesh = makeMesh();
  mesh.morphTargetInfluences[2] = 0.33;
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  controller.updateAt(0);
  controller.reset();
  assert.equal(mesh.morphTargetInfluences[0], 0);
  assert.equal(mesh.morphTargetInfluences[1], 0);
  assert.equal(mesh.morphTargetInfluences[2], 0.33);
});
