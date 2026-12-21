/**
 * DH-70 gap-aware singing phoneme alignment candidate engine.
 *
 * Inserts optional, caller-scored non-phone gaps around a supplied phone sequence.
 * A gap score is not proof of silence: it may come from VAD, annotation, or another
 * independently validated source. CTC blank is deliberately not treated as silence.
 */
const finite = Number.isFinite;
const SHA256 = /^[a-f0-9]{64}$/i;
function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}
function durationScore(frames, hopMs, stat) {
  const seconds = Math.max(frames * hopMs / 1000, 1e-4);
  const logSeconds = Math.log(seconds);
  const variance = stat.varianceLogSeconds;
  return -0.5 * (Math.log(2 * Math.PI * variance) +
    ((logSeconds - stat.meanLogSeconds) ** 2) / variance) - logSeconds;
}
function validateDurationModel(model, inventory) {
  assert(model?.architecture === "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
    "DH51_DURATION_MODEL_REQUIRED");
  assert(Array.isArray(model.phoneInventory) &&
    JSON.stringify(model.phoneInventory) === JSON.stringify(inventory),
  "PHONE_INVENTORY_MISMATCH");
  assert(Array.isArray(model.statistics) && model.statistics.length === inventory.length,
    "DH51_STATISTICS_INVALID");
  for (const stat of model.statistics) {
    assert(finite(stat.meanLogSeconds) && finite(stat.varianceLogSeconds) &&
      stat.varianceLogSeconds > 0, "DH51_DURATION_STATISTIC_INVALID");
  }
}

/**
 * Aligns known phones while permitting optional caller-scored gaps before, between,
 * and after phones. Gap intervals are returned separately and never inserted into
 * the phone sequence, so downstream lyric-to-phone mapping remains stable.
 */
