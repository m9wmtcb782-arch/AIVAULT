import test from "node:test";
import assert from "node:assert/strict";
import {
  DARK_STAR_HEAD_MORPH_MAPPING,
  DARK_STAR_TEETH_MORPH_MAPPING,
  validateDarkStarMorphTargets,
  applyDarkStarAnimationSample
} from "./dh60-dark-star-morph-map.mjs";

function makeMesh(mapping, extraName) {
  const names = Object.values(mapping).flatMap(channels =>
    Object.values(channels).flatMap(value => Array.isArray(value) ? value : [value]));
  const unique = [...new Set([...names, extraName])];
  return {
    morphTargetDictionary: Object.fromEntries(unique.map((name, index) => [name, index])),
    morphTargetInfluences: unique.map((_, index) => index === unique.length - 1 ? 0.73 : 0)
  };
}
function sample() {
  const faceWeights = Object.fromEntries([
    "jawOpen","mouthClose","mouthFunnel","mouthPucker","mouthSmileLeft",
    "mouthSmileRight","mouthFrownLeft","mouthFrownRight","eyeBlinkLeft",
    "eyeBlinkRight","browInnerUp","browDownLeft","browDownRight"
  ].map(name => [name, 0]));
  const visemeWeights = Object.fromEntries([
    "sil","PP","FF","TH","DD","kk","CH","SS","nn","RR","aa","E","I","O","U"
  ].map(name => [name, 0]));
  faceWeights.jawOpen = 0.8;
  faceWeights.mouthClose = 0.4;
  faceWeights.mouthSmileLeft = 0.6;
  visemeWeights.aa = 0.9;
  visemeWeights.PP = 0.5;
  return {
    version: "aivault-human-animation-sample-v1",
    faceWeights,
    visemeWeights
  };
}

test("model-specific mappings reference explicit inspected head and teeth target names", () => {
  const head = makeMesh(DARK_STAR_HEAD_MORPH_MAPPING, "unrelated_head");
  const teeth = makeMesh(DARK_STAR_TEETH_MORPH_MAPPING, "unrelated_teeth");
  const result = validateDarkStarMorphTargets(head, teeth);
  assert.equal(result.valid, true);
  assert.equal(result.status, "DARK_STAR_MORPH_MAPPING_VALID");
  assert.deepEqual(result.unsupportedFaceChannels, ["browInnerUp"]);
  assert.deepEqual(result.unsupportedVisemes, ["sil", "nn", "RR"]);
});

test("applies face and viseme channels to both head and lower-teeth meshes", () => {
  const head = makeMesh(DARK_STAR_HEAD_MORPH_MAPPING, "unrelated_head");
  const teeth = makeMesh(DARK_STAR_TEETH_MORPH_MAPPING, "unrelated_teeth");
  const result = applyDarkStarAnimationSample(head, teeth, sample());
  const index = (mesh, name) => mesh.morphTargetDictionary[name];
  assert.equal(head.morphTargetInfluences[index(head, "h_expressions.MouthOpen_h")], 0.8);
  assert.equal(head.morphTargetInfluences[index(head, "h_expressions.MPB_Up_h")], 0.5);
  assert.equal(head.morphTargetInfluences[index(head, "h_expressions.MPB_Down_h")], 0.5);
  assert.equal(head.morphTargetInfluences[index(head, "h_expressions.AE_AA_h")], 0.9);
  assert.equal(teeth.morphTargetInfluences[index(teeth, "t_AE_AA_h")], 0.9);
  assert.equal(head.morphTargetInfluences.at(-1), 0.73);
  assert.equal(teeth.morphTargetInfluences.at(-1), 0.73);
  assert.equal(result.rendererMutation, true);
  assert.equal(result.uploaded, false);
});

test("rejects a GLB mesh whose required morph target is absent", () => {
  const head = makeMesh(DARK_STAR_HEAD_MORPH_MAPPING, "unrelated_head");
  const teeth = makeMesh(DARK_STAR_TEETH_MORPH_MAPPING, "unrelated_teeth");
  delete head.morphTargetDictionary["h_expressions.MouthOpen_h"];
  const result = validateDarkStarMorphTargets(head, teeth);
  assert.equal(result.valid, false);
  assert.throws(() => applyDarkStarAnimationSample(head, teeth, sample()),
    /DARK_STAR_MORPH_TARGETS_MISSING/);
});

test("rejects missing mesh structures and malformed DH-18 samples", () => {
  assert.throws(() => validateDarkStarMorphTargets({}, {}),
    /DARK_STAR_HEAD_MORPH_MESH_REQUIRED/);
  const head = makeMesh(DARK_STAR_HEAD_MORPH_MAPPING, "unrelated_head");
  const teeth = makeMesh(DARK_STAR_TEETH_MORPH_MAPPING, "unrelated_teeth");
  assert.throws(() => applyDarkStarAnimationSample(head, teeth, {}),
    /DH18_ANIMATION_SAMPLE_REQUIRED/);
});
