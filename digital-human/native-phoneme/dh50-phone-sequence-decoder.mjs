/**
 * DH-50 CPU phone bigram model and Viterbi decoder.
 * Transition statistics are estimated only from the DH-48 speaker training partition.
 */
import { splitBySpeaker } from "./dh48-cpu-phoneme-trainer.mjs";
const finite = Number.isFinite;
function assert(condition, code, Type = TypeError) { if (!condition) throw new Type(code); }

export function trainPhoneTransitionModel(compiledSamples, {
  split = {},
  smoothing = 0.5
} = {}) {
  assert(finite(smoothing) && smoothing > 0 && smoothing <= 10, "SMOOTHING_INVALID", RangeError);
  const partition = splitBySpeaker(compiledSamples, split);
  const trainingSpeakers = new Set(partition.speakers.train);
  const trainingSamples = compiledSamples.filter(sample => trainingSpeakers.has(sample.speakerId));
  assert(trainingSamples.length > 0, "NO_TRAINING_SAMPLES");
  const inventory = compiledSamples[0].phoneInventory;
  const index = new Map(inventory.map((phone, i) => [phone, i]));
  const startCounts = new Array(inventory.length).fill(0);
  const transitions = Array.from({ length: inventory.length }, () => new Array(inventory.length).fill(0));
  let transitionCount = 0;
  for (const sample of trainingSamples) {
    assert(Array.isArray(sample.frames) && sample.frames.length > 0, "TRAINING_FRAMES_REQUIRED");
    let previousTime = -Infinity, previousPhone = -1;
    for (const [frameIndex, frame] of sample.frames.entries()) {
      assert(finite(frame.timeMs) && frame.timeMs > previousTime, "FRAME_TIMESTAMPS_NOT_STRICTLY_INCREASING");
      previousTime = frame.timeMs;
      const phoneId = frame.target?.phoneId;
      assert(Number.isInteger(phoneId) && phoneId >= 0 && phoneId < inventory.length,
        "PHONE_TARGET_INVALID");
      if (frameIndex === 0) startCounts[phoneId]++;
      if (previousPhone >= 0) {
        transitions[previousPhone][phoneId]++;
        transitionCount++;
      }
      previousPhone = phoneId;
    }
  }
  const startTotal = startCounts.reduce((a, b) => a + b, 0) + smoothing * inventory.length;
  const startProbabilities = startCounts.map(value => (value + smoothing) / startTotal);
  const transitionProbabilities = transitions.map(row => {
    const total = row.reduce((a, b) => a + b, 0) + smoothing * inventory.length;
    return row.map(value => (value + smoothing) / total);
  });
  return {
    schemaVersion: "1.0.0",
    architecture: "AIVAULT_DH50_PHONE_BIGRAM_VITERBI_V1",
    phoneInventory: inventory.slice(),
    startProbabilities,
    transitionProbabilities,
    logStart: startProbabilities.map(Math.log),
    logTransition: transitionProbabilities.map(row => row.map(Math.log)),
    smoothing,
    training: {
      speakers: [...trainingSpeakers],
      sampleIds: trainingSamples.map(sample => sample.sampleId),
      transitionCount,
      speakerDisjoint: true,
      usesTrainingPartitionOnly: true
    },
    modelTraining: true,
    modelInference: false,
    limitations: [
      "Bigram transitions are a simple label-sequence prior, not a language model.",
      "Acoustic emissions must come from a separate model such as DH-48.",
      "Transition quality depends on the size and balance of approved training annotations.",
      "This decoder does not perform ASR, singing-specific recognition, forced alignment, or viseme animation."
    ]
  };
}

export function decodePhoneSequence(emissionProbabilities, transitionModel) {
  assert(transitionModel?.architecture === "AIVAULT_DH50_PHONE_BIGRAM_VITERBI_V1",
    "DH50_TRANSITION_MODEL_REQUIRED");
  const count = transitionModel.phoneInventory.length;
  assert(Array.isArray(emissionProbabilities) && emissionProbabilities.length > 0,
    "EMISSION_SEQUENCE_REQUIRED");
  const logTransition = transitionModel.logTransition;
  const logStart = transitionModel.logStart;
  assert(Array.isArray(logTransition) && logTransition.length === count &&
    Array.isArray(logStart) && logStart.length === count, "TRANSITION_MATRIX_INVALID");
  const logEmission = emissionProbabilities.map(row => {
    assert(Array.isArray(row) && row.length === count && row.every(value =>
      finite(value) && value >= 0 && value <= 1), "EMISSION_ROW_INVALID");
    const total = row.reduce((a, b) => a + b, 0);
    assert(total > 0, "EMISSION_ROW_ZERO");
    return row.map(value => Math.log(Math.max(value / total, 1e-12)));
  });
  let previous = logStart.map((value, phone) => value + logEmission[0][phone]);
  const backPointers = [];
  for (let t = 1; t < logEmission.length; t++) {
    const current = new Array(count).fill(-Infinity), back = new Array(count).fill(0);
    for (let next = 0; next < count; next++) {
      for (let prior = 0; prior < count; prior++) {
        const score = previous[prior] + logTransition[prior][next];
        if (score > current[next]) { current[next] = score; back[next] = prior; }
      }
      current[next] += logEmission[t][next];
    }
    previous = current;
    backPointers.push(back);
  }
  let state = previous.reduce((best, value, index) => value > previous[best] ? index : best, 0);
  const logScore = previous[state];
  const path = new Array(logEmission.length);
  path[path.length - 1] = state;
  for (let t = backPointers.length - 1; t >= 0; t--) {
    state = backPointers[t][state];
    path[t] = state;
  }
  return {
    phoneIds: path,
    phones: path.map(id => transitionModel.phoneInventory[id]),
    logScore,
    frameCount: path.length,
    decoder: "VITERBI_BIGRAM",
    modelInference: true
  };
}
