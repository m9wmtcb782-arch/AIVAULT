import test from "node:test";
import assert from "node:assert/strict";
import { createDH60MorphTargetAdapter, DH60_SCHEMA } from "./dh60-viseme-morph-target-adapter.mjs";

const rig = () => [{
  morphTargetDictionary: { mouthClose: 0, jawOpen: 1, smileLeft: 2 },
  morphTargetInfluences: [0, 0, 0]
}];
const mapping = {
  PP: [{ meshIndex: 0, targetName: "mouthClose", gain: 1 }],
  aa: [{ meshIndex: 0, targetName: "jawOpen", gain: 0.9 }],
  E: [{ meshIndex: 0, targetName: "jawOpen", gain: 0.4 }],
  I: [{ meshIndex: 0, targetName: "smileLeft", gain: 0.5 }]
};

test("maps viseme channels to explicitly configured morph targets", () => {
  const meshes = rig();
  const adapter = createDH60MorphTargetAdapter(meshes, mapping);
  const result = adapter.applyVisemeChannels({ PP: 0.8, aa: 0.5, I: 0.4 }, {
    sourceAudioSha256: "a".repeat(64), reviewBatchId: "dh60-test"
  });
  assert.equal(result.schema, DH60_SCHEMA);
  assert.equal(meshes[0].morphTargetInfluences[0], 0.8);
  assert.equal(meshes[0].morphTargetInfluences[1], 0.45);
  assert.equal(meshes[0].morphTargetInfluences[2], 0.2);
  assert.equal(result.reviewBatchId, "dh60-test");
});

test("sums contributions from multiple channels and clamps at one", () => {
  const meshes = rig();
  const adapter = createDH60MorphTargetAdapter(meshes, mapping);
  adapter.applyVisemeChannels({ aa: 1, E: 1 });
  assert.equal(meshes[0].morphTargetInfluences[1], 1);
});

test("clears previously active managed targets when channels disappear", () => {
  const meshes = rig();
  const adapter = createDH60MorphTargetAdapter(meshes, mapping);
  adapter.applyVisemeChannels({ PP: 1, aa: 1 });
  adapter.applyVisemeChannels({});
  assert.deepEqual(meshes[0].morphTargetInfluences, [0, 0, 0]);
});

test("reset and dispose neutralize managed targets", () => {
  const meshes = rig();
  const adapter = createDH60MorphTargetAdapter(meshes, mapping);
  adapter.applyVisemeChannels({ PP: 1, aa: 1 });
  adapter.reset();
  assert.deepEqual(meshes[0].morphTargetInfluences, [0, 0, 0]);
  adapter.applyVisemeChannels({ I: 1 });
  adapter.dispose();
  assert.deepEqual(meshes[0].morphTargetInfluences, [0, 0, 0]);
  assert.throws(() => adapter.applyVisemeChannels({ PP: 1 }), { code: "DH60_ADAPTER_DISPOSED" });
});

test("rejects unknown morph targets before changing the rig", () => {
  const meshes = rig();
  assert.throws(() => createDH60MorphTargetAdapter(meshes, {
    PP: [{ meshIndex: 0, targetName: "missing", gain: 1 }]
  }), { code: "DH60_MORPH_TARGET_NOT_FOUND" });
  assert.deepEqual(meshes[0].morphTargetInfluences, [0, 0, 0]);
});

test("rejects invalid gains and non-finite channel values", () => {
  assert.throws(() => createDH60MorphTargetAdapter(rig(), {
    PP: [{ meshIndex: 0, targetName: "mouthClose", gain: 3 }]
  }), { code: "DH60_TARGET_MAPPING_INVALID" });
  const adapter = createDH60MorphTargetAdapter(rig(), mapping);
  assert.throws(() => adapter.applyVisemeChannels({ PP: NaN }), { code: "DH60_CHANNEL_VALUE_INVALID" });
});

test("supports multiple meshes with independent morph target indices", () => {
  const meshes = [
    { morphTargetDictionary: { jawOpen: 0 }, morphTargetInfluences: [0] },
    { morphTargetDictionary: { jawOpen: 0 }, morphTargetInfluences: [0] }
  ];
  const adapter = createDH60MorphTargetAdapter(meshes, {
    aa: [
      { meshIndex: 0, targetName: "jawOpen", gain: 0.5 },
      { meshIndex: 1, targetName: "jawOpen", gain: 1 }
    ]
  });
  adapter.applyVisemeChannels({ aa: 0.8 });
  assert.equal(meshes[0].morphTargetInfluences[0], 0.4);
  assert.equal(meshes[1].morphTargetInfluences[0], 0.8);
});

test("does not mutate caller mapping", () => {
  const config = structuredClone(mapping);
  const before = JSON.stringify(config);
  createDH60MorphTargetAdapter(rig(), config).applyVisemeChannels({ PP: 0.5 });
  assert.equal(JSON.stringify(config), before);
});
