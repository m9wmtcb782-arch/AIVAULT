/**
 * Chunked DH-75 known-phoneme singing alignment.
 *
 * Runs independent bounded DH-75 alignments over overlapping audio windows
 * whose analyzed frame ranges are contiguous, then combines their candidate
 * timelines into one DH-48-compatible envelope.
 * This is not ASR: callers must supply the reviewed phoneme sequence for each
 * chunk and a spectrum already extracted from the same source audio.
 */
import { runDh75SingingAlignment } from "./dh75-singing-alignment-pipeline.mjs";

const finite = Number.isFinite;
const SHA256 = /^[a-f0-9]{64}$/i;
const MAX_CHUNKS = 48;
const MAX_TOTAL_FRAMES = 60_000;
const MAX_TOTAL_PHONEMES = MAX_CHUNKS * 240;
const MAX_TOTAL_DURATION_MS = 600_000;
const FINAL_CHUNK_TOLERANCE_MS = 100;

function assert(ok, code, Type = TypeError) {
  if (!ok) throw new Type(code);
}

/**
 * @param {object} input
 * @param {Array<{sourceStartMs:number,spectrum:object,phonemes:Array}>} input.chunks
 * @param {object} input.loadedCheckpoint DH-79 integrity-verified DH-78 checkpoint.
 * @param {string} input.sourceAudioSha256 SHA-256 of the complete source audio.
 * @param {object} input.durationModel DH-83 duration prior.
 * @param {object} input.alignmentOptions DH-74 options applied to each chunk.
 */
