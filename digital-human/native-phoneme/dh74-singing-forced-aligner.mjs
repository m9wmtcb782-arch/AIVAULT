/**
 * DH-74 constrained singing phoneme-to-audio alignment candidate engine.
 *
 * It aligns a supplied phoneme sequence against caller-supplied frame posterior
 * probabilities using a monotonic, duration-constrained Viterbi search.
 * It does not decode raw audio, generate lyrics, or mutate reviewed source data.
 */
const finite = Number.isFinite;
const SHA256 = /^[a-f0-9]{64}$/i;

function assert(condition, code, Type = TypeError) {
  if (!condition) throw new Type(code);
}

function logNormalDurationScore(durationFrames, hopMs, statistic) {
  const seconds = Math.max(durationFrames * hopMs / 1000, 1e-4);
  const logSeconds = Math.log(seconds);
  const variance = statistic.varianceLogSeconds;
  return -0.5 * (
    Math.log(2 * Math.PI * variance) +
    ((logSeconds - statistic.meanLogSeconds) ** 2) / variance
  ) - logSeconds;
}

function validateDurationModel(model, inventory) {
  assert(model?.architecture === "AIVAULT_DH83_LOGNORMAL_PHONE_DURATION_V1",
    "DH83_DURATION_MODEL_REQUIRED");
  assert(Array.isArray(model.phoneInventory) &&
    JSON.stringify(model.phoneInventory) === JSON.stringify(inventory),
  "PHONE_INVENTORY_MISMATCH");
  assert(Array.isArray(model.statistics) &&
    model.statistics.length === inventory.length, "DH83_STATISTICS_INVALID");
  for (let index = 0; index < model.statistics.length; index++) {
    const stat = model.statistics[index];
    assert(stat && stat.phone === inventory[index] && stat.phoneId === index,
      "DH83_DURATION_PHONE_INDEX_MISMATCH:" + index);
    assert(finite(stat.meanLogSeconds) && finite(stat.varianceLogSeconds) &&
      stat.varianceLogSeconds > 0 &&
      Number.isInteger(stat.observationCount) && stat.observationCount >= 2 &&
      Number.isInteger(stat.speakerCount) && stat.speakerCount >= 2 &&
      stat.unseen !== true,
    "DH83_DURATION_STATISTIC_INVALID:" + index);
  }
}

/**
 * @param {object} input
 * @param {Array<{symbol:string,syllableId?:string,text?:string,tone?:number}>} input.phonemes
 * @param {number[][]} input.frameProbabilities - per-frame posterior rows in phoneInventory order
 * @param {string[]} input.phoneInventory
 * @param {object} input.durationModel - DH-83-compatible duration model
 * @param {number} input.hopMs
 * @param {string} input.sourceAudioSha256
 */
