import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildDH68HumanReviewedTimeline } from "./dh68-human-reviewed-phoneme-timeline.mjs";
import {
  createDH69ReviewedMorphTimeline,
  createDH69ScenePlayer
} from "./dh69-reviewed-phoneme-to-morph-pipeline.mjs";

const loadJson = async name => JSON.parse(await readFile(new URL("./" + name, import.meta.url), "utf8"));
const [candidateMap, bindingManifest, modelManifest] = await Promise.all([
  loadJson("dh56-mandarin-darkstar-candidate-map.json"),
  loadJson("dh57-dark-star-channel-bindings.json"),
  loadJson("dh57-dark-star-model-manifest.json")
]);
const SOURCE_HASH = "d".repeat(64);

function dh67CandidateResult(symbols = ["b", "a"]) {
  const segments = symbols.map((candidatePhone, index) => ({
    status: "candidate",
    reviewRequired: true,
    approved: false,
    startMs: index * 100,
    endMs: (index + 1) * 100,
    candidatePhone,
    candidateTone: 4,
    meanConfidence: 0.94 - index * 0.02,
    minConfidence: 0.86,
    reviewState: "high_confidence_candidate",
    chunkIndices: [0]
  }));
  return {
    schema: "aivault.dh67.long-audio-candidate-inference.v1",
    sourceAudioSha256: SOURCE_HASH,
    durationMs: 1000,
    approvalStatus: "CANDIDATE_ONLY",
    humanReviewRequired: true,
    automaticAlignment: false,
    transcriptGenerated: false,
    rightsEvidence: {
      sourceType: "original_recording",
      evidenceRef: "dh67-source-rights-fixture",
      usageScope: "singing inference and evaluation",
      rightsConfirmed: true,
      consentConfirmed: true
    },
    modelVersion: "dh48-synthetic-fixture",
    modelWeightsSource: "AIVAULT_CPU_TRAINER",
    trainedWeightsVerified: false,
    sampleRateCompatibility: "NOT_VERIFIED",
    modelAccuracy: "NOT_VERIFIED",
    merged: { segments },
    uploaded: false,
    persisted: false
  };
}
function humanReview(candidateResult, { rejectIndex = null, needsReviewIndex = null, override = {} } = {}) {
  const decisions = candidateResult.merged.segments.map((segment, candidateIndex) => {
    const common = {
      candidateIndex,
      sourceAudioSha256: SOURCE_HASH,
      reviewer: "human-reviewer-fixture",
      evidenceRef: "human-review-session-fixture",
      reviewedAt: "2026-12-21T03:00:00Z",
      reviewMethod: "listen_waveform"
    };
    if (candidateIndex === rejectIndex) {
      return { ...common, decision: "reject", reason: "fixture rejected during listening review" };
    }
    if (candidateIndex === needsReviewIndex) {
      return { ...common, decision: "needs_review", reason: "fixture still needs a second review" };
    }
    const symbol = override[candidateIndex] ?? segment.candidatePhone;
    return {
      ...common,
      decision: "approve",
      symbol,
      syllableId: "syllable-ba-01",
      text: "爸",
      pinyin: "ba",
      tone: 4,
      startMs: segment.startMs,
      endMs: segment.endMs
    };
  });
  return buildDH68HumanReviewedTimeline(candidateResult, decisions);
}
function approvedProfileFixture(phones = ["b", "a"]) {
  const mappingSet = structuredClone(candidateMap);
  const samples = phones.map(phone => {
    const sampleId = "rights-sample-" + phone;
    const audioSha256 = phone === "b" ? "a".repeat(64) : "b".repeat(64);
    const entry = mappingSet.entries.find(item => item.phone === phone);
    if (!entry) throw new Error("fixture phone missing from DH-37 inventory: " + phone);
    Object.assign(entry, {
      status: "approved",
      reviewedBy: "profile-reviewer-fixture",
      reviewedAt: "2026-12-21T00:00:00Z",
      evidenceRef: sampleId,
      evidenceAudioSha256: audioSha256,
      evidenceSourceType: "explicit_consent",
      reviewMethod: "human_audio_video_review",
      rightsConfirmed: true,
      consentConfirmed: true
    });
    return {
      schemaVersion: "1.0.0",
      sampleId,
      audio: { sha256: audioSha256, durationMs: 1000, sampleRateHz: 16000, channels: 1, container: "wav" },
      rights: {
        basis: "explicit_consent",
        evidenceRef: "consent-evidence-" + phone,
        usageScope: "digital-human-viseme-calibration",
        consentConfirmed: true
      },
      recording: {
        language: "cmn-Hant-TW",
        speakerId: "speaker-" + phone,
        mode: "singing",
        recordedOn: "2026-12-21"
      },
      transcript: { text: "爸" },
      annotation: {
        status: "approved",
        units: [{ startMs: 0, endMs: 200, text: "爸", phone, tone: 4, confidence: 1 }],
        provenance: {
          annotatorId: "annotator-fixture",
          annotatedOn: "2026-12-21",
          reviewerId: "profile-reviewer-fixture",
          reviewedOn: "2026-12-21"
        }
      }
    };
  });
  return {
    mappingSet,
    corpusManifest: { schemaVersion: "1.0.0", datasetId: "dh69-approved-fixture", samples }
  };
}
function createReadyResult() {
  const dh68Result = humanReview(dh67CandidateResult());
  const profile = approvedProfileFixture();
  return createDH69ReviewedMorphTimeline({
    dh68Result,
    ...profile,
    bindingManifest,
    modelManifest
  });
}

