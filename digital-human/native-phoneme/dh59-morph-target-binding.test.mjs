import test from "node:test";
import assert from "node:assert/strict";
import { applyAnimationSampleToMorphTargets, resetAnimationMorphTargets } from "./dh59-morph-target-binding.mjs";

function mesh() {
  return {
    morphTargetDictionary: { jawOpen: 0, mouthSmile: 1, visemeAA: 2, unrelated: 3 },
    morphTargetInfluences: [0.1, 0.2, 0.3, 0.7]
  };
}
function sample() {
  return {
    version: "aivault-human-animation-sample-v1",
    faceWeights: { jawOpen: 0.8, mouthSmileLeft: 0.4, mouthSmileRight: 0 },
    visemeWeights: { aa: 0.6 }
  };
}
const mapping = {
  face: { jawOpen: "jawOpen", mouthSmileLeft: "mouthSmile" },
  viseme: { aa: "visemeAA" }
};
test("applies DH-18 face and viseme weights to explicit morph targets", () => {
  const target = mesh();
  const result = applyAnimationSampleToMorphTargets(target, sample(), mapping);
  assert.equal(result.appliedTargetCount, 3);
  assert.equal(target.morphTargetInfluences[0], 0.8);
  assert.equal(target.morphTargetInfluences[1], 0.4);
  assert.equal(target.morphTargetInfluences[2], 0.6);
  assert.equal(target.morphTargetInfluences[3], 0.7);
});
test("combines multiple channels mapped to one target by maximum weight", () => {
  const target = mesh();
  const result = applyAnimationSampleToMorphTargets(target, sample(), {
    face: { mouthSmileLeft: "mouthSmile", mouthSmileRight: "mouthSmile" },
    viseme: {}
  });
  assert.equal(result.appliedTargetCount, 1);
  assert.equal(target.morphTargetInfluences[1], 0.4);
});
test("skip policy reports missing model targets without fabricating mappings", () => {
  const target = mesh();
  const result = applyAnimationSampleToMorphTargets(target, sample(), {
    face: { jawOpen: "jawOpen" },
    viseme: { aa: "notInModel" }
  }, { missingTargetPolicy: "skip" });
  assert.equal(result.appliedTargetCount, 1);
  assert.equal(result.missingTargets[0].targetName, "notInModel");
});
test("strict policy rejects missing targets and invalid channel names", () => {
  assert.throws(() => applyAnimationSampleToMorphTargets(mesh(), sample(), {
    face: {}, viseme: { aa: "missing" }
  }), /MORPH_TARGET_NOT_FOUND/);
  assert.throws(() => applyAnimationSampleToMorphTargets(mesh(), sample(), {
    face: { unknownFace: "jawOpen" }, viseme: {}
  }), /FACE_CHANNEL_INVALID/);
});
test("reset only clears mapped targets and preserves unrelated morph influences", () => {
  const target = mesh();
  const result = resetAnimationMorphTargets(target, mapping);
  assert.equal(result.resetTargetCount, 3);
  assert.deepEqual(target.morphTargetInfluences, [0, 0, 0, 0.7]);
});
test("rejects malformed animation samples and mesh data", () => {
  assert.throws(() => applyAnimationSampleToMorphTargets(mesh(), {}, mapping),
    /DH18_ANIMATION_SAMPLE_REQUIRED/);
  assert.throws(() => applyAnimationSampleToMorphTargets({}, sample(), mapping),
    /MORPH_TARGET_MESH_REQUIRED/);
  const bad = sample(); bad.faceWeights.jawOpen = 1.2;
  assert.throws(() => applyAnimationSampleToMorphTargets(mesh(), bad, mapping),
    /ANIMATION_WEIGHT_INVALID/);
});