export function alignSingingPhonemes({
  phonemes,
  frameProbabilities,
  phoneInventory,
  durationModel,
  hopMs = 10,
  sourceAudioSha256,
  minDurationFrames = 1,
  maxDurationFrames = 120,
  durationWeight = 1
} = {}) {
  assert(Array.isArray(phonemes) && phonemes.length > 0 && phonemes.length <= 240,
    "PHONEME_SEQUENCE_INVALID");
  assert(Array.isArray(phoneInventory) && phoneInventory.length >= 2 &&
    phoneInventory.every(x => typeof x === "string" && x.trim()) &&
    new Set(phoneInventory).size === phoneInventory.length, "PHONE_INVENTORY_INVALID");
  validateDurationModel(durationModel, phoneInventory);
  assert(Array.isArray(frameProbabilities) && frameProbabilities.length > 0 &&
    frameProbabilities.length <= 6000, "FRAME_PROBABILITIES_INVALID");
  assert(finite(hopMs) && hopMs > 0 && hopMs <= 100, "FRAME_HOP_INVALID");
  assert(SHA256.test(sourceAudioSha256 || ""), "SOURCE_AUDIO_SHA256_REQUIRED");
  assert(Number.isInteger(minDurationFrames) && minDurationFrames >= 1 &&
    minDurationFrames <= 30, "MIN_DURATION_FRAMES_INVALID");
  assert(Number.isInteger(maxDurationFrames) && maxDurationFrames >= minDurationFrames &&
    maxDurationFrames <= 120, "MAX_DURATION_FRAMES_INVALID");
  assert(finite(durationWeight) && durationWeight >= 0 && durationWeight <= 10,
    "DURATION_WEIGHT_INVALID");

  const phoneIndex = new Map(phoneInventory.map((symbol, index) => [symbol, index]));
  const sequence = phonemes.map((item, index) => {
    assert(item && typeof item.symbol === "string" && phoneIndex.has(item.symbol),
      "PHONEME_NOT_IN_INVENTORY:" + index);
    if (item.syllableId !== undefined) {
      assert(typeof item.syllableId === "string" && item.syllableId.trim(),
        "SYLLABLE_ID_INVALID:" + index);
    }
    return { ...item, phoneId: phoneIndex.get(item.symbol) };
  });

  const frameCount = frameProbabilities.length;
  assert(frameCount >= sequence.length * minDurationFrames,
    "INSUFFICIENT_FRAMES_FOR_PHONEME_SEQUENCE");
  const estimatedSearchSteps = sequence.length * frameCount * maxDurationFrames;
  assert(estimatedSearchSteps <= 30_000_000, "ALIGNMENT_COMPUTE_BUDGET_EXCEEDED");

  // Prefix sums make each segment's acoustic score O(1).
  const prefix = Array.from({ length: phoneInventory.length },
    () => new Array(frameCount + 1).fill(0));
  for (let t = 0; t < frameCount; t++) {
    const row = frameProbabilities[t];
    assert(Array.isArray(row) && row.length === phoneInventory.length &&
      row.every(value => finite(value) && value >= 0 && value <= 1),
    "FRAME_POSTERIOR_ROW_INVALID:" + t);
    const total = row.reduce((sum, value) => sum + value, 0);
    assert(total > 0, "FRAME_POSTERIOR_ROW_ZERO:" + t);
    for (let p = 0; p < phoneInventory.length; p++) {
      prefix[p][t + 1] = prefix[p][t] +
        Math.log(Math.max(row[p] / total, 1e-12));
    }
  }

  // dp[i][t] is the best score for aligning the first i phones to first t frames.
  const phoneCount = sequence.length;
  const dp = Array.from({ length: phoneCount + 1 },
    () => new Array(frameCount + 1).fill(-Infinity));
  const back = Array.from({ length: phoneCount + 1 },
    () => new Array(frameCount + 1).fill(null));
  dp[0][0] = 0;

  for (let i = 1; i <= phoneCount; i++) {
    const phoneId = sequence[i - 1].phoneId;
    const statistic = durationModel.statistics[phoneId];
    const remainingPhones = phoneCount - i;
    const minEnd = i * minDurationFrames;
    const maxEnd = frameCount - remainingPhones * minDurationFrames;
    for (let end = minEnd; end <= maxEnd; end++) {
      const longest = Math.min(maxDurationFrames, end - (i - 1) * minDurationFrames);
      const shortest = minDurationFrames;
      let best = -Infinity;
      let bestStart = -1;
      for (let duration = shortest; duration <= longest; duration++) {
        const start = end - duration;
        const prior = dp[i - 1][start];
        if (!finite(prior)) continue;
        const acoustic = prefix[phoneId][end] - prefix[phoneId][start];
        const durationScore = durationWeight *
          logNormalDurationScore(duration, hopMs, statistic);
        const score = prior + acoustic + durationScore;
        if (score > best) {
          best = score;
          bestStart = start;
        }
      }
      if (bestStart >= 0) {
        dp[i][end] = best;
        back[i][end] = bestStart;
      }
    }
  }

  assert(finite(dp[phoneCount][frameCount]), "NO_VALID_MONOTONIC_ALIGNMENT");
  const segments = new Array(phoneCount);
  let end = frameCount;
  for (let i = phoneCount; i > 0; i--) {
    const start = back[i][end];
    assert(Number.isInteger(start) && start >= 0 && start < end,
      "ALIGNMENT_BACKTRACE_FAILED");
    const phone = sequence[i - 1];
    const posteriorLogScore =
      prefix[phone.phoneId][end] - prefix[phone.phoneId][start];
    const durationFrames = end - start;
    const statistic = durationModel.statistics[phone.phoneId];
    segments[i - 1] = {
      index: i - 1,
      symbol: phone.symbol,
      phoneId: phone.phoneId,
      syllableId: phone.syllableId ?? null,
      text: phone.text ?? null,
      tone: phone.tone ?? null,
      startFrame: start,
      endFrame: end,
      startMs: start * hopMs,
      endMs: end * hopMs,
      durationFrames,
      durationMs: durationFrames * hopMs,
      meanFramePosterior: Math.exp(posteriorLogScore / durationFrames),
      durationEvidence: statistic.unseen ? "UNSEEN_PHONE_FALLBACK" : "OBSERVED_DURATION",
      requiresHumanReview: true
    };
    end = start;
  }
  assert(end === 0, "ALIGNMENT_DID_NOT_COVER_AUDIO_START");

  const warnings = [];
  if (durationModel.statistics.some(stat => stat.unseen)) {
    warnings.push("ONE_OR_MORE_PHONES_HAVE_UNSEEN_DURATION_STATISTICS");
  }
  if (segments.some(segment => segment.durationFrames === maxDurationFrames)) {
    warnings.push("ONE_OR_MORE_PHONES_REACHED_MAX_DURATION_CAP");
  }

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH74_MONOTONIC_DURATION_CONSTRAINED_SINGING_ALIGNMENT",
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    durationMs: frameCount * hopMs,
    hopMs,
    phonemes: segments,
    summary: {
      phonemeCount: segments.length,
      frameCount,
      coveredFrames: segments.reduce((sum, segment) => sum + segment.durationFrames, 0),
      meanFramePosterior: segments.reduce((sum, segment) =>
        sum + segment.meanFramePosterior, 0) / segments.length
    },
    alignmentStatus: "candidate_requires_human_review",
    acousticEmissionSource: "CALLER_SUPPLIED_FRAME_POSTERIORS",
    durationModel: "DH83_LOGNORMAL_PHONE_DURATION",
    modelInference: false,
    automaticAlignmentCandidate: true,
    sourceTimelineMutated: false,
    warnings,
    limitations: [
      "This aligns a supplied phoneme sequence; it does not recognize lyrics or generate phonemes from raw audio.",
      "Frame posterior probabilities must come from an independently validated AIVAULT acoustic model.",
      "The DH-83 duration model must be trained on approved, representative data; synthetic metrics are not evidence of singing accuracy.",
      "The monotonic aligner assigns every frame to the supplied sequence and has no optional-silence or transcript-mismatch recovery in this version.",
      "Every returned boundary is a candidate and requires human review before use in production lip-sync."
    ]
  });
}
