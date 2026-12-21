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
const timeline = () => ({
  schemaVersion: "1.0.0", durationMs: 300, frameRate: 30, sourceAudioSha256: "b".repeat(64),
  frames: [
    { frameIndex: 0, timeMs: 0, viseme: "open" },
    { frameIndex: 1, timeMs: 100, viseme: "wide" },
    { frameIndex: 2, timeMs: 200, viseme: null }
  ]
});

test("applies caller-supplied viseme profiles to actual morph-target indices", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline());
  const state = controller.updateAt(0);
  assert.equal(state.viseme, "open");
  assert.equal(mesh.morphTargetInfluences[0], 0.8);
  assert.equal(mesh.morphTargetInfluences[1], 0.1);
  assert.equal(mesh.morphTargetInfluences[2], 0);
});

test("applies shared morph names across multiple GLTF meshes with different indices", () => {
  const head = {
    morphTargetDictionary: { jawOpen: 0, mouthWide: 1 },
    morphTargetInfluences: [0.05, 0.02]
  };
  const teeth = {
    morphTargetDictionary: { mouthWide: 0, jawOpen: 1 },
    morphTargetInfluences: [0.03, 0.04]
  };
  const controller = createDH56MorphTargetController({
    meshes: [head, teeth], visemeProfiles: profiles, smoothingMs: 0
  });
  controller.setTimeline(timeline());
  const result = controller.updateAt(0);
  assert.equal(result.meshCount, 2);
  assert.equal(head.morphTargetInfluences[0], 0.8);
  assert.equal(head.morphTargetInfluences[1], 0.1);
  assert.equal(teeth.morphTargetInfluences[1], 0.8);
  assert.equal(teeth.morphTargetInfluences[0], 0.1);
});

test("rejects duplicate mesh references", () => {
  const mesh = makeMesh();
  assert.throws(() => createDH56MorphTargetController({
    meshes: [mesh, mesh], visemeProfiles: profiles
  }), /DUPLICATE_MESH/);
});

test("interpolates adjacent frames without changing unrelated targets", () => {
  const mesh = makeMesh(); mesh.morphTargetInfluences[2] = 0.42;
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline()); controller.updateAt(50);
  assert.ok(Math.abs(mesh.morphTargetInfluences[0] - 0.475) < 1e-12);
  assert.ok(Math.abs(mesh.morphTargetInfluences[1] - 0.5) < 1e-12);
  assert.equal(mesh.morphTargetInfluences[2], 0.42);
});

test("restores captured neutral weights on null viseme", () => {
  const mesh = makeMesh(); mesh.morphTargetInfluences[0] = 0.05;
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline()); controller.updateAt(0); controller.updateAt(200);
  assert.ok(Math.abs(mesh.morphTargetInfluences[0] - 0.05) < 1e-12);
  assert.equal(mesh.morphTargetInfluences[1], 0);
});

test("interpolates omitted viseme channels toward captured neutral weights", () => {
  const mesh = makeMesh(); mesh.morphTargetInfluences[0] = 0.2;
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  const track = timeline();
  track.frames = [
    { frameIndex: 0, timeMs: 0, viseme: "open" },
    { frameIndex: 1, timeMs: 100, viseme: null }
  ];
  controller.setTimeline(track); controller.updateAt(50);
  assert.ok(Math.abs(mesh.morphTargetInfluences[0] - 0.5) < 1e-12);
  assert.ok(Math.abs(mesh.morphTargetInfluences[1] - 0.05) < 1e-12);
});

test("uses audio currentTime as synchronization clock", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline());
  const result = controller.updateFromAudio({ currentTime: 0.1 });
  assert.equal(result.timeMs, 100); assert.equal(result.viseme, "wide");
});

test("supports exponential smoothing", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 35 });
  controller.setTimeline(timeline()); controller.updateAt(0, 16);
  assert.ok(mesh.morphTargetInfluences[0] > 0 && mesh.morphTargetInfluences[0] < 0.8);
});

test("rejects missing targets, aliased indices and invalid weights", () => {
  assert.throws(() => createDH56MorphTargetController({ mesh: makeMesh(), visemeProfiles: { open: { missing: 0.5 } } }), /MORPH_TARGET_NOT_FOUND/);
  assert.throws(() => createDH56MorphTargetController({ mesh: makeMesh(), visemeProfiles: { open: { jawOpen: 1.5 } } }), /MORPH_WEIGHT_INVALID/);
  const mesh = makeMesh(); mesh.morphTargetDictionary.otherJaw = 0;
  assert.throws(() => createDH56MorphTargetController({ mesh, visemeProfiles: { open: { jawOpen: 0.5, otherJaw: 0.4 } } }), /MORPH_TARGET_ALIAS/);
});

test("rejects malformed timeline, unknown visemes and invalid clocks", () => {
  const controller = createDH56MorphTargetController({ mesh: makeMesh(), visemeProfiles: profiles });
  assert.throws(() => controller.setTimeline({ frames: [{ timeMs: 20, viseme: "open" }, { timeMs: 10, viseme: "wide" }] }), /DURATION_INVALID/);
  const bad = timeline(); bad.frames[1].timeMs = 0;
  assert.throws(() => controller.setTimeline(bad), /FRAME_ORDER_INVALID/);
  const unknown = timeline(); unknown.frames[1].viseme = "invented";
  assert.throws(() => controller.setTimeline(unknown), /VISEME_PROFILE_NOT_FOUND/);
  controller.setTimeline(timeline());
  assert.throws(() => controller.updateAt(-1), /CLOCK_INVALID/);
  assert.throws(() => controller.updateFromAudio({}), /AUDIO_CLOCK_REQUIRED/);
});

test("rejects invalid source hash, frame rate, duration and oversized timeline", () => {
  const controller = createDH56MorphTargetController({ mesh: makeMesh(), visemeProfiles: profiles });
  const hash = timeline(); hash.sourceAudioSha256 = "bad";
  assert.throws(() => controller.setTimeline(hash), /SOURCE_AUDIO_SHA256_REQUIRED/);
  const rate = timeline(); rate.frameRate = 120;
  assert.throws(() => controller.setTimeline(rate), /FRAME_RATE_INVALID/);
  const duration = timeline(); duration.durationMs = 0;
  assert.throws(() => controller.setTimeline(duration), /DURATION_INVALID/);
  const large = timeline(); large.frames = Array.from({ length: 36001 }, (_, i) => ({ timeMs: i, viseme: null }));
  assert.throws(() => controller.setTimeline(large), /FRAME_LIMIT_EXCEEDED/);
});

test("reset restores only controller-owned targets and stops updates", () => {
  const mesh = makeMesh(); mesh.morphTargetInfluences[2] = 0.33;
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline()); controller.updateAt(0);
  controller.reset();
  assert.equal(mesh.morphTargetInfluences[0], 0);
  assert.equal(mesh.morphTargetInfluences[1], 0);
  assert.equal(mesh.morphTargetInfluences[2], 0.33);
  assert.equal(controller.getState().active, false);
  assert.throws(() => controller.updateAt(20), /TIMELINE_NOT_SET/);
});
