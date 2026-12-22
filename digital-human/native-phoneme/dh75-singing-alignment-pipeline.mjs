/**
 * DH-75 — DH-79 verified CTC posterior to DH-74 known-phoneme alignment.
 * Requires a caller-supplied reviewed phoneme sequence and a DH-83 duration
 * model compiled from approved, reviewed DH-39 annotation boundaries.
 *
 * The returned candidate preserves DH-74 frame-boundary timestamps so the
 * existing DH-48 bridge can consume it without schema impersonation.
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

  // DH-48 consumes exact frame-edge timestamps (frameIndex * hopMs).
  // Keep those untouched; center-window interpolation changes the frame
  // coverage contract and made DH-75 output fail DH-48 provenance checks.
  const sourceAudioDurationMs = acoustic.durationMs;
  const alignmentCoverageDurationMs = alignment.durationMs;
  const audioCoverageDeltaMs = Math.abs(
    sourceAudioDurationMs - alignmentCoverageDurationMs
  );
  // DH-81 rejects audio/animation duration mismatch above 100 ms.
  assert(audioCoverageDeltaMs <= 100,
    "DH75_AUDIO_FRAME_COVERAGE_MISMATCH");

  const bridgeAcoustic = Object.freeze({
    ...acoustic,
    sourceAudioDurationMs,
    durationMs: alignmentCoverageDurationMs
  });
  const timedAlignment = Object.freeze({
    ...alignment,
    timingBasis: "DH74_FRAME_EDGE_TIMESTAMPS"
  });

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH75_DH79_DH78_CTC_TO_DH74_KNOWN_SINGING_ALIGNMENT",
    sourceAudioSha256: acoustic.sourceAudioSha256,
    // Duration is the exact analyzed frame coverage. The original decoded
    // media duration is retained separately and never silently overwritten.
    durationMs: alignmentCoverageDurationMs,
    sourceAudioDurationMs,
    alignmentCoverageDurationMs,
    audioCoverageDeltaMs,
    acoustic: bridgeAcoustic,
    alignment: timedAlignment,
    status: "CANDIDATE_REQUIRES_HUMAN_REVIEW",
    automaticLyricRecognition: false,
    modelInference: true,
    uploaded: false,
    limitations: [
      "The phoneme sequence is caller-supplied and human-reviewed; this is not lyric transcription.",
      "The DH-78 model is a CPU MLP baseline, not a singing-specialized architecture.",
      "The DH-79 digest verifies payload integrity, not independent training provenance or recognition accuracy.",
      "The aligned timeline covers analyzed frames; source media duration is retained separately and must be checked at playback.",
      "All boundaries require human review before they drive production lip-sync."
    ]
  });
}
