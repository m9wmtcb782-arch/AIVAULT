/**
 * DH-50 CPU phoneme sequence decoder.
 * Estimates a speaker-disjoint first-order transition model from approved annotations
 * and decodes caller-supplied frame emission probabilities with Viterbi.
 */
function assert(condition, code, Type = TypeError) {
  if (!condition) throw new TypeError(code);
}
function logProbability(value) { return Math.log(Math.max(value, 1e-12)); }

export function trainPhoneTransitionModel(compiledSamples, {
  splitManifest,
  smoothing = 0.5
} = {}) {
  assert(Array.isArray(compiledSamples) && compiledSamples.length >= 3, "COMPILED_SAMPLES_REQUIRED");
  assert(splitManifest?.leakageChecked === true &&
    Array.isArray(splitManifest.speakers?.train) &&
    splitManifest.speakers.train.length > 0, "VERIFIED_TRAIN_SPEAKER_SPLIT_REQUIRED");
  assert(Number.isFinite(smoothing) && smoothing > 0 && smoothing <= 10, "TRANSITION_SMOOTHING_INVALID");
  const trainSpeakers = new Set(splitManifest.speakers.train);
  const phoneInventory = compiledSamples[0]?.phoneInventory;
  assert(Array.isArray(phoneInventory) && phoneInventory.length >= 2 &&
    new Set(phoneInventory).size === phoneInventory.length, "PHONE_INVENTORY_INVALID");
  const count = phoneInventory.length;
  const transitionCounts = Array.from({ length: count }, () => new Array(count).fill(smoothing));
  const initialCounts = new Array(count).fill(smoothing);
  let transitionObservations = 0, sequenceCount = 0;
  const usedSamples = [];
  for (const sample of compiledSamples) {
    if (!trainSpeakers.has(sample.speakerId)) continue;
    assert(Array.isArray(sample.frames) && sample.frames.length > 0, "TRAINING_SEQUENCE_EMPTY");
    assert(JSON.stringify(sample.phoneInventory) === JSON.stringify(phoneInventory), "PHONE_INVENTORY_MISMATCH");
    const ids = sample.frames.map(frame => frame.target?.phoneId);
    assert(ids.every(id => Number.isInteger(id) && id >= 0 && id < count), "PHONE_TARGET_INVALID");
    initialCounts[ids[0]]++;
    for (let i = 1; i < ids.length; i++) {
      transitionCounts[ids[i - 1]][ids[i]]++;
      transitionObservations++;
    }
    sequenceCount++;
    usedSamples.push(sample.sampleId);
  }
  assert(sequenceCount > 0, "NO_TRAINING_SPEAKER_SEQUENCES");
  const normalize = row => {
    const sum = row.reduce((a, b) => a + b, 0);
    return row.map(value => value / sum);
  };
  return {
    architecture: "AIVAULT_DH50_FIRST_ORDER_MARKOV_VITERBI_V1",
    phoneInventory: phoneInventory.slice(),
    initialProbabilities: normalize(initialCounts),
    transitionProbabilities: transitionCounts.map(normalize),
    trainingSpeakerIds: [...trainSpeakers],
    trainingSampleIds: usedSamples,
    transitionObservations,
    sequenceCount,
    smoothing,
    provenance: {
      annotationSource: "DH47_APPROVED_HUMAN_ANNOTATION_DECLARATIONS",
      speakerDisjoint: true,
      rightsGate: "PASSED_DECLARATIONS_ONLY",
      realCorpusVerified: false
    },
    limitations: [
      "Transition probabilities are estimated from caller-supplied approved phone labels.",
      "The first-order Markov assumption cannot represent long-range linguistic context.",
      "Emission probabilities must come from a separate acoustic model.",
      "No CTC blank handling, pronunciation lexicon, language model, forced alignment, or singing-specific decoding is included.",
      "Rights and consent declarations require independent legal and provenance review."
    ]
  };
}

export function decodePhoneSequence(emissionProbabilities, transitionModel) {
  assert(transitionModel?.architecture === "AIVAULT_DH50_FIRST_ORDER_MARKOV_VITERBI_V1",
    "DH50_TRANSITION_MODEL_REQUIRED");
  const phoneCount = transitionModel.phoneInventory.length;
  assert(Array.isArray(emissionProbabilities) && emissionProbabilities.length > 0,
    "EMISSION_SEQUENCE_REQUIRED");
  const emissions = emissionProbabilities.map(row => {
    assert(Array.isArray(row) && row.length === phoneCount &&
      row.every(value => Number.isFinite(value) && value >= 0), "EMISSION_ROW_INVALID");
    const sum = row.reduce((a, b) => a + b, 0);
    assert(sum > 0, "EMISSION_ROW_ZERO_MASS");
    return row.map(value => value / sum);
  });
  assert(Array.isArray(transitionModel.initialProbabilities) &&
    transitionModel.initialProbabilities.length === phoneCount &&
    transitionModel.initialProbabilities.every(value => Number.isFinite(value) && value >= 0) &&
    transitionModel.initialProbabilities.some(value => value > 0), "INITIAL_PROBABILITIES_INVALID");
  assert(Array.isArray(transitionModel.transitionProbabilities) &&
    transitionModel.transitionProbabilities.length === phoneCount &&
    transitionModel.transitionProbabilities.every(row => Array.isArray(row) &&
      row.length === phoneCount && row.every(value => Number.isFinite(value) && value >= 0) &&
      row.some(value => value > 0)), "TRANSITION_MATRIX_INVALID");
  const normalize = row => {
    const sum = row.reduce((a, b) => a + b, 0);
    return row.map(value => value / sum);
  };
  const initialProbabilities = normalize(transitionModel.initialProbabilities);
  const transitionProbabilities = transitionModel.transitionProbabilities.map(normalize);

  const length = emissions.length;
  let previous = initialProbabilities.map((prior, state) =>
    logProbability(prior) + logProbability(emissions[0][state]));
  const backPointers = Array.from({ length }, () => new Array(phoneCount).fill(0));
  for (let time = 1; time < length; time++) {
    const current = new Array(phoneCount).fill(-Infinity);
    for (let state = 0; state < phoneCount; state++) {
      let bestScore = -Infinity, bestPrevious = 0;
      for (let prior = 0; prior < phoneCount; prior++) {
        const score = previous[prior] +
          logProbability(transitionProbabilities[prior][state]);
        if (score > bestScore) {
          bestScore = score;
          bestPrevious = prior;
        }
      }
      current[state] = bestScore + logProbability(emissions[time][state]);
      backPointers[time][state] = bestPrevious;
    }
    previous = current;
  }
  let finalState = 0;
  for (let state = 1; state < phoneCount; state++) {
    if (previous[state] > previous[finalState]) finalState = state;
  }
  const score = previous[finalState];
  const phoneIds = new Array(length);
  phoneIds[length - 1] = finalState;
  for (let time = length - 1; time > 0; time--) {
    phoneIds[time - 1] = backPointers[time][phoneIds[time]];
  }
  return {
    phoneIds,
    phones: phoneIds.map(id => transitionModel.phoneInventory[id]),
    logScore: score,
    frameCount: length,
    decoder: "VITERBI_FIRST_ORDER_MARKOV",
    modelInference: true,
    deployment: false
  };
}
