import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { INITIALS, FINALS } from "./dh37-native-phoneme-core.mjs";
import { createDH55PhonemeVisemeTimeline } from "./dh55-phoneme-viseme-sync.mjs";
import { createDH56FacialRigControls } from "./dh56-facial-rig-controls.mjs";
import { createDH57GltfMorphTimeline } from "./dh57-gltf-morph-target-adapter.mjs";
import {
  compileDH56MandarinVisemeMap,
  validateDH56MandarinVisemeMap
} from "./dh56-mandarin-darkstar-profile-map.mjs";

const mappingSet = JSON.parse(readFileSync(new URL("./dh56-mandarin-darkstar-candidate-map.json", import.meta.url), "utf8"));
const bindingManifest = JSON.parse(readFileSync(new URL("./dh57-dark-star-channel-bindings.json", import.meta.url), "utf8"));
const modelManifest = JSON.parse(readFileSync(new URL("./dh57-dark-star-model-manifest.json", import.meta.url), "utf8"));

function corpusFixture(phone = "b", overrides = {}) {
  const sample = {
    schemaVersion: "1.0.0",
    sampleId: "rights-cleared-fixture-sample-01",
    audio: { sha256: "a".repeat(64), durationMs: 1000, sampleRateHz: 16000, channels: 1, container: "wav" },
    rights: {
      basis: "explicit_consent",
      evidenceRef: "consent-evidence-fixture-01",
      usageScope: "digital-human-viseme-calibration",
      consentConfirmed: true
    },
    recording: {
      language: "cmn-Hant-TW",
      speakerId: "speaker-fixture-01",
      mode: "singing",
      recordedOn: "2026-12-21"
    },
    transcript: { text: "爸" },
    annotation: {
      status: "approved",
      units: [{ startMs: 0, endMs: 200, text: "爸", phone, tone: 4, confidence: 1 }],
      provenance: {
        annotatorId: "annotator-fixture-01",
        annotatedOn: "2026-12-21",
        reviewerId: "reviewer-fixture-01",
        reviewedOn: "2026-12-21"
      }
    },
    ...overrides
  };
  return {
    schemaVersion: "1.0.0",
    datasetId: "aivault-test-corpus",
    samples: [sample]
  };
}

function approvedCopy(phone = "b") {
  const copy = structuredClone(mappingSet);
  const entry = copy.entries.find(item => item.phone === phone);
  Object.assign(entry, {
    status: "approved",
    reviewedBy: "reviewer-fixture-01",
    reviewedAt: "2026-12-21T00:00:00Z",
    evidenceRef: "rights-cleared-fixture-sample-01",
    evidenceAudioSha256: "a".repeat(64),
    evidenceSourceType: "explicit_consent",
    reviewMethod: "human_audio_video_review",
    rightsConfirmed: true,
    consentConfirmed: true
  });
  return { mappingSet: copy, corpusManifest: corpusFixture(phone) };
}

test("candidate registry covers the complete DH-37 initial/final inventory without claiming approval", () => {
  const expected = new Set([...INITIALS, ...FINALS, "sil", "sp", "pau"]);
  assert.equal(mappingSet.entries.length, expected.size);
  assert.deepEqual(new Set(mappingSet.entries.map(item => item.phone)), expected);
  const checked = validateDH56MandarinVisemeMap(mappingSet, bindingManifest);
  assert.equal(checked.valid, true);
  assert.equal(checked.approvedCount, 0);
  assert.equal(checked.candidateCount, expected.size);
});

test("does not emit candidate rules into production DH-55/DH-56 maps by default", () => {
  const result = compileDH56MandarinVisemeMap(mappingSet, bindingManifest);
  assert.deepEqual(result.visemeMap, {});
  assert.deepEqual(result.visemeControls, {});
  assert.equal(result.mappingStatus, "NO_APPROVED_ENTRIES");
  assert.equal(result.summary.candidateCount, mappingSet.entries.length);
});

