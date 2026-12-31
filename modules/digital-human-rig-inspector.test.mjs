import test from "node:test";
import assert from "node:assert/strict";
import { inspectDigitalHumanRig } from "./digital-human-rig-inspector.mjs";

function makeGltf(objects, animations = []) {
  return { scene: { traverse(fn) { objects.forEach(fn); } }, animations };
}

test("reports face groups, skeleton bones and animation clips without mutating the scene", () => {
  const mesh = { isMesh: true, name: "Face", morphTargetDictionary: {
    mouthSmileLeft: 0, jawOpen: 1, eyeBlinkLeft: 2, browInnerUp: 3, noseSneerLeft: 4,
  }, morphTargetInfluences: [0, 0, 0, 0, 0] };
  const body = { isSkinnedMesh: true, isMesh: true, name: "Body", skeleton: { bones: [{ name: "Hips" }, { name: "Spine" }] } };
  const gltf = makeGltf([mesh, body], [{ name: "Idle", duration: 2.5 }]);
  const before = [...mesh.morphTargetInfluences];
  const report = inspectDigitalHumanRig(gltf);
  assert.equal(report.morphTargetCount, 5);
  assert.equal(report.faceCoverage.mouth, 2);
  assert.equal(report.faceCoverage.eyes, 1);
  assert.equal(report.faceCoverage.brows, 1);
  assert.equal(report.readiness.faceRigCandidate, true);
  assert.equal(report.readiness.bodyRigCandidate, true);
  assert.equal(report.animationClipCount, 1);
  assert.deepEqual(mesh.morphTargetInfluences, before);
  assert.equal(report.readiness.visualFidelity, "NOT_ASSESSABLE_FROM_RIG_METADATA");
});

test("does not call a model face-ready when core face groups are missing", () => {
  const gltf = makeGltf([{ isMesh: true, name: "Body", morphTargetDictionary: { smile: 0 } }]);
  const report = inspectDigitalHumanRig(gltf);
  assert.equal(report.readiness.faceRigCandidate, false);
  assert.deepEqual(report.missingCoreFaceGroups, ["eyes", "brows"]);
  assert.equal(report.readiness.productionReady, false);
});

test("rejects inputs without a parsed glTF scene", () => {
  assert.throws(() => inspectDigitalHumanRig(null), /DIGITAL_HUMAN_GLTF_SCENE_REQUIRED/);
  assert.throws(() => inspectDigitalHumanRig({ scene: {} }), /DIGITAL_HUMAN_GLTF_SCENE_REQUIRED/);
});