export function runDh75ChunkedSingingAlignment({
  chunks, loadedCheckpoint, sourceAudioSha256, durationModel,
  alignmentOptions = {}
} = {}) {
  assert(Array.isArray(chunks) && chunks.length > 0 && chunks.length <= MAX_CHUNKS,
    "DH75_CHUNKS_INVALID", RangeError);
  assert(SHA256.test(sourceAudioSha256 || ""), "DH75_SOURCE_AUDIO_SHA256_REQUIRED");

  const results = [];
  let expectedCoverageStartMs = 0;
  let totalFrames = 0;
  let totalPhonemes = 0;
  let totalCoverageMs = 0;
  let checkpointSha256 = null;
  let phoneInventory = null;
  let hopMs = null;
  let modelArchitecture = null;

  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index];
    assert(chunk && finite(chunk.sourceStartMs) &&
      Math.abs(chunk.sourceStartMs - expectedCoverageStartMs) <= 1e-6,
    "DH75_CHUNK_SOURCE_RANGE_GAP_OR_OVERLAP:" + index);
    assert(Array.isArray(chunk.phonemes) && chunk.phonemes.length > 0 &&
      chunk.phonemes.length <= 240,
    "DH75_CHUNK_PHONEME_LIMIT:" + index, RangeError);

    let result;
    try {
      result = runDh75SingingAlignment({
        spectrum: chunk.spectrum,
        loadedCheckpoint,
        sourceAudioSha256,
        phonemes: chunk.phonemes,
        durationModel,
        alignmentOptions
      });
    } catch (error) {
      // Preserve the chunk-level error contract when the single-chunk
      // validator rejects a duration gap before this wrapper can inspect it.
      if (error?.message === "DH75_AUDIO_FRAME_COVERAGE_MISMATCH") {
        const code = index < chunks.length - 1
          ? "DH75_NONFINAL_CHUNK_COVERAGE_MISMATCH:" + index
          : "DH75_CHUNK_AUDIO_COVERAGE_EXCEEDED:" + index;
        const mapped = new TypeError(code);
        mapped.cause = error;
        throw mapped;
      }
      throw error;
    }

    assert(result.method === "DH75_DH79_DH78_CTC_TO_DH74_KNOWN_SINGING_ALIGNMENT" &&
      result.status === "CANDIDATE_REQUIRES_HUMAN_REVIEW",
    "DH75_CHUNK_RESULT_SCHEMA_INVALID:" + index);
    assert(result.audioCoverageDeltaMs <= FINAL_CHUNK_TOLERANCE_MS,
      "DH75_CHUNK_AUDIO_COVERAGE_EXCEEDED:" + index, RangeError);

    // DH-42's centered analysis windows leave a short tail beyond each
    // frame-coverage interval. The next chunk starts at the previous frame
    // coverage boundary, intentionally overlapping that trailing audio window.
    const acoustic = result.acoustic;
    assert(Array.isArray(acoustic.frameProbabilities) &&
      acoustic.frameProbabilities.length > 0 &&
      acoustic.frameProbabilities.length === acoustic.frameTimesMs.length &&
      acoustic.blankProbabilities.length === acoustic.frameTimesMs.length,
    "DH75_CHUNK_ACOUSTIC_SHAPE_INVALID:" + index);
    assert(result.alignment.phonemes.length === chunk.phonemes.length,
      "DH75_CHUNK_ALIGNMENT_COUNT_MISMATCH:" + index);

    if (index === 0) {
      checkpointSha256 = acoustic.checkpointSha256;
      phoneInventory = acoustic.phoneInventory.slice();
      hopMs = acoustic.hopMs;
      modelArchitecture = acoustic.modelArchitecture;
    } else {
      assert(acoustic.checkpointSha256 === checkpointSha256 &&
        JSON.stringify(acoustic.phoneInventory) === JSON.stringify(phoneInventory) &&
        acoustic.hopMs === hopMs &&
        acoustic.modelArchitecture === modelArchitecture,
      "DH75_CHUNK_MODEL_CONTRACT_MISMATCH:" + index);
    }

    totalFrames += acoustic.frameProbabilities.length;
    totalPhonemes += result.alignment.phonemes.length;
    assert(totalFrames <= MAX_TOTAL_FRAMES,
      "DH75_TOTAL_FRAME_LIMIT_EXCEEDED", RangeError);
    assert(totalPhonemes <= MAX_TOTAL_PHONEMES,
      "DH75_TOTAL_PHONEME_LIMIT_EXCEEDED", RangeError);

    const sourceDurationMs = result.sourceAudioDurationMs;
    const coverageDurationMs = result.alignmentCoverageDurationMs;
    assert(finite(sourceDurationMs) && sourceDurationMs > 0 &&
      finite(coverageDurationMs) && coverageDurationMs > 0,
    "DH75_CHUNK_DURATION_INVALID:" + index);
    assert(sourceDurationMs + 1e-6 >= coverageDurationMs,
      "DH75_CHUNK_COVERAGE_EXCEEDS_SOURCE_AUDIO:" + index);
    expectedCoverageStartMs += coverageDurationMs;
    totalCoverageMs += coverageDurationMs;
    assert(totalCoverageMs + result.audioCoverageDeltaMs <= MAX_TOTAL_DURATION_MS,
      "DH75_TOTAL_DURATION_LIMIT_EXCEEDED", RangeError);

    results.push({
      index,
      sourceStartMs: chunk.sourceStartMs,
      sourceDurationMs,
      coverageDurationMs,
      frameOffset: totalFrames - acoustic.frameProbabilities.length,
      phonemeOffset: totalPhonemes - result.alignment.phonemes.length,
      result
    });
  }

  const finalChunk = results.at(-1);
  const audioCoverageDeltaMs = finalChunk.result.audioCoverageDeltaMs;
  const totalSourceDurationMs = totalCoverageMs + audioCoverageDeltaMs;
  assert(audioCoverageDeltaMs <= FINAL_CHUNK_TOLERANCE_MS,
    "DH75_TOTAL_AUDIO_COVERAGE_MISMATCH", RangeError);

  const first = results[0].result;
  const acousticFrames = [];
  const frameTimesMs = [];
  const blankProbabilities = [];
  const phonemes = [];
  const chunkManifest = [];

  for (const chunk of results) {
    const value = chunk.result;
    for (let i = 0; i < value.acoustic.frameProbabilities.length; i++) {
      acousticFrames.push(value.acoustic.frameProbabilities[i]);
      frameTimesMs.push(chunk.sourceStartMs + value.acoustic.frameTimesMs[i]);
      blankProbabilities.push(value.acoustic.blankProbabilities[i]);
    }
    for (const segment of value.alignment.phonemes) {
      phonemes.push({
        ...segment,
        index: chunk.phonemeOffset + segment.index,
        startFrame: chunk.frameOffset + segment.startFrame,
        endFrame: chunk.frameOffset + segment.endFrame,
        startMs: chunk.frameOffset * hopMs + segment.startMs,
        endMs: chunk.frameOffset * hopMs + segment.endMs,
        chunkIndex: chunk.index
      });
    }
    chunkManifest.push({
      chunkIndex: chunk.index,
      sourceStartMs: chunk.sourceStartMs,
      sourceEndMs: chunk.sourceStartMs + chunk.sourceDurationMs,
      sourceDurationMs: chunk.sourceDurationMs,
      alignmentCoverageDurationMs: chunk.coverageDurationMs,
      overlapWithNextMs: chunk.index < results.length - 1
        ? Math.max(0, chunk.sourceDurationMs - chunk.coverageDurationMs) : 0,
      frameStart: chunk.frameOffset,
      frameEnd: chunk.frameOffset + value.acoustic.frameProbabilities.length,
      phonemeStart: chunk.phonemeOffset,
      phonemeEnd: chunk.phonemeOffset + value.alignment.phonemes.length
    });
  }

  assert(frameTimesMs.every((time, index) => finite(time) &&
    time >= 0 && time <= totalSourceDurationMs &&
    (index === 0 || time > frameTimesMs[index - 1])),
  "DH75_COMBINED_FRAME_TIMELINE_INVALID");
  const meanFramePosterior = phonemes.reduce((sum, item) =>
    sum + item.meanFramePosterior, 0) / phonemes.length;
  const combinedAcoustic = Object.freeze({
    ...first.acoustic,
    durationMs: totalCoverageMs,
    sourceAudioDurationMs: totalSourceDurationMs,
    frameTimesMs,
    frameProbabilities: acousticFrames,
    blankProbabilities,
    chunked: true,
    chunkCount: results.length
  });
  const combinedAlignment = Object.freeze({
    ...first.alignment,
    durationMs: totalCoverageMs,
    phonemes,
    summary: {
      phonemeCount: phonemes.length,
      frameCount: totalFrames,
      coveredFrames: totalFrames,
      meanFramePosterior
    },
    chunked: true,
    chunkCount: results.length
  });

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: first.method,
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    durationMs: totalCoverageMs,
    sourceAudioDurationMs: totalSourceDurationMs,
    alignmentCoverageDurationMs: totalCoverageMs,
    audioCoverageDeltaMs,
    acoustic: combinedAcoustic,
    alignment: combinedAlignment,
    status: "CANDIDATE_REQUIRES_HUMAN_REVIEW",
    automaticLyricRecognition: false,
    modelInference: true,
    uploaded: false,
    chunked: true,
    chunkManifest,
    limitations: [
      "Each chunk requires a caller-supplied human-reviewed phoneme sequence; this is not lyric transcription.",
      "All chunks must come from the same source audio, checkpoint, phone inventory and DH-83 duration model.",
      "Each chunk's trailing analysis window may overlap the next chunk; the next sourceStartMs must equal the previous analyzed-frame coverage boundary. The final uncovered tail is limited to 100 ms.",
      "The combined result is still a candidate and every phone boundary requires human review.",
      "Chunking removes the single-pass 6,000-frame and 240-phone limits but does not establish real singing accuracy.",
      "DH-78 model training provenance, real singing evaluation, accompaniment robustness, vibrato, melisma and iPhone Safari remain NOT VERIFIED."
    ]
  });
}
