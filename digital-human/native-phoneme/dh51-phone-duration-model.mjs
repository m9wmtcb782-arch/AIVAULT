/**
 * DH-51 CPU phone-duration model and semi-Markov Viterbi decoder.
 * Duration statistics are learned from contiguous runs in the DH-48 speaker training partition.
 */
import { splitBySpeaker } from "./dh48-cpu-phoneme-trainer.mjs";
const finite = Number.isFinite;
function assert(condition, code, Type = TypeError) { if (!condition) throw new TypeError(code); }

export function trainPhoneDurationModel(compiledSamples, {
  split = {},
  minDurationFrames = 1,
  maxDurationFrames = 300,
  varianceFloor = 0.05
} = {}) {
  assert(Number.isInteger(minDurationFrames) && minDurationFrames >= 1, "MIN_DURATION_INVALID");
  assert(Number.isInteger(maxDurationFrames) && maxDurationFrames >= minDurationFrames &&
    maxDurationFrames <= 2000, "MAX_DURATION_INVALID");
  assert(finite(varianceFloor) && varianceFloor > 0 && varianceFloor <= 2, "VARIANCE_FLOOR_INVALID");
  const partition = splitBySpeaker(compiledSamples, split);
  const trainingSpeakers = new Set(partition.speakers.train);
  const trainingSamples = compiledSamples.filter(sample => trainingSpeakers.has(sample.speakerId));
  assert(trainingSamples.length > 0, "NO_TRAINING_SAMPLES");
  const inventory = compiledSamples[0].phoneInventory;
  const runs = Array.from({ length: inventory.length }, () => []);
  let totalRuns = 0;
  for (const sample of trainingSamples) {
    const hopMs = sample.featureSpec?.hopMs;
    assert(finite(hopMs) && hopMs > 0, "FRAME_HOP_REQUIRED");
    assert(Array.isArray(sample.frames) && sample.frames.length > 0, "TRAINING_FRAMES_REQUIRED");
    let activePhone = null, runStart = 0, runCount = 0, previousTime = -Infinity;
    const flush = () => {
      if (activePhone !== null) {
        const durationFrames = runCount;
        if (durationFrames >= minDurationFrames && durationFrames <= maxDurationFrames) {
          runs[activePhone].push(durationFrames * hopMs / 1000);
          totalRuns++;
        }
      }
    };
    for (const [i, frame] of sample.frames.entries()) {
      assert(finite(frame.timeMs) && frame.timeMs > previousTime, "FRAME_TIMESTAMPS_INVALID");
      if (previousTime > -Infinity && frame.timeMs - previousTime > hopMs * 1.75) {
        flush(); activePhone = null; runCount = 0;
      }
      const phone = frame.target?.phoneId;
      assert(Number.isInteger(phone) && phone >= 0 && phone < inventory.length, "PHONE_TARGET_INVALID");
      if (phone !== activePhone) {
        flush(); activePhone = phone; runStart = i; runCount = 1;
      } else runCount++;
      previousTime = frame.timeMs;
    }
    flush();
  }
  assert(totalRuns > 0, "NO_VALID_PHONE_DURATION_RUNS");
  const statistics = runs.map((durations, phoneId) => {
    const logs = durations.map(Math.log);
    const count = logs.length;
    const meanLogSeconds = count ? logs.reduce((a, b) => a + b, 0) / count : 0;
    const varianceLogSeconds = count > 1
      ? logs.reduce((sum, value) => sum + (value - meanLogSeconds) ** 2, 0) / (count - 1)
      : varianceFloor;
    return {
      phoneId,
      phone: inventory[phoneId],
      observedRuns: count,
      meanLogSeconds: count ? meanLogSeconds : Math.log(0.05),
      varianceLogSeconds: Math.max(varianceFloor, varianceLogSeconds),
      unseen: count === 0
    };
  });
  return {
    schemaVersion: "1.0.0",
    architecture: "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
    phoneInventory: inventory.slice(),
    statistics,
    minDurationFrames,
    maxDurationFrames,
    training: {
      speakers: [...trainingSpeakers],
      sampleIds: trainingSamples.map(sample => sample.sampleId),
      observedRuns: totalRuns,
      speakerDisjoint: true,
      usesTrainingPartitionOnly: true
    },
    modelTraining: true,
    modelInference: false,
    limitations: [
      "Durations are estimated from contiguous frame labels and inherit annotation timing error.",
      "Gaps in frame timestamps split runs; this model does not infer missing labels.",
      "Unseen phones use a conservative fallback duration prior.",
      "No singing-specific melisma, vibrato, breath, or tempo-conditioned duration model is included."
    ]
  };
}

function durationLogProbability(frames, hopSeconds, stat) {
  const seconds = Math.max(hopSeconds * frames, 1e-4);
  const logSeconds = Math.log(seconds);
  const variance = stat.varianceLogSeconds;
  return -0.5 * (Math.log(2 * Math.PI * variance) +
    ((logSeconds - stat.meanLogSeconds) ** 2) / variance) - logSeconds;
}

