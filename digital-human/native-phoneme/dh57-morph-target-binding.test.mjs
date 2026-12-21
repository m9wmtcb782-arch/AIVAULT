import test from "node:test";
import assert from "node:assert/strict";
import { createDH57MorphTargetBinding } from "./dh57-morph-target-binding.mjs";
import { createDH56FacialRigControls } from "./dh56-facial-rig-controls.mjs";

function mesh() {
  return { morphTargetDictionary: { jawOpen: 0, mouthWide: 1, blinkLeft: 2 },
    morphTargetInfluences: [0.15, 0.05, 0.4] };
}

test("applies DH-56 named controls to compatible morph target influences", () => {
  const face = mesh();
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "face", mesh: face,
    controls: { jawOpen: "jawOpen", mouthWide: "mouthWide" } }] });
  const result = binding.apply({ frameIndex: 12, controls: { jawOpen: 0.8, mouthWide: 0.6 } });
  assert.equal(face.morphTargetInfluences[0], 0.8);
  assert.equal(face.morphTargetInfluences[1], 0.6);
  assert.equal(face.morphTargetInfluences[2], 0.4);
  assert.deepEqual(result, { applied: true, frameIndex: 12, appliedTargets: 1,
    appliedMorphs: 2, unresolved: [], rendererInvoked: false });
});

test("supports explicit input/output range remapping", () => {
  const face = mesh();
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "face", mesh: face,
    controls: { jawOpen: { morphTarget: "jawOpen", inputMin: -1, inputMax: 1, outputMin: 0, outputMax: 0.8 } } }] });
  binding.apply({ controls: { jawOpen: 0 } });
  assert.equal(face.morphTargetInfluences[0], 0.4);
});

test("strict mode validates all controls before mutating any mesh", () => {
  const face = mesh();
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "face", mesh: face,
    controls: { jawOpen: "jawOpen", mouthWide: "mouthWide" } }] });
  assert.throws(() => binding.apply({ controls: { jawOpen: 0.9 } }), /CONTROL_VALUE_MISSING/);
  assert.equal(face.morphTargetInfluences[0], 0.15);
  assert.equal(face.morphTargetInfluences[1], 0.05);
});

test("non-strict mode skips missing control values and reports them", () => {
  const face = mesh();
  const binding = createDH57MorphTargetBinding({ strict: false, targets: [{ id: "face", mesh: face,
    controls: { jawOpen: "jawOpen", mouthWide: "mouthWide" } }] });
  const result = binding.apply({ controls: { jawOpen: 0.7 } });
  assert.equal(face.morphTargetInfluences[0], 0.7);
  assert.equal(face.morphTargetInfluences[1], 0.05);
  assert.deepEqual(result.unresolved, [{ targetId: "face", control: "mouthWide" }]);
});

test("clamps mapped output and preserves unrelated morph targets", () => {
  const face = mesh();
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "face", mesh: face,
    controls: { jawOpen: { morphTarget: "jawOpen", inputMin: 0, inputMax: 1, outputMin: -2, outputMax: 2 } } }] });
  binding.apply({ controls: { jawOpen: 1 } });
  assert.equal(face.morphTargetInfluences[0], 1);
  assert.equal(face.morphTargetInfluences[2], 0.4);
});

test("restores captured baseline and supports disposal", () => {
  const face = mesh();
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "face", mesh: face,
    controls: { jawOpen: "jawOpen" } }] });
  binding.apply({ controls: { jawOpen: 0.95 } });
  assert.deepEqual(binding.restore(), { restored: true, restoredMorphs: 1 });
  assert.equal(face.morphTargetInfluences[0], 0.15);
  binding.apply({ controls: { jawOpen: 0.6 } });
  assert.deepEqual(binding.dispose(), { disposed: true, restoredBaseline: true });
  assert.throws(() => binding.apply({ controls: { jawOpen: 0.5 } }), /BINDING_DISPOSED/);
});

test("rejects unknown morph targets, duplicate IDs and duplicate morph bindings", () => {
  const face = mesh();
  assert.throws(() => createDH57MorphTargetBinding({ targets: [{ id: "x", mesh: face,
    controls: { jawOpen: "missing" } }] }), /MORPH_TARGET_NOT_FOUND/);
  assert.throws(() => createDH57MorphTargetBinding({ targets: [
    { id: "x", mesh: face, controls: { jawOpen: "jawOpen" } },
    { id: "x", mesh: mesh(), controls: { jawOpen: "jawOpen" } }
  ] }), /TARGET_ID_DUPLICATE/);
  assert.throws(() => createDH57MorphTargetBinding({ targets: [{ id: "x", mesh: face,
    controls: { jawOpen: "jawOpen", jawAgain: "jawOpen" } }] }), /MORPH_BINDING_DUPLICATE/);
});

test("rejects invalid target arrays, ranges and non-finite frame values", () => {
  assert.throws(() => createDH57MorphTargetBinding({ targets: [] }), /TARGETS_REQUIRED/);
  const face = mesh();
  assert.throws(() => createDH57MorphTargetBinding({ targets: [{ id: "x", mesh: face,
    controls: { jawOpen: { morphTarget: "jawOpen", inputMin: 1, inputMax: 1 } } }] }), /BINDING_RANGE_INVALID/);
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "x", mesh: face,
    controls: { jawOpen: "jawOpen" } }] });
  assert.throws(() => binding.apply({ controls: { jawOpen: NaN } }), /CONTROL_VALUE_MISSING/);
});

test("can bind multiple facial meshes and reports frame counts", () => {
  const a = mesh(), b = mesh();
  const binding = createDH57MorphTargetBinding({ targets: [
    { id: "upper-face", mesh: a, controls: { blink: "blinkLeft" } },
    { id: "lower-face", mesh: b, controls: { jaw: "jawOpen" } }
  ] });
  const result = binding.apply({ frameIndex: 2, controls: { blink: 0.9, jaw: 0.3 } });
  assert.equal(result.appliedTargets, 2);
  assert.equal(result.appliedMorphs, 2);
  assert.equal(a.morphTargetInfluences[2], 0.9);
  assert.equal(b.morphTargetInfluences[0], 0.3);
  assert.deepEqual(binding.getStatus(), { disposed: false, appliedFrames: 1, targetCount: 2, morphBindingCount: 2 });
});

test("applies a DH-56 generated facial-control frame to a host mesh", () => {
  const face = mesh();
  const controls = createDH56FacialRigControls({
    timeline: {
      durationMs: 500, frameRate: 24, frameCount: 1, sourceAudioSha256: "e".repeat(64),
      frames: [{ frameIndex: 0, timeMs: 0, viseme: "open", visemeStatus: "mapped" }]
    },
    rig: { id: "face-v1", controls: [
      { name: "jawOpen", min: 0, max: 1, neutral: 0 },
      { name: "mouthWide", min: 0, max: 1, neutral: 0 }
    ] },
    visemeControls: { open: { jawOpen: 0.75, mouthWide: 0.2 } }
  });
  const binding = createDH57MorphTargetBinding({ targets: [{ id: "avatar-face", mesh: face,
    controls: { jawOpen: "jawOpen", mouthWide: "mouthWide" } }] });
  const result = binding.apply(controls.frames[0]);
  assert.equal(face.morphTargetInfluences[0], 0.75);
  assert.equal(face.morphTargetInfluences[1], 0.2);
  assert.equal(result.appliedMorphs, 2);
});
