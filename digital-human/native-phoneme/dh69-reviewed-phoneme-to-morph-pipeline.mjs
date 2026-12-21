/**
 * DH-69 — Bridge human-reviewed DH-68 phonemes to the pinned Dark Star GLB morph timeline.
 *
 * Uses only DH-56 entries backed by approved DH-39 singing/mixed corpus evidence.
 * The output can be passed to DH-59; this module does not play audio or render frames.
 */
import { compileDH56MandarinVisemeMap } from "./dh56-mandarin-darkstar-profile-map.mjs";
import { createDH55PhonemeVisemeTimeline } from "./dh55-phoneme-viseme-sync.mjs";
import { createDH56FacialRigControls } from "./dh56-facial-rig-controls.mjs";
import { createDH57GltfMorphTimeline } from "./dh57-gltf-morph-target-adapter.mjs";
import { createDH59ThreeGltfSceneAdapter } from "./dh59-three-gltf-scene-adapter.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const SHA1 = /^[a-f0-9]{40}$/i;
const finite = Number.isFinite;
const MAX_DURATION_MS = 600_000;

function fail(code, Type = TypeError) {
  const error = new Type(code);
  error.code = code;
  throw error;
}
function validateRights(rights) {
  if (!rights || typeof rights !== "object" || Array.isArray(rights) ||
      !["original_recording", "explicit_consent", "public_domain", "licensed"].includes(rights.sourceType) ||
      typeof rights.evidenceRef !== "string" || !rights.evidenceRef.trim() ||
      rights.rightsConfirmed !== true || rights.consentConfirmed !== true ||
      typeof rights.usageScope !== "string" ||
      !/(^|[^a-z])(inference|evaluation)([^a-z]|$)/i.test(rights.usageScope)) {
    fail("DH69_DH68_RIGHTS_EVIDENCE_REQUIRED");
  }
  return {
    sourceType: rights.sourceType,
    evidenceRef: rights.evidenceRef.trim(),
    usageScope: rights.usageScope.trim(),
    rightsConfirmed: true,
    consentConfirmed: true
  };
}
function validateDH68(input, allowPartial) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      input.schema !== "aivault.dh68.human-reviewed-phoneme-timeline.v1") {
    fail("DH69_DH68_HUMAN_REVIEW_RESULT_REQUIRED");
  }
  if (input.humanReviewed !== true || input.automaticAlignment !== false ||
      input.automaticApproval !== false || input.exportable !== true ||
      input.uploaded !== false || input.persisted !== false ||
      !input.phonemeTimeline || !Array.isArray(input.phonemeTimeline.phonemes)) {
    fail("DH69_DH68_RESULT_NOT_EXPORTABLE");
  }
  if (!SHA256.test(input.sourceAudioSha256 ?? "") ||
      typeof input.phonemeTimeline.sourceAudioSha256 !== "string" ||
      input.phonemeTimeline.sourceAudioSha256.toLowerCase() !== input.sourceAudioSha256.toLowerCase()) {
    fail("DH69_SOURCE_AUDIO_HASH_MISMATCH");
  }
  if (!finite(input.durationMs) || input.durationMs <= 0 || input.durationMs > MAX_DURATION_MS ||
      !finite(input.phonemeTimeline.durationSeconds) ||
      Math.abs(input.phonemeTimeline.durationSeconds * 1000 - input.durationMs) > 1) {
    fail("DH69_DURATION_MISMATCH", RangeError);
  }
  if (!["human_reviewed_complete", "human_reviewed_partial"].includes(input.alignmentStatus)) {
    fail("DH69_ALIGNMENT_STATUS_INVALID");
  }
  const summary = input.summary;
  if (!summary || !Number.isInteger(summary.candidateCount) ||
      !Number.isInteger(summary.approvedPhoneCount) ||
      !Number.isInteger(summary.rejectedCount) ||
      !Number.isInteger(summary.needsReviewCount) ||
      summary.needsReviewCount !== 0 ||
      summary.approvedPhoneCount + summary.rejectedCount !== summary.candidateCount ||
      summary.approvedPhoneCount !== input.phonemeTimeline.phonemes.length ||
      input.phonemeTimeline.phonemes.length === 0 ||
      summary.exportable !== true ||
      !Array.isArray(input.decisionLedger) ||
      input.decisionLedger.length !== summary.candidateCount ||
      input.decisionLedger.some(item => !item || !["approve", "reject"].includes(item.decision)) ||
      input.decisionLedger.filter(item => item.decision === "approve").length !== summary.approvedPhoneCount ||
      input.decisionLedger.filter(item => item.decision === "reject").length !== summary.rejectedCount ||
      !Array.isArray(input.rejectedCandidates) ||
      input.rejectedCandidates.length !== summary.rejectedCount ||
      !Array.isArray(input.needsReviewCandidates) ||
      input.needsReviewCandidates.length !== 0) {
    fail("DH69_DH68_DECISION_LEDGER_INCOMPLETE");
  }
  if (input.alignmentStatus === "human_reviewed_complete" && summary.rejectedCount !== 0) {
    fail("DH69_COMPLETE_ALIGNMENT_HAS_REJECTIONS");
  }
  if (input.alignmentStatus === "human_reviewed_partial" && summary.rejectedCount === 0) {
    fail("DH69_PARTIAL_ALIGNMENT_WITHOUT_REJECTIONS");
  }
  if (input.alignmentStatus === "human_reviewed_partial" &&
      (summary.rejectedCount === 0 || allowPartial !== true)) {
    fail("DH69_PARTIAL_ALIGNMENT_REQUIRES_EXPLICIT_ALLOW");
  }
  const rightsEvidence = validateRights(input.rightsEvidence);
  let previousEnd = 0;
  for (const [index, phone] of input.phonemeTimeline.phonemes.entries()) {
    if (!phone || typeof phone.symbol !== "string" || !phone.symbol.trim() ||
        /\s/u.test(phone.symbol) || !finite(phone.start) || !finite(phone.end) ||
        phone.start < 0 || phone.end <= phone.start ||
        phone.end * 1000 > input.durationMs + 0.001 ||
        phone.start * 1000 < previousEnd - 0.001) {
      fail("DH69_PHONEME_INTERVAL_INVALID_" + index, RangeError);
    }
    if (phone.confidence != null &&
        (!finite(phone.confidence) || phone.confidence < 0 || phone.confidence > 1)) {
      fail("DH69_PHONEME_CONFIDENCE_INVALID_" + index, RangeError);
    }
    if (!Number.isInteger(phone.tone) || phone.tone < 1 || phone.tone > 5 ||
        typeof phone.pinyin !== "string" || !phone.pinyin.trim() ||
        typeof phone.text !== "string" || !phone.text.trim() ||
        Array.from(phone.text).length !== 1 || /\s/u.test(phone.text) ||
        !/^[a-zvê]+$/iu.test(phone.pinyin) ||
        typeof phone.syllableId !== "string" || !phone.syllableId.trim()) {
      fail("DH69_REVIEWED_SYLLABLE_METADATA_INVALID_" + index);
    }
    previousEnd = phone.end * 1000;
  }
  return {
    sourceAudioSha256: input.sourceAudioSha256.toLowerCase(),
    durationMs: input.durationMs,
    alignmentStatus: input.alignmentStatus,
    rightsEvidence,
    phonemes: input.phonemeTimeline.phonemes,
    modelProvenance: input.modelProvenance ?? null,
    rejectedCount: summary.rejectedCount
  };
}
function validateAssets(mappingSet, bindingManifest, modelManifest) {
  if (!bindingManifest || typeof bindingManifest !== "object" ||
      !modelManifest || typeof modelManifest !== "object" ||
      !modelManifest.asset || typeof modelManifest.asset !== "object") {
    fail("DH69_MODEL_AND_BINDING_MANIFEST_REQUIRED");
  }
  const bindingHash = bindingManifest.assetGitBlobSha1;
  const modelHash = modelManifest?.asset?.gitBlobSha1;
  if (!SHA1.test(bindingHash ?? "") || !SHA1.test(modelHash ?? "") ||
      bindingHash.toLowerCase() !== modelHash.toLowerCase() ||
      !SHA1.test(mappingSet?.assetGitBlobSha1 ?? "") ||
      mappingSet.assetGitBlobSha1.toLowerCase() !== modelHash.toLowerCase()) {
    fail("DH69_DARKSTAR_ASSET_FINGERPRINT_MISMATCH");
  }
  if (!Array.isArray(bindingManifest.bindings) || !bindingManifest.bindings.length ||
      !Array.isArray(modelManifest.nodes) || !modelManifest.nodes.length) {
    fail("DH69_DARKSTAR_BINDING_MANIFEST_REQUIRED");
  }
}
function blocked(source, status, reasons, mapping = null) {
  return {
    schema: "aivault.dh69.reviewed-viseme-morph-timeline.v1",
    status,
    sourceAudioSha256: source.sourceAudioSha256,
    durationMs: source.durationMs,
    alignmentStatus: source.alignmentStatus,
    rightsEvidence: source.rightsEvidence,
    mapping: mapping ? {
      mappingSetId: mapping.mappingSetId,
      mappingStatus: mapping.mappingStatus,
      approvedCount: mapping.summary.approvedCount,
      emittedPhoneCount: mapping.summary.emittedPhoneCount
    } : null,
    blockedReasons: reasons,
    morphTimelineReady: false,
    readyForDH59: false,
    playbackReady: false,
    rendererApplied: false,
    meshDeformed: false,
    audioPlayback: false,
    uploaded: false,
    persisted: false
  };
}

