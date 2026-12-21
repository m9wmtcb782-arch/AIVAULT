/**
 * DH-72 integration adapter: DH-71 gap candidates -> DH-70 phone alignment.
 * This orchestrates supplied acoustic phone posteriors; it does not infer them.
 */
import { estimateDh71GapCandidates } from "./dh71-cpu-gap-candidate.mjs";
import { alignSingingPhonemesWithGaps } from "./dh70-gap-aware-singing-alignment.mjs";

function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}
const SHA256 = /^[a-f0-9]{64}$/i;

export function runDh72GapAwareSingingAlignment({
  spectrum,
  frameProbabilities,
  phonemes,
  phoneInventory,
  durationModel,
  sourceAudioSha256,
  hopMs = spectrum?.hopMs,
  gapCandidateOptions = {},
  alignmentOptions = {}
} = {}) {
  assert(SHA256.test(sourceAudioSha256 || ""), "SOURCE_AUDIO_SHA256_REQUIRED");
  assert(spectrum && Array.isArray(spectrum.frames), "DH42_SPECTRUM_REQUIRED");
  assert(Array.isArray(frameProbabilities) &&
    frameProbabilities.length === spectrum.frames.length,
  "ACOUSTIC_POSTERIOR_FRAME_COUNT_MISMATCH");
  assert(Number.isFinite(hopMs) && hopMs > 0 &&
    Math.abs(hopMs - spectrum.hopMs) < 1e-9, "FRAME_HOP_MISMATCH");

  const gapCandidates = estimateDh71GapCandidates({
    spectrum,
    sourceAudioSha256,
    ...gapCandidateOptions
  });
  const alignment = alignSingingPhonemesWithGaps({
    phonemes,
    frameProbabilities,
    gapPosterior: gapCandidates.gapPosterior,
    phoneInventory,
    durationModel,
    hopMs,
    sourceAudioSha256,
    ...alignmentOptions
  });

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH72_DH71_DH70_GAP_AWARE_SINGING_ALIGNMENT_PIPELINE",
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    durationMs: spectrum.durationMs,
    hopMs,
    gapCandidates,
    alignment,
    pipelineStatus: "CANDIDATE_REQUIRES_HUMAN_REVIEW",
    acousticPhonePosteriorSource: "CALLER_SUPPLIED_FRAME_PROBABILITIES",
    modelInference: false,
    sourceAudioUploaded: false,
    sourceTimelineMutated: false,
    limitations: [
      "DH-71 gap scores are uncalibrated heuristic candidates, not a trained VAD.",
      "DH-72 does not generate phone posteriors; caller-supplied acoustic evidence is required.",
      "No raw audio decoding, ASR, lyric transcription, or G2P is performed.",
      "All phone and gap boundaries require human review."
    ]
  });
}