test("allows candidate preview only with an explicit preview flag", () => {
  const result = compileDH56MandarinVisemeMap(mappingSet, bindingManifest, { includeCandidates: true });
  assert.equal(result.mappingStatus, "PREVIEW_ONLY_CANDIDATES_INCLUDED");
  assert.equal(Object.keys(result.visemeMap).length, mappingSet.entries.length);
  assert.equal(result.visemeMap.b, "bilabial_closure");
  assert.equal(result.visemeControls.bilabial_closure.face_mpb_up, 0.8);
  assert.equal(result.visemeControls.bilabial_closure.face_mpb_down, 0.8);
  assert.equal(result.visemeControls.bilabial_closure.teeth_mpb, 0.8);
});

test("emits only entries backed by an approved DH-39 singing sample with matching rights and hash", () => {
  const { mappingSet: approved, corpusManifest } = approvedCopy();
  const result = compileDH56MandarinVisemeMap(approved, bindingManifest, { corpusManifest });
  assert.deepEqual(result.visemeMap, { b: "bilabial_closure" });
  assert.deepEqual(Object.keys(result.visemeControls), ["bilabial_closure"]);
  assert.equal(result.mappingStatus, "APPROVED_ENTRIES_ONLY");
  assert.equal(result.summary.approvedCount, 1);
  assert.equal(result.summary.emittedPhoneCount, 1);
});

test("rejects approved mappings without reviewer, evidence hash, rights or consent", () => {
  const missingReviewer = approvedCopy();
  delete missingReviewer.mappingSet.entries.find(item => item.phone === "b").reviewedBy;
  assert.throws(() => compileDH56MandarinVisemeMap(missingReviewer.mappingSet, bindingManifest, { corpusManifest: missingReviewer.corpusManifest }), /APPROVAL_EVIDENCE_INCOMPLETE/);
  const missingRights = approvedCopy();
  missingRights.mappingSet.entries.find(item => item.phone === "b").rightsConfirmed = false;
  assert.throws(() => compileDH56MandarinVisemeMap(missingRights.mappingSet, bindingManifest, { corpusManifest: missingRights.corpusManifest }), /APPROVAL_EVIDENCE_INCOMPLETE/);
  const missingConsent = approvedCopy();
  missingConsent.mappingSet.entries.find(item => item.phone === "b").consentConfirmed = false;
  assert.throws(() => compileDH56MandarinVisemeMap(missingConsent.mappingSet, bindingManifest, { corpusManifest: missingConsent.corpusManifest }), /APPROVAL_EVIDENCE_INCOMPLETE/);
});

test("requires a matching DH-39 corpus sample, singing mode, approved annotation and the mapped phone", () => {
  const noCorpus = approvedCopy();
  assert.throws(() => compileDH56MandarinVisemeMap(noCorpus.mappingSet, bindingManifest), /APPROVED_CORPUS_REQUIRED/);
  const speechOnly = approvedCopy();
  speechOnly.corpusManifest.samples[0].recording.mode = "speech";
  assert.throws(() => compileDH56MandarinVisemeMap(speechOnly.mappingSet, bindingManifest, { corpusManifest: speechOnly.corpusManifest }), /CORPUS_LANGUAGE_OR_MODE_MISMATCH/);
  const draft = approvedCopy();
  draft.corpusManifest.samples[0].annotation.status = "draft";
  assert.throws(() => compileDH56MandarinVisemeMap(draft.mappingSet, bindingManifest, { corpusManifest: draft.corpusManifest }), /CORPUS_ANNOTATION_NOT_APPROVED/);
  const wrongPhone = approvedCopy();
  wrongPhone.corpusManifest.samples[0].annotation.units[0].phone = "a";
  assert.throws(() => compileDH56MandarinVisemeMap(wrongPhone.mappingSet, bindingManifest, { corpusManifest: wrongPhone.corpusManifest }), /CORPUS_PHONE_NOT_ANNOTATED/);
  const wrongScope = approvedCopy();
  wrongScope.corpusManifest.samples[0].rights.usageScope = "transcription-only";
  assert.throws(() => compileDH56MandarinVisemeMap(wrongScope.mappingSet, bindingManifest, { corpusManifest: wrongScope.corpusManifest }), /CORPUS_USAGE_SCOPE_MISMATCH/);
  const wrongHash = approvedCopy();
  wrongHash.corpusManifest.samples[0].audio.sha256 = "c".repeat(64);
  assert.throws(() => compileDH56MandarinVisemeMap(wrongHash.mappingSet, bindingManifest, { corpusManifest: wrongHash.corpusManifest }), /CORPUS_AUDIO_HASH_MISMATCH/);
});