export function alignSingingPhonemesWithGaps({
  phonemes,
  frameProbabilities,
  gapPosterior,
  phoneInventory,
  durationModel,
  hopMs = 10,
  sourceAudioSha256,
  maxPhoneDurationFrames = 120,
  maxGapFrames = 80,
  durationWeight = 1,
  gapWeight = 1
} = {}) {
  assert(Array.isArray(phonemes) && phonemes.length > 0 && phonemes.length <= 240,
    "PHONEME_SEQUENCE_INVALID");
  assert(Array.isArray(phoneInventory) && phoneInventory.length >= 2 &&
    phoneInventory.every(x => typeof x === "string" && x.trim()) &&
    new Set(phoneInventory).size === phoneInventory.length, "PHONE_INVENTORY_INVALID");
  validateDurationModel(durationModel, phoneInventory);
  assert(Array.isArray(frameProbabilities) && frameProbabilities.length > 0 &&
    frameProbabilities.length <= 6000, "FRAME_PROBABILITIES_INVALID");
  assert(Array.isArray(gapPosterior) && gapPosterior.length === frameProbabilities.length,
    "GAP_POSTERIOR_LENGTH_MISMATCH");
  assert(finite(hopMs) && hopMs > 0 && hopMs <= 100, "FRAME_HOP_INVALID");
  assert(SHA256.test(sourceAudioSha256 || ""), "SOURCE_AUDIO_SHA256_REQUIRED");
  assert(Number.isInteger(maxPhoneDurationFrames) && maxPhoneDurationFrames >= 1 &&
    maxPhoneDurationFrames <= 120, "MAX_PHONE_DURATION_INVALID");
  assert(Number.isInteger(maxGapFrames) && maxGapFrames >= 0 && maxGapFrames <= 120,
    "MAX_GAP_FRAMES_INVALID");
  assert(finite(durationWeight) && durationWeight >= 0 && durationWeight <= 10,
    "DURATION_WEIGHT_INVALID");
  assert(finite(gapWeight) && gapWeight >= 0 && gapWeight <= 10, "GAP_WEIGHT_INVALID");

  const indexByPhone = new Map(phoneInventory.map((phone, index) => [phone, index]));
  const sequence = phonemes.map((item, index) => {
    assert(item && typeof item.symbol === "string" && indexByPhone.has(item.symbol),
      "PHONEME_NOT_IN_INVENTORY:" + index);
    if (item.syllableId !== undefined) {
      assert(typeof item.syllableId === "string" && item.syllableId.trim(),
        "SYLLABLE_ID_INVALID:" + index);
    }
    return { ...item, phoneId: indexByPhone.get(item.symbol) };
  });

  const T = frameProbabilities.length;
  const N = sequence.length;
  const estimatedSteps = N * T * (maxGapFrames + 1) * maxPhoneDurationFrames;
  assert(estimatedSteps <= 30_000_000, "ALIGNMENT_COMPUTE_BUDGET_EXCEEDED");

  const phonePrefix = Array.from({ length: phoneInventory.length },
    () => new Array(T + 1).fill(0));
  const gapPrefix = new Array(T + 1).fill(0);
  for (let t = 0; t < T; t++) {
    const row = frameProbabilities[t];
    assert(Array.isArray(row) && row.length === phoneInventory.length &&
      row.every(value => finite(value) && value >= 0 && value <= 1),
    "FRAME_POSTERIOR_ROW_INVALID:" + t);
    const total = row.reduce((sum, value) => sum + value, 0);
    assert(total > 0, "FRAME_POSTERIOR_ROW_ZERO:" + t);
    for (let p = 0; p < phoneInventory.length; p++) {
      phonePrefix[p][t + 1] = phonePrefix[p][t] +
        Math.log(Math.max(row[p] / total, 1e-12));
    }
    const gap = gapPosterior[t];
    assert(finite(gap) && gap >= 0 && gap <= 1, "GAP_POSTERIOR_INVALID:" + t);
    gapPrefix[t + 1] = gapPrefix[t] + Math.log(Math.max(gap, 1e-12));
  }

  // dp[i][t]: best score after i phones, ending at frame t (before next optional gap).
  const dp = Array.from({ length: N + 1 },
    () => new Array(T + 1).fill(-Infinity));
  const back = Array.from({ length: N + 1 },
    () => new Array(T + 1).fill(null));
  dp[0][0] = 0;

  for (let i = 1; i <= N; i++) {
    const phone = sequence[i - 1];
    const stat = durationModel.statistics[phone.phoneId];
    for (let end = 1; end <= T; end++) {
      const maxDuration = Math.min(maxPhoneDurationFrames, end);
      const maxGap = Math.min(maxGapFrames, end - 1);
      let best = -Infinity;
      let bestPointer = null;
      for (let gapFrames = 0; gapFrames <= maxGap; gapFrames++) {
        for (let durationFrames = 1; durationFrames <= maxDuration; durationFrames++) {
          const phoneStart = end - durationFrames;
          const gapStart = phoneStart - gapFrames;
          if (gapStart < 0) continue;
          const prior = dp[i - 1][gapStart];
          if (!finite(prior)) continue;
          const phoneScore = phonePrefix[phone.phoneId][end] -
            phonePrefix[phone.phoneId][phoneStart];
          const gapScore = gapWeight *
            (gapPrefix[phoneStart] - gapPrefix[gapStart]);
          const score = prior + gapScore + phoneScore +
            durationWeight * durationScore(durationFrames, hopMs, stat);
          if (score > best) {
            best = score;
            bestPointer = { previousEnd: gapStart, gapStart, phoneStart };
          }
        }
      }
      if (bestPointer) {
        dp[i][end] = best;
        back[i][end] = bestPointer;
      }
    }
  }

  // Permit a trailing gap too; it is scored separately and is not a phone.
  let bestScore = -Infinity;
  let bestPhoneEnd = -1;
  let trailingGapFrames = 0;
  for (let gapFrames = 0; gapFrames <= Math.min(maxGapFrames, T); gapFrames++) {
    const phoneEnd = T - gapFrames;
    const prior = dp[N][phoneEnd];
    if (!finite(prior)) continue;
    const score = prior + gapWeight * (gapPrefix[T] - gapPrefix[phoneEnd]);
    if (score > bestScore) {
      bestScore = score;
      bestPhoneEnd = phoneEnd;
      trailingGapFrames = gapFrames;
    }
  }
  assert(bestPhoneEnd >= 0, "NO_VALID_GAP_AWARE_ALIGNMENT");

  const alignedPhones = new Array(N);
  const gaps = [];
  let end = bestPhoneEnd;
  for (let i = N; i > 0; i--) {
    const pointer = back[i][end];
    assert(pointer, "ALIGNMENT_BACKTRACE_FAILED");
    const phone = sequence[i - 1];
    const start = pointer.phoneStart;
    const durationFrames = end - start;
    const phoneLogScore = phonePrefix[phone.phoneId][end] -
      phonePrefix[phone.phoneId][start];
    alignedPhones[i - 1] = {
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
      meanFramePosterior: Math.exp(phoneLogScore / durationFrames),
      requiresHumanReview: true
    };
    if (pointer.phoneStart > pointer.gapStart) {
      const gapStart = pointer.gapStart;
      const gapEnd = pointer.phoneStart;
      gaps.push({
        startFrame: gapStart,
        endFrame: gapEnd,
        startMs: gapStart * hopMs,
        endMs: gapEnd * hopMs,
        durationFrames: gapEnd - gapStart,
        meanGapPosterior: Math.exp(
          (gapPrefix[gapEnd] - gapPrefix[gapStart]) / (gapEnd - gapStart)
        ),
        evidence: "CALLER_SUPPLIED_GAP_POSTERIOR",
        requiresHumanReview: true
      });
    }
    end = pointer.previousEnd;
  }
  assert(end === 0, "ALIGNMENT_DID_NOT_COVER_AUDIO_START");
  if (trailingGapFrames > 0) {
    const start = bestPhoneEnd;
    gaps.push({
      startFrame: start, endFrame: T,
      startMs: start * hopMs, endMs: T * hopMs,
      durationFrames: trailingGapFrames,
      meanGapPosterior: Math.exp((gapPrefix[T] - gapPrefix[start]) / trailingGapFrames),
      evidence: "CALLER_SUPPLIED_GAP_POSTERIOR",
      requiresHumanReview: true
    });
  }
  gaps.sort((a, b) => a.startFrame - b.startFrame);

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH70_GAP_AWARE_SINGING_PHONEME_ALIGNMENT",
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    durationMs: T * hopMs,
    hopMs,
    phonemes: alignedPhones,
    gaps,
    summary: {
      phonemeCount: alignedPhones.length,
      gapCount: gaps.length,
      frameCount: T,
      phoneFrames: alignedPhones.reduce((sum, item) => sum + item.durationFrames, 0),
      gapFrames: gaps.reduce((sum, item) => sum + item.durationFrames, 0)
    },
    alignmentStatus: "candidate_requires_human_review",
    gapEvidenceSource: "CALLER_SUPPLIED_GAP_POSTERIOR",
    ctcBlankTreatedAsSilence: false,
    modelInference: false,
    sourceTimelineMutated: false,
    warnings: gaps.length ? ["GAP_INTERVALS_REQUIRE_HUMAN_REVIEW"] : [],
    limitations: [
      "The supplied gap posterior is not independently validated by this module and does not prove acoustic silence.",
      "CTC blank is not interpreted as silence; a separate gap/VAD/annotation signal must be supplied.",
      "This aligns a known phoneme sequence and does not transcribe lyrics or decode raw audio.",
      "The duration model and frame posteriors must come from independently validated AIVAULT models.",
      "All boundaries remain candidates requiring human review."
    ]
  });
}
