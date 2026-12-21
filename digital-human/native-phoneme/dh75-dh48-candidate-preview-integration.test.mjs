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

const sourceAudioSha256 = "b".repeat(64);
const checkpointSha256 = "c".repeat(64);
const acousticMethod = "DH75_DH79_DH78_CTC_PHONE_POSTERIORS";
const pipelineMethod = "DH75_DH79_DH78_CTC_TO_DH74_KNOWN_SINGING_ALIGNMENT";

function makeDh75Candidate(symbols = ["b", "a"]) {
  const phoneInventory = [...new Set(symbols)];
  const segments = symbols.map((symbol, index) => {
    const startMs = index * 120;
    const endMs = (index + 1) * 120;
    return {
      index, symbol, phoneId: index + 1, syllableId: "syllable-" + index,
      text: "字", tone: 1, startFrame: index * 12, endFrame: (index + 1) * 12,
      startMs, endMs, durationFrames: 12, durationMs: 120,
      meanFramePosterior: 0.8, durationEvidence: "OBSERVED_DURATION",
      requiresHumanReview: true
    };
  });
  return {
    schemaVersion: "1.0.0",
    method: pipelineMethod,
    sourceAudioSha256,
    durationMs: symbols.length * 120,
    acoustic: {
      schemaVersion: "1.0.0",
      method: acousticMethod,
      sourceAudioSha256,
      durationMs: symbols.length * 120,
      hopMs: 10,
      frameTimesMs: Array.from({ length: symbols.length * 12 }, (_, i) => i * 10 + 5),
      phoneInventory,
      frameProbabilities: Array.from({ length: symbols.length * 12 }, () => phoneInventory.map(() => 1 / phoneInventory.length)),
      blankProbabilities: Array.from({ length: symbols.length * 12 }, () => 0),
      checkpointSha256,
      modelArchitecture: "AIVAULT_DH78_CTC_MLP_V1",
      modelInputDim: 46,
      modelTrainingVerified: false,
      modelInference: true,
      requiresHumanReview: true,
      uploaded: false
    },
    alignment: {
      schemaVersion: "1.0.0",
      method: "DH74_MONOTONIC_DURATION_CONSTRAINED_SINGING_ALIGNMENT",
      sourceAudioSha256,
      durationMs: symbols.length * 120,
      hopMs: 10,
      phonemes: segments,
      summary: {
        phonemeCount: segments.length,
        frameCount: symbols.length * 12,
        coveredFrames: symbols.length * 12,
        meanFramePosterior: 0.8
      },
      alignmentStatus: "candidate_requires_human_review",
      acousticEmissionSource: "CALLER_SUPPLIED_FRAME_POSTERIORS",
      durationModel: "DH83_LOGNORMAL_PHONE_DURATION",
      modelInference: false,
      automaticAlignmentCandidate: true,
      sourceTimelineMutated: false
    },
    status: "CANDIDATE_REQUIRES_HUMAN_REVIEW",
    automaticLyricRecognition: false,
    modelInference: true,
    uploaded: false,
    limitations: [
      "CTC known-phone alignment is a candidate and requires human review.",
      "Model training and held-out singer evaluation are not independently verified."
    ]
  };
}

test("converts DH75 timed CTC phones into DH48 and DH56 candidate preview without relabelling as DH47", () => {
  const dh75 = makeDh75Candidate(["b", "a"]);
  const original = structuredClone(dh75);
  const dh48 = buildDH48VisemeTimeline(dh75);

  assert.deepEqual(dh48.phones.map(phone => phone.phone), ["b", "a"]);
  assert.deepEqual(dh48.phones.map(phone => phone.viseme), ["PP", "aa"]);
  assert.deepEqual(dh48.phones.map(phone => phone.syllableId), ["syllable-0", "syllable-1"]);
  assert.equal(dh48.sourceAudioSha256, sourceAudioSha256);
  assert.equal(dh48.sourceAlignmentSchema, null);
  assert.equal(dh48.sourceAlignmentMethod, pipelineMethod);
  assert.equal(dh48.sourceAlignmentVersion, "1.0.0");
  assert.equal(dh48.sourceAlignmentStatus, "CANDIDATE_REQUIRES_HUMAN_REVIEW");
  assert.equal(dh48.sourceModelVersion, "AIVAULT_DH78_CTC_MLP_V1");
  assert.equal(dh48.sourceModelSha256, checkpointSha256);
  assert.equal(dh48.sourceModelTrainingVerified, false);
  assert.equal(dh48.candidateOnly, true);
  assert.equal(dh48.productionEligible, false);
  assert.deepEqual(dh75, original);

  const preview = createDH48DH56CandidatePreview({
    dh48Timeline: dh48, mappingSet, bindingManifest, modelManifest,
    includeCandidates: true
  });
  assert.equal(preview.status, "PREVIEW_ONLY_CANDIDATES_INCLUDED");
  assert.equal(preview.previewOnly, true);
  assert.equal(preview.productionEligible, false);
  assert.deepEqual(preview.phoneEvents.map(event => event.phone), ["b", "a"]);
  assert.ok(preview.phoneEvents.every(event => event.mappingDecisionStatus === "candidate"));
  assert.equal(preview.sourceAudioSha256, sourceAudioSha256);
});

test("blocks DH75 phone symbols not covered by the explicit DH48 rule map", () => {
  assert.throws(
    () => buildDH48VisemeTimeline(makeDh75Candidate(["AE"])),
    error => error.code === "DH48_PHONE_UNMAPPED"
  );
});

test("rejects a DH75 envelope with mismatched audio provenance", () => {
  const value = makeDh75Candidate(["b"]);
  value.acoustic.sourceAudioSha256 = "d".repeat(64);
  assert.throws(
    () => buildDH48VisemeTimeline(value),
    error => error.code === "DH48_DH75_PROVENANCE_OR_SHAPE_INVALID"
  );
});

test("rejects DH75 duration overrides and non-candidate status", () => {
  const value = makeDh75Candidate(["b"]);
  assert.throws(
    () => buildDH48VisemeTimeline(value, { durationSeconds: 1 }),
    error => error.code === "DH48_DH75_DURATION_OVERRIDE_FORBIDDEN"
  );
  const approved = makeDh75Candidate(["b"]);
  approved.status = "PRODUCTION_APPROVED";
  assert.throws(
    () => buildDH48VisemeTimeline(approved),
    error => error.code === "DH48_ALIGNMENT_SCHEMA_UNSUPPORTED"
  );
});

test("rejects DH75 segments outside the source audio duration", () => {
  const value = makeDh75Candidate(["b"]);
  value.alignment.phonemes[0].endMs = 200;
  assert.throws(
    () => buildDH48VisemeTimeline(value),
    error => error.code === "DH48_DH75_PHONEME_INVALID"
  );
});


test("rejects malformed DH75 posterior rows before phone-to-viseme mapping", () => {
  const value = makeDh75Candidate(["b", "a"]);
  value.acoustic.frameProbabilities[0] = [0.2, 0.2];
  assert.throws(
    () => buildDH48VisemeTimeline(value),
    error => error.code === "DH48_DH75_PROVENANCE_OR_SHAPE_INVALID"
  );
});
