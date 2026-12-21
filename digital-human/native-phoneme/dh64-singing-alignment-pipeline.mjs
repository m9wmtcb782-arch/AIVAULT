/**
 * DH-64 end-to-end known-phoneme singing alignment bridge.
 *
 * Runs the verified DH-48 checkpoint through DH-64, then passes its frame-wise
 * phone posteriors to DH-63. Lyrics/phonemes and duration statistics remain
 * caller-supplied and must be reviewed/trained from approved data.
 */
import { runDh64AcousticPosterior } from "./dh64-acoustic-posterior-runtime.mjs";
import { alignSingingPhonemes } from "./dh63-singing-forced-aligner.mjs";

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

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH64_DH63_OWNED_SINGING_ALIGNMENT_PIPELINE",
    sourceAudioSha256: acoustic.sourceAudioSha256,
    durationMs: acoustic.durationMs,
    acoustic,
    alignment,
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
