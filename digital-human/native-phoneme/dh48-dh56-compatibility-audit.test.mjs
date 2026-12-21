import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { auditDH48DH56Compatibility } from "./dh48-dh56-compatibility-audit.mjs";
const load = name => readFile(new URL("./" + name, import.meta.url), "utf8").then(JSON.parse);
const [mappingSet, bindingManifest, modelManifest] = await Promise.all([
  load("dh56-mandarin-darkstar-candidate-map.json"),
  load("dh57-dark-star-channel-bindings.json"),
  load("dh57-dark-star-model-manifest.json")
]);

test("audits the complete DH-48 to DH-56 crosswalk without approving mappings", () => {
  const result = auditDH48DH56Compatibility({ mappingSet, bindingManifest, modelManifest });
  assert.equal(result.auditOnly, true);
  assert.equal(result.productionEligible, false);
  assert.equal(result.mappingStatus, "CANDIDATE_NOT_APPROVED");
  assert.equal(result.inventory.dh56PhoneEntries, 66);
  assert.equal(result.inventory.dh56ProfileCount, 27);
  assert.equal(result.inventory.dh56StatusCounts.candidate, 66);
  assert.equal(result.inventory.dh56StatusCounts.approved, 0);
  assert.equal(result.inventory.dh48ActiveNonSilenceChannels, 13);
  assert.deepEqual(result.inventory.dh48UnusedNonSilenceChannels, ["TH"]);
  assert.deepEqual(result.compatibility.channelsWithMultipleDH56Profiles,
    ["kk", "SS", "aa", "E", "I", "O", "U"]);
  assert.deepEqual(result.compatibility.channelsWithOneDH56Profile,
    ["PP", "FF", "DD", "CH", "nn", "RR"]);
  assert.deepEqual(result.compatibility.unmappedPhones, []);
  assert.equal(result.compatibility.directChannelToProfileAdapterSafe, false);
  assert.equal(result.inventory.glbBindingCount, 27);
  assert.equal(result.inventory.faceMorphTargetCount, 65);
  assert.equal(result.inventory.teethMorphTargetCount, 31);
  assert.ok(result.channelAudit.find(item => item.channel === "sil").phoneCount > 0);
});

test("rejects candidate, binding and model manifests with different pinned fingerprints", () => {
  const bad = structuredClone(bindingManifest);
  bad.assetGitBlobSha1 = "f".repeat(40);
  assert.throws(() => auditDH48DH56Compatibility({ mappingSet, bindingManifest: bad, modelManifest }),
    error => error.code === "DH48_DH56_ASSET_FINGERPRINT_MISMATCH");
});

test("rejects a binding whose morph target name differs from the pinned model manifest", () => {
  const bad = structuredClone(bindingManifest);
  bad.bindings[0].targetName = "NOT_THE_PINNED_TARGET";
  assert.throws(() => auditDH48DH56Compatibility({ mappingSet, bindingManifest: bad, modelManifest }),
    error => error.code === "DH48_DH56_BINDING_TARGET_MISMATCH_face_ae_aa");
});
