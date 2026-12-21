/**
 * DH-75 end-to-end known-phoneme singing alignment bridge.
 *
 * Runs the verified DH-48 checkpoint through DH-75, then passes its frame-wise
 * phone posteriors to DH-74. Lyrics/phonemes and duration statistics remain
 * caller-supplied and must be reviewed/trained from approved data.
 */
import { runDh64AcousticPosterior } from "./dh75-acoustic-posterior-runtime.mjs";
import { alignSingingPhonemes } from "./dh74-singing-forced-aligner.mjs";

function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}

export async function runDh64SingingAlignment({
  spectrum,
  checkpoint,
  featureContract,
  sourceAudioSha256,
  phonemes,
  durationModel,
  alignmentOptions = {}
} = {}) {
  assert(Array.isArray(phonemes) && phonemes.length > 0,
    "KNOWN_PHONEME_SEQUENCE_REQUIRED");
  assert(durationModel?.architecture === "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
    "DH51_DURATION_MODEL_REQUIRED");

  const acoustic = await runDh64AcousticPosterior({
    spectrum,
    checkpoint,
    featureContract,
    sourceAudioSha256
  });

  assert(JSON.stringify(acoustic.phoneInventory) ===
    JSON.stringify(durationModel.phoneInventory),
  "ACOUSTIC_DURATION_PHONE_INVENTORY_MISMATCH");
  assert(acoustic.hopMs === (alignmentOptions.hopMs ?? durationModel.hopMs ?? acoustic.hopMs),
    "ACOUSTIC_ALIGNMENT_HOP_MISMATCH");

  const alignment = alignSingingPhonemes({
    phonemes,
    frameProbabilities: acoustic.frameProbabilities,
    phoneInventory: acoustic.phoneInventory,
    durationModel,
    hopMs: acoustic.hopMs,
    sourceAudioSha256: acoustic.sourceAudioSha256,
    minDurationFrames: alignmentOptions.minDurationFrames ?? 1,
    maxDurationFrames: alignmentOptions.maxDurationFrames ?? 120,
    durationWeight: alignmentOptions.durationWeight ?? 1
  });

  // DH-42 timestamps are window centers, not zero-based hop boundaries.
  // Convert Viterbi frame indices back to the original audio time axis so the
  // final segment covers the real decoded duration, including window margins.
  const centers = acoustic.frameTimesMs;
  assert(Array.isArray(centers) && centers.length === acoustic.frameProbabilities.length &&
    centers.every((value, index) => Number.isFinite(value) &&
      (index === 0 || value > centers[index - 1])), "ACOUSTIC_FRAME_TIMESTAMPS_INVALID");
  const frameMs = featureContract.frameMs;
  assert(Number.isFinite(frameMs) && frameMs > 0, "FEATURE_FRAME_DURATION_INVALID");
  const boundaryMs = boundaryIndex => {
    if (boundaryIndex <= 0) return Math.max(0, centers[0] - frameMs / 2);
    if (boundaryIndex >= centers.length) return Math.min(acoustic.durationMs, centers.at(-1) + frameMs / 2);
    return (centers[boundaryIndex - 1] + centers[boundaryIndex]) / 2;
  };
  const timedPhonemes = alignment.phonemes.map(segment => {
    const startMs = boundaryMs(segment.startFrame);
    const endMs = boundaryMs(segment.endFrame);
    return { ...segment, startMs, endMs, durationMs: Math.max(0, endMs - startMs) };
  });
  const timedAlignment = Object.freeze({
    ...alignment,
    durationMs: acoustic.durationMs,
    phonemes: timedPhonemes,
    timingBasis: "DH42_CENTER_TIMESTAMPS_WITH_WINDOW_EDGE_CLAMP"
  });

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH75_DH74_OWNED_SINGING_ALIGNMENT_PIPELINE",
    sourceAudioSha256: acoustic.sourceAudioSha256,
    durationMs: acoustic.durationMs,
    acoustic,
    alignment: timedAlignment,
    status: "CANDIDATE_REQUIRES_HUMAN_REVIEW",
    automaticLyricRecognition: false,
    modelInference: true,
    uploaded: false,
    limitations: [
      "This is forced alignment for a supplied phoneme sequence; it does not transcribe or recognize lyric text.",
      "The DH-48 baseline is not singing-optimized and its real singing accuracy is not verified.",
      "The DH-51 duration model must be trained on approved annotations using the same phone inventory.",
      "All boundaries require human review before they are used to drive production lip-sync."
    ]
  });
}