test("rejects unknown DH-37 phones, duplicate phones and missing profile references", () => {
  const unknown = structuredClone(mappingSet);
  unknown.entries.push({ phone: "not-a-phone", viseme: "silence", status: "candidate", sourceType: "linguistic_hypothesis", rationale: "fixture" });
  assert.throws(() => compileDH56MandarinVisemeMap(unknown, bindingManifest), /PHONE_NOT_IN_DH37_INVENTORY/);
  const duplicate = structuredClone(mappingSet);
  duplicate.entries.push({ ...duplicate.entries[0] });
  assert.throws(() => compileDH56MandarinVisemeMap(duplicate, bindingManifest), /DUPLICATE_PHONE/);
  const missing = structuredClone(mappingSet);
  missing.entries[0].viseme = "missing_profile";
  assert.throws(() => compileDH56MandarinVisemeMap(missing, bindingManifest), /PROFILE_NOT_FOUND/);
});

test("rejects unbound controls, out-of-range weights and a mismatched avatar asset", () => {
  const badChannel = structuredClone(mappingSet);
  badChannel.profiles.bilabial_closure.unbound_target = 0.5;
  assert.throws(() => compileDH56MandarinVisemeMap(badChannel, bindingManifest), /PROFILE_CONTROL_INVALID/);
  const badWeight = structuredClone(mappingSet);
  badWeight.profiles.bilabial_closure.face_mpb_up = 1.5;
  assert.throws(() => compileDH56MandarinVisemeMap(badWeight, bindingManifest), /PROFILE_CONTROL_INVALID/);
  const wrongAsset = structuredClone(mappingSet);
  wrongAsset.assetGitBlobSha1 = "0".repeat(40);
  assert.throws(() => compileDH56MandarinVisemeMap(wrongAsset, bindingManifest), /ASSET_FINGERPRINT_MISMATCH/);
});

test("approved Mandarin bilabial mapping flows through DH-55, DH-56 and DH-57 to exact Dark Star morph indices", () => {
  const { mappingSet: approved, corpusManifest } = approvedCopy();
  const compiled = compileDH56MandarinVisemeMap(approved, bindingManifest, { corpusManifest });
  const sourceAudioSha256 = "f".repeat(64);
  const dh55 = createDH55PhonemeVisemeTimeline({
    durationMs: 1000,
    frameRate: 24,
    sourceAudioSha256,
    phoneSegments: [{ phone: "b", startMs: 0, endMs: 200, meanScore: 0.9 }],
    singingTimeline: { durationMs: 1000, events: [] },
    visemeMap: compiled.visemeMap
  });
  const dh56 = createDH56FacialRigControls({
    timeline: dh55,
    rig: {
      id: "dark-star-27-channel-test",
      controls: bindingManifest.bindings.map(binding => ({
        name: binding.channel, min: 0, max: 1, neutral: 0
      }))
    },
    visemeControls: compiled.visemeControls,
    smoothingMs: 0
  });
  const dh57 = createDH57GltfMorphTimeline({
    faceControlTimeline: dh56,
    modelManifest,
    channelBindings: bindingManifest.bindings
  });
  const face = dh57.frames[0].nodes.find(node => node.nodeId === "H_DDS_HighRes");
  const teeth = dh57.frames[0].nodes.find(node => node.nodeId === "h_TeethDown");
  assert.equal(dh55.frames[0].viseme, "bilabial_closure");
  assert.equal(dh56.frames[0].controls.face_mpb_up, 0.8);
  assert.equal(dh56.frames[0].controls.face_mpb_down, 0.8);
  assert.equal(dh56.frames[0].controls.teeth_mpb, 0.8);
  assert.equal(face.weights[10], 0.8);
  assert.equal(face.weights[11], 0.8);
  assert.equal(teeth.weights[22], 0.8);
  assert.equal(dh57.rendererApplied, false);
});
