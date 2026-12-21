/**
 * DH-48A — AIVAULT-native CTC objective primitives.
 * CPU-only reference implementation; logits are frame x class, blank is explicit.
 * No pretrained weights, external runtime, or paid service.
 */
export const DH48_CTC_SCHEMA = "aivault.dh48.ctc-core.v1";

const finite = Number.isFinite;
const NEG_INF = Number.NEGATIVE_INFINITY;

function logAdd(a, b) {
  if (a === NEG_INF) return b;
  if (b === NEG_INF) return a;
  const m = Math.max(a, b);
  return m + Math.log(Math.exp(a - m) + Math.exp(b - m));
}

function logSum(values) {
  return values.reduce(logAdd, NEG_INF);
}

function validate(logits, target, blankIndex) {
  if (!Array.isArray(logits) || logits.length === 0) throw new TypeError("NON_EMPTY_LOGIT_FRAMES_REQUIRED");
  if (!Array.isArray(target)) throw new TypeError("TARGET_LABEL_ARRAY_REQUIRED");
  const classes = logits[0]?.length;
  if (!Number.isInteger(classes) || classes < 2) throw new TypeError("AT_LEAST_TWO_CLASSES_REQUIRED");
  if (!Number.isInteger(blankIndex) || blankIndex < 0 || blankIndex >= classes) throw new RangeError("INVALID_BLANK_INDEX");
  for (const frame of logits) {
    if (!Array.isArray(frame) || frame.length !== classes || frame.some(x => !finite(x)))
      throw new TypeError("LOGITS_MUST_BE_FINITE_RECTANGULAR_MATRIX");
  }
  for (const label of target) {
    if (!Number.isInteger(label) || label < 0 || label >= classes || label === blankIndex)
      throw new RangeError("TARGET_LABEL_OUT_OF_RANGE_OR_BLANK");
  }
  const minimumFrames = target.length + target.slice(1).filter((x, i) => x === target[i]).length;
  if (logits.length < minimumFrames) throw new RangeError("INSUFFICIENT_FRAMES_FOR_CTC_TARGET");
  return classes;
}

function toLogProbabilities(logits) {
  return logits.map(frame => {
    const max = Math.max(...frame);
    const normalizer = max + Math.log(frame.reduce((sum, value) => sum + Math.exp(value - max), 0));
    return frame.map(value => value - normalizer);
  });
}

function expandTarget(target, blankIndex) {
  const expanded = Array(target.length * 2 + 1).fill(blankIndex);
  for (let i = 0; i < target.length; i++) expanded[i * 2 + 1] = target[i];
  return expanded;
}

/** Greedy CTC collapse: merge consecutive repeats, then remove blanks. */
export function collapseDH48CTCGreedy(frameLogits, blankIndex = 0) {
  if (!Array.isArray(frameLogits) || frameLogits.length === 0) throw new TypeError("NON_EMPTY_LOGIT_FRAMES_REQUIRED");
  const classes = frameLogits[0]?.length;
  if (!Number.isInteger(classes) || classes < 2 || !Number.isInteger(blankIndex) || blankIndex < 0 || blankIndex >= classes)
    throw new RangeError("INVALID_CLASS_OR_BLANK_CONFIGURATION");
  let previous = null;
  const output = [];
  for (const frame of frameLogits) {
    if (!Array.isArray(frame) || frame.length !== classes || frame.some(x => !finite(x)))
      throw new TypeError("LOGITS_MUST_BE_FINITE_RECTANGULAR_MATRIX");
    let best = 0;
    for (let i = 1; i < classes; i++) if (frame[i] > frame[best]) best = i;
    if (best !== blankIndex && best !== previous) output.push(best);
    previous = best;
  }
  return output;
}

/**
 * CTC negative log-likelihood and derivative with respect to input logits.
 * Returns state posterior, dLoss/dLogit, and log probability in stable log-space.
 * This is an objective primitive, not yet an optimizer or trained acoustic model.
 */
export function computeDH48CTCLoss(frameLogits, target, { blankIndex = 0 } = {}) {
  const classes = validate(frameLogits, target, blankIndex);
  const logp = toLogProbabilities(frameLogits);
  const time = logp.length;
  const expanded = expandTarget(target, blankIndex);
  const states = expanded.length;

  const alpha = Array.from({ length: time }, () => Array(states).fill(NEG_INF));
  alpha[0][0] = logp[0][blankIndex];
  if (states > 1) alpha[0][1] = logp[0][expanded[1]];

  for (let t = 1; t < time; t++) {
    for (let s = 0; s < states; s++) {
      const incoming = [alpha[t - 1][s]];
      if (s > 0) incoming.push(alpha[t - 1][s - 1]);
      if (s > 1 && expanded[s] !== blankIndex && expanded[s] !== expanded[s - 2])
        incoming.push(alpha[t - 1][s - 2]);
      alpha[t][s] = logSum(incoming) + logp[t][expanded[s]];
    }
  }

  const terminal = states === 1 ? [alpha[time - 1][0]] : [alpha[time - 1][states - 1], alpha[time - 1][states - 2]];
  const logProbability = logSum(terminal);
  if (!finite(logProbability)) throw new Error("CTC_TARGET_HAS_ZERO_ALIGNMENT_PROBABILITY");

  const beta = Array.from({ length: time }, () => Array(states).fill(NEG_INF));
  beta[time - 1][states - 1] = 0;
  if (states > 1) beta[time - 1][states - 2] = 0;
  for (let t = time - 2; t >= 0; t--) {
    for (let s = 0; s < states; s++) {
      const outgoing = [logp[t + 1][expanded[s]] + beta[t + 1][s]];
      if (s + 1 < states) outgoing.push(logp[t + 1][expanded[s + 1]] + beta[t + 1][s + 1]);
      if (s + 2 < states && expanded[s + 2] !== blankIndex && expanded[s + 2] !== expanded[s])
        outgoing.push(logp[t + 1][expanded[s + 2]] + beta[t + 1][s + 2]);
      beta[t][s] = logSum(outgoing);
    }
  }

  const posterior = Array.from({ length: time }, () => Array(classes).fill(0));
  for (let t = 0; t < time; t++) {
    for (let s = 0; s < states; s++) {
      const mass = Math.exp(alpha[t][s] + beta[t][s] - logProbability);
      posterior[t][expanded[s]] += mass;
    }
  }
  const gradients = logp.map((row, t) => {
    const probabilities = row.map(Math.exp);
    return probabilities.map((probability, c) => probability - posterior[t][c]);
  });

  return {
    schema: DH48_CTC_SCHEMA,
    loss: -logProbability,
    logProbability,
    frameCount: time,
    targetLength: target.length,
    blankIndex,
    expandedTarget: expanded,
    posterior,
    gradients,
    algorithm: "log-space-forward-backward",
    limitations: [
      "Reference CPU implementation; performance is not optimized.",
      "No parameter optimizer, acoustic encoder training loop, corpus pipeline, or trained weights are included.",
      "Real speech and singing recognition quality is NOT VERIFIED."
    ]
  };
}
