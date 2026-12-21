/**
 * DH-75 — DH-79 verified CTC posterior to DH-74 known-phoneme alignment.
 * Requires a caller-supplied reviewed phoneme sequence and a DH-83 duration
 * model compiled from approved, reviewed DH-39 annotation boundaries.
 */
import { runDh75AcousticPosterior } from "./dh75-acoustic-posterior-runtime.mjs";
import { alignSingingPhonemes } from "./dh74-singing-forced-aligner.mjs";
function assert(condition, code) { if (!condition) throw new TypeError(code); }

export function runDh75SingingAlignment({
  spectrum, loadedCheckpoint, sourceAudioSha256, phonemes,
  durationModel, alignmentOptions = {}
} = {}) {
  assert(Array.isArray(phonemes) && phonemes.length > 0,
    "DH75_KNOWN_PHONEME_SEQUENCE_REQUIRED");
  assert(durationModel?.architecture === "AIVAULT_DH83_LOGNORMAL_PHONE_DURATION_V1",
    "DH83_DURATION_MODEL_REQUIRED");
  const acoustic = runDh75AcousticPosterior({
    spectrum, loadedCheckpoint, sourceAudioSha256
  });
  assert(JSON.stringify(acoustic.phoneInventory) ===
    JSON.stringify(durationModel.phoneInventory),
  "DH75_DURATION_PHONE_INVENTORY_MISMATCH");
  assert(acoustic.hopMs === (alignmentOptions.hopMs ??
    durationModel.hopMs ?? acoustic.hopMs), "DH75_ALIGNMENT_HOP_MISMATCH");
  const alignment = alignSingingPhonemes({
    phonemes, frameProbabilities: acoustic.frameProbabilities,
    phoneInventory: acoustic.phoneInventory, durationModel,
    hopMs: acoustic.hopMs, sourceAudioSha256: acoustic.sourceAudioSha256,
    minDurationFrames: alignmentOptions.minDurationFrames ?? 1,
    maxDurationFrames: alignmentOptions.maxDurationFrames ?? 120,
    durationWeight: alignmentOptions.durationWeight ?? 1
  });
  const centers = acoustic.frameTimesMs, frameMs = spectrum.frameMs;
  const boundaryMs = index => index <= 0 ? Math.max(0, centers[0] - frameMs / 2) :
    index >= centers.length ? Math.min(acoustic.durationMs, centers.at(-1) + frameMs / 2) :
    (centers[index - 1] + centers[index]) / 2;
  const timedPhonemes = alignment.phonemes.map(segment => {
    const startMs = boundaryMs(segment.startFrame), endMs = boundaryMs(segment.endFrame);
    return { ...segment, startMs, endMs, durationMs: Math.max(0, endMs - startMs) };
  });
  const timedAlignment = Object.freeze({
    ...alignment, durationMs: acoustic.durationMs, phonemes: timedPhonemes,
    timingBasis: "DH42_CENTER_TIMESTAMPS_WITH_WINDOW_EDGE_CLAMP"
  });
  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH75_DH79_CTC_TO_DH74_KNOWN_SINGING_ALIGNMENT",
    sourceAudioSha256: acoustic.sourceAudioSha256,
    durationMs: acoustic.durationMs, acoustic, alignment: timedAlignment,
    status: "CANDIDATE_REQUIRES_HUMAN_REVIEW",
    automaticLyricRecognition: false, modelInference: true, uploaded: false,
    limitations: [
      "The phoneme sequence is caller-supplied and human-reviewed; this is not lyric transcription.",
      "The DH-78 model is a CPU MLP baseline, not a singing-specialized architecture.",
      "The DH-79 digest verifies payload integrity, not independent training provenance or recognition accuracy.",
      "All boundaries require human review before they drive production lip-sync."
    ]
  });
}