/**
 * Builds DH-55 → DH-56 → DH-57 from a complete DH-68 human-reviewed result.
 * Partial DH-68 exports require allowPartial=true and are never marked ready for DH-59.
 */
export function createDH69ReviewedMorphTimeline(input) {
  const {
    dh68Result,
    mappingSet,
    bindingManifest,
    modelManifest,
    corpusManifest = null,
    singingTimeline = null,
    allowPartial = false,
    frameRate = 30,
    smoothingMs = 45
  } = input ?? {};
  if (typeof allowPartial !== "boolean") fail("DH69_ALLOW_PARTIAL_FLAG_INVALID");
  const source = validateDH68(dh68Result, allowPartial);
  if (!mappingSet || typeof mappingSet !== "object" || Array.isArray(mappingSet)) {
    fail("DH69_MAPPING_SET_REQUIRED");
  }
  validateAssets(mappingSet, bindingManifest, modelManifest);
  if (singingTimeline !== null) {
    if (!singingTimeline || typeof singingTimeline !== "object" ||
        !Array.isArray(singingTimeline.events) ||
        !finite(singingTimeline.durationMs) ||
        Math.abs(singingTimeline.durationMs - source.durationMs) > 1 ||
        (singingTimeline.sourceAudioSha256 != null &&
         (typeof singingTimeline.sourceAudioSha256 !== "string" ||
          !SHA256.test(singingTimeline.sourceAudioSha256) ||
          singingTimeline.sourceAudioSha256.toLowerCase() !== source.sourceAudioSha256))) {
      fail("DH69_SINGING_TIMELINE_PROVENANCE_MISMATCH");
    }
  }
  const compiled = compileDH56MandarinVisemeMap(mappingSet, bindingManifest, {
    includeCandidates: false,
    corpusManifest
  });
  if (compiled.summary.emittedPhoneCount === 0) {
    return blocked(source, "BLOCKED_NO_APPROVED_VISEME_MAPPING", [
      "No DH-56 phone-to-viseme mapping has approved DH-39 singing/mixed corpus evidence.",
      "Candidate mappings are not used for production morph generation."
    ], compiled);
  }

  const phoneSegments = source.phonemes.map(phone => {
    const segment = {
      phone: phone.symbol,
      status: "resolved",
      startMs: Number((phone.start * 1000).toFixed(3)),
      endMs: Number((phone.end * 1000).toFixed(3)),
      char: phone.text,
      pinyin: phone.pinyin,
      tone: phone.tone
    };
    if (finite(phone.confidence)) segment.meanScore = phone.confidence;
    return segment;
  });
  const normalizedSingingTimeline = singingTimeline === null
    ? { durationMs: source.durationMs, sourceAudioSha256: source.sourceAudioSha256, events: [] }
    : { ...singingTimeline, sourceAudioSha256: source.sourceAudioSha256 };

  const phoneVisemeTimeline = createDH55PhonemeVisemeTimeline({
    phoneSegments,
    singingTimeline: normalizedSingingTimeline,
    visemeMap: compiled.visemeMap,
    durationMs: source.durationMs,
    frameRate,
    sourceAudioSha256: source.sourceAudioSha256
  });
  const rigControls = [...new Set(bindingManifest.bindings.map(item => item.channel))]
    .map(name => ({ name, min: 0, max: 1, neutral: 0 }));
  const faceControlTimeline = createDH56FacialRigControls({
    timeline: phoneVisemeTimeline,
    rig: {
      id: String(modelManifest.asset.name ?? "dark-star-gltf"),
      controls: rigControls
    },
    visemeControls: compiled.visemeControls,
    smoothingMs
  });
  const morphTimeline = createDH57GltfMorphTimeline({
    faceControlTimeline,
    modelManifest,
    channelBindings: bindingManifest.bindings
  });

  const partial = source.alignmentStatus === "human_reviewed_partial";
  const unmappedPhones = phoneVisemeTimeline.phonemes
    .filter(phone => phone.mappingStatus === "unmapped")
    .map(phone => phone.phone);
  const allPhonesMapped = unmappedPhones.length === 0 &&
    phoneVisemeTimeline.summary.resolvedPhones === phoneVisemeTimeline.summary.mappedVisemes;
  const allFramesMapped = faceControlTimeline.summary.unmappedFrames === 0;
  const morphTimelineReady = !partial && allPhonesMapped && allFramesMapped;
  const blockedReasons = [];
  if (partial) blockedReasons.push("Partial DH-68 timeline was explicitly allowed for preview only; it is not ready for DH-59 playback.");
  if (!allPhonesMapped) blockedReasons.push("One or more human-reviewed phone symbols have no approved DH-56 viseme mapping.");
  if (!allFramesMapped) blockedReasons.push("One or more facial-control frames have no approved DH-56 profile.");
  return {
    schema: "aivault.dh69.reviewed-viseme-morph-timeline.v1",
    status: morphTimelineReady
      ? "READY_FOR_DH59_SCENE_ADAPTER"
      : partial ? "PARTIAL_REVIEWED_PREVIEW_ONLY" : "BLOCKED_UNMAPPED_PHONES",
    sourceAudioSha256: source.sourceAudioSha256,
    durationMs: source.durationMs,
    alignmentStatus: source.alignmentStatus,
    rightsEvidence: source.rightsEvidence,
    modelProvenance: source.modelProvenance,
    mapping: {
      mappingSetId: compiled.mappingSetId,
      mappingStatus: compiled.mappingStatus,
      approvedCount: compiled.summary.approvedCount,
      candidateCount: compiled.summary.candidateCount,
      emittedPhoneCount: compiled.summary.emittedPhoneCount,
      assetGitBlobSha1: compiled.assetGitBlobSha1
    },
    phoneVisemeTimeline,
    faceControlTimeline,
    morphTimeline,
    unmappedPhones: [...new Set(unmappedPhones)],
    blockedReasons,
    summary: {
      reviewedPhoneCount: phoneSegments.length,
      mappedPhones: phoneVisemeTimeline.summary.mappedVisemes,
      unmappedPhones: phoneVisemeTimeline.summary.unmappedVisemes,
      mappedFrames: faceControlTimeline.summary.mappedFrames,
      unmappedFrames: faceControlTimeline.summary.unmappedFrames,
      allFramesMapped,
      morphFrameCount: morphTimeline.frameCount,
      morphBindingCount: morphTimeline.bindings.length,
      nodeCount: modelManifest.nodes.length,
      pitchOverlayProvided: singingTimeline !== null,
      partialTimeline: partial,
      morphTimelineReady
    },
    modelAccuracy: source.modelProvenance?.modelAccuracy ?? "NOT_VERIFIED",
    sampleRateCompatibility: source.modelProvenance?.sampleRateCompatibility ?? "NOT_VERIFIED",
    morphTimelineReady,
    readyForDH59: morphTimelineReady,
    playbackReady: false,
    rendererApplied: false,
    meshDeformed: false,
    audioPlayback: false,
    uploaded: false,
    persisted: false,
    warnings: [
      "DH-69 consumes only a DH-68 human-reviewed phoneme timeline.",
      "Only DH-56 mappings approved against matching DH-39 singing/mixed corpus evidence are emitted; linguistic candidates are never used for production morphs.",
      "DH-57 output is a morph-weight timeline. DH-59 must still load and verify the exact GLB scene before any morph weight is applied.",
      "This module does not start audio playback, render frames, deform a mesh or persist results.",
      "DH-67 model accuracy, sample-rate compatibility and natural Mandarin singing lip-sync remain NOT VERIFIED."
    ]
  };
}

