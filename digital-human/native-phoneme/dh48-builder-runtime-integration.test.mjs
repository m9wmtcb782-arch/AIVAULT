import test from "node:test";
import assert from "node:assert/strict";
import { buildDH48VisemeTimeline } from "./dh48-native-viseme-bridge.mjs";
import { createDH48VisemeTrackMorphController } from "./dh48-viseme-track-morph-runtime.mjs";

const sourceAudioSha256 = "e".repeat(64);
const alignment = {
  schema: "aivault.dh47.forced-alignment.v1",
  sourceAudioSha256,
  modelVersion: "dh47-integration-fixture",
  segments: [
    { phone: "b", char: "爸", pinyin: "ba", tone: 4, startMs: 0, endMs: 100, meanScore: 0.95, frameCount: 10 },
    { phone: "a", char: "爸", pinyin: "ba", tone: 4, startMs: 100, endMs: 200, meanScore: 0.93, frameCount: 10 }
  ]
};

test("DH-48 builder output drives the native morph runtime without schema translation", () => {
  const timeline = buildDH48VisemeTimeline(alignment, {
    durationSeconds: 0.2, attackSeconds: 0, releaseSeconds: 0
  });
  assert.equal(timeline.schema, "aivault.dh48.native-viseme-timeline.v1");
  assert.equal(timeline.sourceAudioSha256, sourceAudioSha256);
  assert.deepEqual(timeline.visemeTracks.map(track => track.channel), ["PP", "aa"]);
  const mesh = {
    morphTargetDictionary: { mouthClosed: 0, jawOpen: 1, unrelated: 2 },
    morphTargetInfluences: [0, 0, 0.25]
  };
  const controller = createDH48VisemeTrackMorphController({
    mesh, smoothingMs: 0,
    visemeProfiles: { PP: { mouthClosed: 0.8 }, aa: { jawOpen: 1 } }
  });
  const state = controller.setTimeline(timeline);
  assert.equal(state.sourceAudioSha256, sourceAudioSha256);
  controller.updateAt(50);
  assert.equal(mesh.morphTargetInfluences[0], 0.8);
  assert.equal(mesh.morphTargetInfluences[1], 0);
  controller.updateAt(150);
  assert.equal(mesh.morphTargetInfluences[0], 0);
  assert.equal(mesh.morphTargetInfluences[1], 1);
  assert.equal(mesh.morphTargetInfluences[2], 0.25);
  controller.updateAt(200);
  assert.equal(mesh.morphTargetInfluences[0], 0);
  assert.equal(mesh.morphTargetInfluences[1], 0);
});
