/**
 * DH-65 AIVAULT-owned CTC sequence objective and greedy decoder.
 * Computes stable CTC forward/backward loss and gradients with respect to
 * frame logits. It does not train a neural network or recognize raw audio.
 */
const finite = Number.isFinite, NEG_INF = -Infinity;
function assert(condition, code, Type = TypeError) { if (!condition) throw new Type(code); }
function logSumExp(values) {
  let max = NEG_INF;
  for (const value of values) if (value > max) max = value;
  if (max === NEG_INF) return NEG_INF;
  let sum = 0; for (const value of values) sum += Math.exp(value - max);
  return max + Math.log(sum);
}
function logSoftmax(row) { const z = logSumExp(row); return row.map(v => v - z); }
function validate(logits, labels, blankId, options) {
  assert(Array.isArray(logits) && logits.length > 0 && logits.length <= options.maxFrames, "CTC_LOGITS_INVALID");
  assert(Array.isArray(logits[0]) && logits[0].length >= 2 && logits[0].length <= 257, "CTC_CLASS_COUNT_INVALID");
  const classes = logits[0].length;
  assert(Number.isInteger(blankId) && blankId >= 0 && blankId < classes, "CTC_BLANK_ID_INVALID");
  assert(Array.isArray(labels) && labels.length <= 240, "CTC_LABEL_SEQUENCE_INVALID");
  assert(labels.every(id => Number.isInteger(id) && id >= 0 && id < classes && id !== blankId), "CTC_LABEL_ID_INVALID");
  assert(logits.every(row => Array.isArray(row) && row.length === classes && row.every(finite)), "CTC_LOGIT_ROW_INVALID");
  const minFrames = labels.length + labels.reduce((sum, id, i) => sum + (i > 0 && id === labels[i - 1] ? 1 : 0), 0);
  assert(logits.length >= minFrames, "CTC_INSUFFICIENT_FRAMES");
  assert(logits.length * (labels.length * 2 + 1) <= options.maxDynamicSteps, "CTC_COMPUTE_BUDGET_EXCEEDED", RangeError);
  return classes;
}
export function computeDh65CtcLossAndGradient({ logits, labels, blankId, maxFrames = 6000, maxDynamicSteps = 1500000 } = {}) {
  const classes = validate(logits, labels, blankId, { maxFrames, maxDynamicSteps });
  const frameCount = logits.length;
  const extended = new Array(labels.length * 2 + 1).fill(blankId);
  for (let i = 0; i < labels.length; i++) extended[i * 2 + 1] = labels[i];
  const states = extended.length, lp = logits.map(logSoftmax);
  const alpha = Array.from({ length: frameCount }, () => new Array(states).fill(NEG_INF));
  alpha[0][0] = lp[0][blankId];
  if (states > 1) alpha[0][1] = lp[0][extended[1]];
  for (let t = 1; t < frameCount; t++) for (let s = 0; s < states; s++) {
    const incoming = [alpha[t - 1][s]];
    if (s >= 1) incoming.push(alpha[t - 1][s - 1]);
    if (s >= 2 && extended[s] !== blankId && extended[s] !== extended[s - 2]) incoming.push(alpha[t - 1][s - 2]);
    alpha[t][s] = lp[t][extended[s]] + logSumExp(incoming);
  }
  const logLikelihood = states === 1 ? alpha[frameCount - 1][0] :
    logSumExp([alpha[frameCount - 1][states - 1], alpha[frameCount - 1][states - 2]]);
  assert(finite(logLikelihood), "CTC_NO_VALID_PATH");
  // beta[t][s] is the suffix score after frame t, excluding emission at t.
  const beta = Array.from({ length: frameCount }, () => new Array(states).fill(NEG_INF));
  beta[frameCount - 1][states - 1] = 0;
  if (states > 1) beta[frameCount - 1][states - 2] = 0;
  for (let t = frameCount - 2; t >= 0; t--) for (let s = 0; s < states; s++) {
    const outgoing = [lp[t + 1][extended[s]] + beta[t + 1][s]];
    if (s + 1 < states) outgoing.push(lp[t + 1][extended[s + 1]] + beta[t + 1][s + 1]);
    if (s + 2 < states && extended[s + 2] !== blankId && extended[s + 2] !== extended[s])
      outgoing.push(lp[t + 1][extended[s + 2]] + beta[t + 1][s + 2]);
    beta[t][s] = logSumExp(outgoing);
  }
  const gradients = []; let posteriorMassError = 0;
  for (let t = 0; t < frameCount; t++) {
    const occupancy = new Array(classes).fill(0);
    for (let s = 0; s < states; s++) {
      const v = alpha[t][s] + beta[t][s] - logLikelihood;
      if (finite(v)) occupancy[extended[s]] += Math.exp(v);
    }
    const mass = occupancy.reduce((a, b) => a + b, 0);
    posteriorMassError = Math.max(posteriorMassError, Math.abs(1 - mass));
    const probabilities = lp[t].map(Math.exp);
    gradients.push(probabilities.map((p, c) => p - occupancy[c]));
  }
  return Object.freeze({
    schemaVersion: "1.0.0", method: "DH65_CTC_FORWARD_BACKWARD",
    loss: -logLikelihood, logLikelihood, gradients, blankId,
    frameCount, labelCount: labels.length, stateCount: states, posteriorMassError,
    gradientBasis: "SOFTMAX_MINUS_CTC_CLASS_OCCUPANCY",
    modelTraining: false, modelInference: false, requiresHumanReview: true,
    limitations: [
      "Computes CTC objective and logits gradients only; it does not backpropagate into an acoustic network or update weights.",
      "Input logits must come from an independently implemented AIVAULT acoustic model.",
      "CTC alone does not solve singing accompaniment, sustained vowels, vibrato, or melisma.",
      "No real singing corpus, trained CTC checkpoint, or accuracy evaluation is included."
    ]
  });
}
export function decodeDh65CtcGreedy({ logits, phoneInventory, blankId } = {}) {
  assert(Array.isArray(logits) && logits.length > 0 && Array.isArray(phoneInventory) && phoneInventory.length > 0, "CTC_DECODE_INPUT_INVALID");
  const classes = phoneInventory.length + 1;
  assert(Number.isInteger(blankId) && blankId >= 0 && blankId < classes, "CTC_BLANK_ID_INVALID");
  assert(logits.every(row => Array.isArray(row) && row.length === classes && row.every(finite)), "CTC_LOGIT_ROW_INVALID");
  const path = [];
  for (const row of logits) { let best = 0; for (let i = 1; i < row.length; i++) if (row[i] > row[best]) best = i; path.push(best); }
  const tokenIds = []; let previous = null;
  for (const id of path) { if (id !== previous && id !== blankId) tokenIds.push(id); previous = id; }
  return Object.freeze({
    schemaVersion: "1.0.0", method: "DH65_CTC_GREEDY_COLLAPSE", path, tokenIds,
    phones: tokenIds.map(id => phoneInventory[id]), blankId, requiresHumanReview: true,
    limitations: ["Greedy decoding is a baseline; no language model, beam search, tone decoding, or time-boundary refinement is included."]
  });
}