/**
 * Bind a ready DH-69 morph timeline to a caller-loaded Three.js GLTF scene.
 * The caller retains control of audio playback and calls player.applyAtAudioTime(ms).
 */
export function createDH69ScenePlayer({
  dh69Result,
  gltf,
  modelManifest,
  bindingManifest,
  assetGitBlobSha1
} = {}) {
  if (!dh69Result || dh69Result.schema !== "aivault.dh69.reviewed-viseme-morph-timeline.v1" ||
      dh69Result.morphTimelineReady !== true || dh69Result.readyForDH59 !== true ||
      !dh69Result.morphTimeline) {
    fail("DH69_MORPH_TIMELINE_NOT_READY_FOR_SCENE");
  }
  const manifestHash = modelManifest?.asset?.gitBlobSha1;
  const timelineAssetHash = dh69Result.mapping?.assetGitBlobSha1;
  if (!SHA1.test(manifestHash ?? "") || typeof timelineAssetHash !== "string" ||
      timelineAssetHash.toLowerCase() !== manifestHash.toLowerCase() ||
      typeof assetGitBlobSha1 !== "string" ||
      assetGitBlobSha1.toLowerCase() !== manifestHash.toLowerCase()) {
    fail("DH69_SCENE_ASSET_FINGERPRINT_MISMATCH");
  }
  const adapter = createDH59ThreeGltfSceneAdapter({
    gltf,
    modelManifest,
    channelBindings: bindingManifest?.bindings,
    assetGitBlobSha1
  });
  if (typeof dh69Result.morphTimeline.sourceAudioSha256 !== "string" ||
      typeof dh69Result.sourceAudioSha256 !== "string" ||
      dh69Result.morphTimeline.sourceAudioSha256.toLowerCase() !==
      dh69Result.sourceAudioSha256.toLowerCase()) {
    fail("DH69_SCENE_TIMELINE_SOURCE_HASH_MISMATCH");
  }
  const player = adapter.createPlayer(dh69Result.morphTimeline);
  return {
    assetGitBlobSha1: adapter.assetGitBlobSha1,
    resolvedNodeCount: adapter.resolvedNodeCount,
    verifiedBindingCount: adapter.verifiedBindingCount,
    adapter,
    player,
    playbackStarted: false,
    rendererApplied: false
  };
}