export function decodePhoneSegments(emissionProbabilities, transitionModel, durationModel, {
  hopMs = 10,
  maxDurationFrames = durationModel?.maxDurationFrames ?? 300,
  transitionWeight = 1,
  durationWeight = 1
} = {}) {
  assert(transitionModel?.architecture === "AIVAULT_DH50_PHONE_BIGRAM_VITERBI_V1",
    "DH50_TRANSITION_MODEL_REQUIRED");
  assert(durationModel?.architecture === "AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
    "DH51_DURATION_MODEL_REQUIRED");
  assert(finite(hopMs) && hopMs > 0, "FRAME_HOP_INVALID");
  assert(Number.isInteger(maxDurationFrames) && maxDurationFrames >= 1 &&
    maxDurationFrames <= durationModel.maxDurationFrames, "MAX_DURATION_INVALID");
  assert(finite(transitionWeight) && transitionWeight >= 0 && transitionWeight <= 10,
    "TRANSITION_WEIGHT_INVALID");
  assert(finite(durationWeight) && durationWeight >= 0 && durationWeight <= 10,
    "DURATION_WEIGHT_INVALID");
  const inventory = transitionModel.phoneInventory;
  const count = inventory.length;
  assert(JSON.stringify(inventory) === JSON.stringify(durationModel.phoneInventory),
    "PHONE_INVENTORY_MISMATCH");
  assert(Array.isArray(emissionProbabilities) && emissionProbabilities.length > 0,
    "EMISSION_SEQUENCE_REQUIRED");
  const T = emissionProbabilities.length;
  const prefix = Array.from({ length: count }, () => new Array(T + 1).fill(0));
  for (let t = 0; t < T; t++) {
    const row = emissionProbabilities[t];
    assert(Array.isArray(row) && row.length === count && row.every(v => finite(v) && v >= 0 && v <= 1),
      "EMISSION_ROW_INVALID");
    const sum = row.reduce((a, b) => a + b, 0);
    assert(sum > 0, "EMISSION_ROW_ZERO");
    for (let p = 0; p < count; p++) {
      prefix[p][t + 1] = prefix[p][t] + Math.log(Math.max(row[p] / sum, 1e-12));
    }
  }
  const dp = Array.from({ length: T + 1 }, () => new Array(count).fill(-Infinity));
  const back = Array.from({ length: T + 1 }, () => new Array(count).fill(null));
  const hopSeconds = hopMs / 1000;
  for (let end = 1; end <= T; end++) {
    const longest = Math.min(maxDurationFrames, end);
    for (let phone = 0; phone < count; phone++) {
      const stat = durationModel.statistics[phone];
      let bestScore = -Infinity, bestStart = -1, bestPrevious = -1;
      for (let duration = 1; duration <= longest; duration++) {
        const start = end - duration;
        const emissionScore = prefix[phone][end] - prefix[phone][start];
        const durationScore = durationWeight * durationLogProbability(duration, hopSeconds, stat);
        if (start === 0) {
          const score = transitionModel.logStart[phone] + emissionScore + durationScore;
          if (score > bestScore) { bestScore = score; bestStart = 0; bestPrevious = -1; }
        } else {
          for (let prior = 0; prior < count; prior++) {
            if (prior === phone || !finite(dp[start][prior])) continue;
            const score = dp[start][prior] + transitionWeight *
              transitionModel.logTransition[prior][phone] + emissionScore + durationScore;
            if (score > bestScore) { bestScore = score; bestStart = start; bestPrevious = prior; }
          }
        }
      }
      dp[end][phone] = bestScore;
      if (bestStart >= 0) back[end][phone] = { start: bestStart, previous: bestPrevious };
    }
  }
  let phone = dp[T].reduce((best, row, index) => row > dp[T][best] ? index : best, 0);
  assert(finite(dp[T][phone]), "NO_VALID_SEGMENTATION");
  const segments = [];
  let end = T;
  while (end > 0) {
    const pointer = back[end][phone];
    assert(pointer, "BACKTRACE_FAILED");
    segments.push({
      phoneId: phone,
      phone: inventory[phone],
      startFrame: pointer.start,
      endFrame: end,
      durationFrames: end - pointer.start,
      startMs: pointer.start * hopMs,
      endMs: end * hopMs
    });
    end = pointer.start;
    phone = pointer.previous;
    if (end > 0) assert(phone >= 0, "BACKTRACE_STATE_INVALID");
  }
  segments.reverse();
  return {
    segments,
    frameCount: T,
    hopMs,
    logScore: Math.max(...dp[T]),
    decoder: "SEMI_MARKOV_VITERBI_LOGNORMAL_DURATION",
    modelInference: true,
    limitations: ["Frame emissions are supplied by an acoustic model; this decoder does not process raw audio."]
  };
}
