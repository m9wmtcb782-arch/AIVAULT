import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildDH48VisemeTimeline } from "./dh48-native-viseme-bridge.mjs";
import { createDH48DH56CandidatePreview } from "./dh48-dh56-candidate-preview-adapter.mjs";

const load = name => readFile(new URL("./" + name, import.meta.url), "utf8").then(JSON.parse);
const [mappingSet, bindingManifest, modelManifest] = await Promise.all([
  load("dh56-mandarin-darkstar-candidate-map.json"),
  load("dh57-dark-star-channel-bindings.json"),
  load("dh57-dark-star-model-manifest.json")
]);
const sourceAudioSha256 = "a".repeat(64);

function makeTimeline(phones) {
  const segments = phones.map((phone, index) => ({
    phone, startMs: index * 100, endMs: (index + 1) * 100,
    char: "字", pinyin: "zi", tone: 4, meanScore: 0.8, frameCount: 5
  }));
  return buildDH48VisemeTimeline({
    schema: "aivault.dh47.forced-alignment.v1",
    modelVersion: "synthetic-test-fixture-not-trained",
    sourceAudioSha256,
    segments
  }, { durationSeconds: phones.length / 10 });
}
const build = (dh48Timeline, options = {}) => createDH48DH56CandidatePreview({
  dh48Timeline, mappingSet, bindingManifest, modelManifest,
  includeCandidates: true, ...options
});

test("preserves phone identity when DH-48 aggregate channels combine different DH-56 profiles", () => {
  const result = build(makeTimeline(["g", "h", "sh", "s"]));
  assert.equal(result.status, "PREVIEW_ONLY_CANDIDATES_INCLUDED");
  assert.equal(result.previewOnly, true);
  assert.equal(result.productionEligible, false);
  assert.equal(result.requiresDH68HumanReview, true);
  assert.equal(result.requiresDH70MappingEvidence, true);
  assert.deepEqual(result.phoneEvents.map(event => event.dh48Viseme), ["kk", "kk", "SS", "SS"]);
  assert.deepEqual(result.phoneEvents.map(event => event.dh56Profile),
    ["velar_consonant", "glottal_fricative", "palatal_affricate", "sibilant"]);
  assert.ok(result.phoneEvents.every(event => event.mappingDecisionStatus === "candidate"));

  const frameAt = ms => result.faceControlTimeline.frames.find(frame => Math.abs(frame.timeMs - ms) < 1e-8);
  assert.equal(frameAt(33.333333333333336).controls.face_kg, 0.75);
  assert.equal(frameAt(33.333333333333336).controls.face_h_est, 0);
  assert.equal(frameAt(133.33333333333334).controls.face_h_est, 0.6);
  assert.equal(frameAt(133.33333333333334).controls.face_kg, 0);
  assert.equal(frameAt(233.33333333333334).controls.face_sh_ch, 0.75);
  assert.equal(frameAt(233.33333333333334).controls.face_s, 0);
  assert.equal(frameAt(333.3333333333333).controls.face_s, 0.8);
  assert.equal(frameAt(333.3333333333333).controls.face_sh_ch, 0);

  assert.equal(result.morphTimeline.previewOnly, true);
  assert.equal(result.morphTimeline.productionEligible, false);
  assert.equal(result.morphTimeline.frames[1].nodes[0].weights[12], 0.75);
  assert.equal(result.sourceAudioSha256, sourceAudioSha256);
});

test("blocks the entire preview when DH-48 emits a phone missing from DH-56", () => {
  const result = build(makeTimeline(["yi"]));
  assert.equal(result.status, "BLOCKED_UNMAPPED_OR_REJECTED_PHONES");
  assert.deepEqual(result.blockedPhones, ["yi"]);
  assert.equal(result.faceControlTimeline, null);
  assert.equal(result.morphTimeline, null);
});

test("requires explicit candidate preview mode", () => {
  assert.throws(() => createDH48DH56CandidatePreview({
    dh48Timeline: makeTimeline(["g"]), mappingSet, bindingManifest, modelManifest
  }), error => error.code === "DH48_DH56_EXPLICIT_CANDIDATE_PREVIEW_REQUIRED");
});

test("rejects a mismatched pinned Dark Star asset", () => {
  const bad = structuredClone(modelManifest);
  bad.asset.gitBlobSha1 = "f".repeat(40);
  assert.throws(() => build(makeTimeline(["g"]), { modelManifest: bad }),
    error => error.code === "DH48_DH56_ASSET_FINGERPRINT_MISMATCH");
});

test("does not mutate source alignment or mapping registry", () => {
  const timeline = makeTimeline(["g", "h"]);
  const originalTimeline = structuredClone(timeline);
  const originalMap = structuredClone(mappingSet);
  build(timeline);
  assert.deepEqual(timeline, originalTimeline);
  assert.deepEqual(mappingSet, originalMap);
});
