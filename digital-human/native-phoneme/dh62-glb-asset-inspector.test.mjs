import test from "node:test";
import assert from "node:assert/strict";
import { inspectDH62GlbAsset } from "./dh62-glb-asset-inspector.mjs";

function makeGlb(document) {
  const json = new TextEncoder().encode(JSON.stringify(document));
  const paddedLength = Math.ceil(json.length / 4) * 4;
  const total = 12 + 8 + paddedLength;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, paddedLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  bytes.fill(0x20, 20);
  bytes.set(json, 20);
  return bytes;
}

test("reports actual named facial morph targets, skins and weight animation channels", () => {
  const bytes = makeGlb({
    asset: { version: "2.0" },
    scenes: [{}],
    nodes: [{ name: "Head" }],
    meshes: [{
      name: "Face",
      extras: { targetNames: ["jawOpen", "mouthSmileLeft", "blink"] },
      primitives: [{ targets: [{}, {}, {}] }]
    }],
    skins: [{ joints: [0] }],
    animations: [{ channels: [
      { target: { path: "weights" } },
      { target: { path: "translation" } }
    ] }]
  });
  const result = inspectDH62GlbAsset(bytes);
  assert.equal(result.hasMorphTargets, true);
  assert.equal(result.hasNamedFacialMorphTargets, true);
  assert.equal(result.morphTargetCount, 3);
  assert.deepEqual(result.facialMorphNameMatches, ["jawOpen", "mouthSmileLeft", "blink"]);
  assert.equal(result.skinCount, 1);
  assert.equal(result.weightAnimationChannelCount, 1);
});

test("does not invent facial controls when targets are unnamed", () => {
  const result = inspectDH62GlbAsset(makeGlb({
    asset: { version: "2.0" },
    meshes: [{ primitives: [{ targets: [{}, {}] }] }]
  }));
  assert.equal(result.hasMorphTargets, true);
  assert.equal(result.hasNamedFacialMorphTargets, false);
  assert.deepEqual(result.morphTargetNames, []);
});

test("rejects invalid GLB magic and declared lengths", () => {
  const invalidMagic = makeGlb({ asset: { version: "2.0" } });
  invalidMagic[0] = 0;
  assert.throws(() => inspectDH62GlbAsset(invalidMagic), /DH62_GLB_MAGIC_INVALID/);
  const invalidLength = makeGlb({ asset: { version: "2.0" } });
  new DataView(invalidLength.buffer).setUint32(8, invalidLength.length + 4, true);
  assert.throws(() => inspectDH62GlbAsset(invalidLength), /DH62_GLB_LENGTH_MISMATCH/);
});

test("rejects truncated files and missing JSON chunks", () => {
  assert.throws(() => inspectDH62GlbAsset(new Uint8Array(8)), /DH62_GLB_TOO_SHORT/);
  const bytes = makeGlb({ asset: { version: "2.0" } });
  new DataView(bytes.buffer).setUint32(16, 0x004e4942, true);
  assert.throws(() => inspectDH62GlbAsset(bytes), /DH62_GLB_JSON_CHUNK_REQUIRED/);
});