test("blocks candidate-only DH-56 mappings from producing production morphs", () => {
  const result = createDH69ReviewedMorphTimeline({
    dh68Result: humanReview(dh67CandidateResult()),
    mappingSet: candidateMap,
    bindingManifest,
    modelManifest
  });
  assert.equal(result.status, "BLOCKED_NO_APPROVED_VISEME_MAPPING");
  assert.equal(result.mapping.mappingStatus, "NO_APPROVED_ENTRIES");
  assert.equal(result.morphTimelineReady, false);
  assert.equal(result.morphTimeline, undefined);
  assert.equal(result.uploaded, false);
  assert.equal(result.persisted, false);
});

test("builds a hash-bound DH-55 to DH-56 to DH-57 morph timeline from approved human profiles", () => {
  const result = createReadyResult();
  assert.equal(result.status, "READY_FOR_DH59_SCENE_ADAPTER");
  assert.equal(result.alignmentStatus, "human_reviewed_complete");
  assert.equal(result.mapping.mappingStatus, "APPROVED_ENTRIES_ONLY");
  assert.equal(result.mapping.approvedCount, 2);
  assert.equal(result.summary.reviewedPhoneCount, 2);
  assert.equal(result.summary.mappedPhones, 2);
  assert.equal(result.summary.unmappedPhones, 0);
  assert.equal(result.summary.unmappedFrames, 0);
  assert.equal(result.summary.morphFrameCount, 30);
  assert.equal(result.summary.morphBindingCount, bindingManifest.bindings.length);
  assert.equal(result.morphTimelineReady, true);
  assert.equal(result.readyForDH59, true);
  assert.equal(result.playbackReady, false);
  assert.equal(result.rendererApplied, false);
  assert.equal(result.meshDeformed, false);
  assert.equal(result.audioPlayback, false);
  assert.equal(result.summary.pitchOverlayProvided, false);
  assert.equal(result.sourceAudioSha256, SOURCE_HASH);
});

test("loads the pinned GLB scene adapter and applies a reviewed morph frame", () => {
  const result = createReadyResult();
  const meshes = modelManifest.nodes.map(node => ({
    name: node.nodeId,
    isMesh: true,
    morphTargetDictionary: Object.fromEntries(node.morphTargets.map(target => [target.name, target.index])),
    morphTargetInfluences: node.morphTargets.map(target => target.defaultWeight ?? 0)
  }));
  const gltf = { scene: { traverse(callback) { meshes.forEach(callback); } } };
  const scene = createDH69ScenePlayer({
    dh69Result: result,
    gltf,
    modelManifest,
    bindingManifest,
    assetGitBlobSha1: modelManifest.asset.gitBlobSha1
  });
  const applied = scene.player.applyAtAudioTime(150);
  assert.equal(scene.resolvedNodeCount, modelManifest.nodes.length);
  assert.equal(scene.verifiedBindingCount, bindingManifest.bindings.length);
  assert.equal(applied.appliedNodeCount, modelManifest.nodes.length);
  assert.ok(applied.appliedMorphWeightCount > 0);
  assert.equal(scene.playbackStarted, false);
  assert.equal(scene.rendererApplied, false);
  assert.ok(meshes.some(mesh => mesh.morphTargetInfluences.some(weight => weight > 0)));
});

test("blocks partial DH-68 timelines unless preview is explicitly allowed", () => {
  const dh68Result = humanReview(dh67CandidateResult(), { rejectIndex: 1 });
  assert.equal(dh68Result.alignmentStatus, "human_reviewed_partial");
  assert.throws(() => createDH69ReviewedMorphTimeline({
    dh68Result, ...approvedProfileFixture(), bindingManifest, modelManifest
  }), /DH69_PARTIAL_ALIGNMENT_REQUIRES_EXPLICIT_ALLOW/);
  const preview = createDH69ReviewedMorphTimeline({
    dh68Result, ...approvedProfileFixture(), bindingManifest, modelManifest, allowPartial: true
  });
  assert.equal(preview.status, "PARTIAL_REVIEWED_PREVIEW_ONLY");
  assert.equal(preview.morphTimelineReady, false);
  assert.equal(preview.readyForDH59, false);
  assert.ok(preview.morphTimeline);
});

test("blocks phones without an approved profile even when the DH-68 review is complete", () => {
  const dh68Result = humanReview(dh67CandidateResult(["b", "n"]));
  const result = createDH69ReviewedMorphTimeline({
    dh68Result, ...approvedProfileFixture(["b", "a"]), bindingManifest, modelManifest
  });
  assert.equal(result.status, "BLOCKED_UNMAPPED_PHONES");
  assert.equal(result.morphTimelineReady, false);
  assert.deepEqual(result.unmappedPhones, ["n"]);
  assert.equal(result.summary.unmappedPhones, 1);
});

test("rejects source-audio mismatch between DH-68 and the singing contour timeline", () => {
  assert.throws(() => createDH69ReviewedMorphTimeline({
    dh68Result: humanReview(dh67CandidateResult()),
    ...approvedProfileFixture(),
    bindingManifest,
    modelManifest,
    singingTimeline: {
      durationMs: 1000,
      sourceAudioSha256: "e".repeat(64),
      events: []
    }
  }), /DH69_SINGING_TIMELINE_PROVENANCE_MISMATCH/);
});

test("rejects a DH-56 binding inventory for a different GLB asset", () => {
  const wrongBindings = { ...bindingManifest, assetGitBlobSha1: "f".repeat(40) };
  assert.throws(() => createDH69ReviewedMorphTimeline({
    dh68Result: humanReview(dh67CandidateResult()),
    ...approvedProfileFixture(),
    bindingManifest: wrongBindings,
    modelManifest
  }), /DH69_DARKSTAR_ASSET_FINGERPRINT_MISMATCH/);
});

test("refuses to bind an unready morph timeline to a GLB scene", () => {
  assert.throws(() => createDH69ScenePlayer({
    dh69Result: {
      schema: "aivault.dh69.reviewed-viseme-morph-timeline.v1",
      morphTimelineReady: false,
      readyForDH59: false
    }
  }), /DH69_MORPH_TIMELINE_NOT_READY_FOR_SCENE/);
});

test("rejects a DH-68 draft that still contains needs-review candidates", () => {
  const dh68Result = humanReview(dh67CandidateResult(), { needsReviewIndex: 0 });
  assert.equal(dh68Result.alignmentStatus, "draft_needs_review");
  assert.equal(dh68Result.exportable, false);
  assert.throws(() => createDH69ReviewedMorphTimeline({
    dh68Result, ...approvedProfileFixture(), bindingManifest, modelManifest
  }), /DH69_DH68_RESULT_NOT_EXPORTABLE/);
});
