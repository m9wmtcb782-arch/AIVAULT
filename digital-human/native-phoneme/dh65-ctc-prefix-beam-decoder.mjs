/**
 * DH-65 CPU CTC prefix beam decoder.
 *
 * Decodes frame-wise CTC posteriors into a phone sequence. This is a decoder,
 * not a trained acoustic model. Input probabilities must include a trained
 * CTC blank class and come from a separately validated model.
 */
const finite = Number.isFinite;
const NEG = -Infinity;

function assert(ok, code) {
  if (!ok) throw new TypeError(code);
}
function logAdd(a, b) {
  if (a === NEG) return b;
  if (b === NEG) return a;
  const hi = Math.max(a, b);
  return hi + Math.log(Math.exp(a - hi) + Math.exp(b - hi));
}
function logSum(values) {
  return values.reduce(logAdd, NEG);
}
function validate(input) {
  const { frameProbabilities, labels, blankIndex } = input || {};
  assert(Array.isArray(labels) && labels.length >= 1 &&
    labels.every(x => typeof x === "string" && x.trim()) &&
    new Set(labels).size === labels.length, "CTC_LABELS_INVALID");
  assert(Number.isInteger(blankIndex) && blankIndex >= 0 &&
    blankIndex <= labels.length, "CTC_BLANK_INDEX_INVALID");
  assert(Array.isArray(frameProbabilities) && frameProbabilities.length > 0 &&
    frameProbabilities.length <= 12000, "CTC_FRAMES_INVALID");
  for (let t = 0; t < frameProbabilities.length; t++) {
    const row = frameProbabilities[t];
    assert(Array.isArray(row) && row.length === labels.length + 1 &&
      row.every(x => finite(x) && x >= 0 && x <= 1), "CTC_ROW_INVALID:" + t);
    const sum = row.reduce((a, b) => a + b, 0);
    assert(Math.abs(sum - 1) <= 0.02, "CTC_ROW_NOT_NORMALIZED:" + t);
  }
}
function key(prefix) { return prefix.join("\u0001"); }
function appendSpan(spans, token, frame) {
  const last = spans[spans.length - 1];
  if (last && last.token === token) last.endFrame = frame + 1;
  else spans.push({ token, startFrame: frame, endFrame: frame + 1 });
}
function decodeGreedy(rows, labels, blankIndex) {
  const tokens = [], spans = [];
  let previous = -1;
  for (let t = 0; t < rows.length; t++) {
    let best = 0;
    for (let i = 1; i < rows[t].length; i++) if (rows[t][i] > rows[t][best]) best = i;
    if (best !== blankIndex && best !== previous) {
      const token = labels[best > blankIndex ? best - 1 : best];
      tokens.push(token);
      spans.push({ token, startFrame: t, endFrame: t + 1 });
    } else if (best !== blankIndex && best === previous) {
      const token = labels[best > blankIndex ? best - 1 : best];
      const last = spans[spans.length - 1];
      if (last?.token === token) last.endFrame = t + 1;
    }
    previous = best;
  }
  return { tokens, spans };
}

/**
 * @param {object} input
 * @param {number[][]} input.frameProbabilities rows in labels + blank order
 * @param {string[]} input.labels phone labels, excluding blank
 * @param {number} input.blankIndex blank class index in each row
 * @param {number} input.beamWidth maximum active prefixes
 * @param {number} input.hopMs feature frame hop
 * @param {string} input.sourceAudioSha256 original audio digest
 * @param {string} input.modelSha256 digest of the CTC acoustic model
 */
export function decodeCtcPhones({
  frameProbabilities, labels, blankIndex, beamWidth = 8,
  hopMs = 10, sourceAudioSha256, modelSha256
} = {}) {
  validate({ frameProbabilities, labels, blankIndex });
  const SHA = /^[a-f0-9]{64}$/i;
  assert(Number.isInteger(beamWidth) && beamWidth >= 1 && beamWidth <= 64,
    "CTC_BEAM_WIDTH_INVALID");
  assert(finite(hopMs) && hopMs > 0 && hopMs <= 100, "CTC_HOP_INVALID");
  assert(SHA.test(sourceAudioSha256 || ""), "CTC_AUDIO_HASH_REQUIRED");
  assert(SHA.test(modelSha256 || ""), "CTC_MODEL_HASH_REQUIRED");

  const logRows = frameProbabilities.map(row => row.map(x => Math.log(Math.max(x, 1e-12))));
  const greedy = decodeGreedy(frameProbabilities, labels, blankIndex);
  let beams = new Map([[key([]), { prefix: [], pb: 0, pnb: NEG }]]);

  for (let t = 0; t < logRows.length; t++) {
    const next = new Map();
    const get = prefix => {
      const k = key(prefix);
      if (!next.has(k)) next.set(k, { prefix, pb: NEG, pnb: NEG });
      return next.get(k);
    };
    for (const beam of beams.values()) {
      const total = logAdd(beam.pb, beam.pnb);
      const same = beam.prefix[beam.prefix.length - 1];
      const blank = get(beam.prefix);
      blank.pb = logAdd(blank.pb, total + logRows[t][blankIndex]);

      for (let c = 0; c < labels.length + 1; c++) {
        if (c === blankIndex) continue;
        const labelId = c > blankIndex ? c - 1 : c;
        const token = labels[labelId];
        if (token === same) {
          const repeated = get(beam.prefix);
          repeated.pnb = logAdd(repeated.pnb, beam.pnb + logRows[t][c]);
          const extended = get([...beam.prefix, token]);
          extended.pnb = logAdd(extended.pnb, beam.pb + logRows[t][c]);
        } else {
          const extended = get([...beam.prefix, token]);
          extended.pnb = logAdd(extended.pnb, total + logRows[t][c]);
        }
      }
    }
    beams = new Map([...next.entries()]
      .sort((a, b) => logAdd(b[1].pb, b[1].pnb) - logAdd(a[1].pb, a[1].pnb))
      .slice(0, beamWidth));
  }

  const ranked = [...beams.values()].sort((a, b) =>
    logAdd(b.pb, b.pnb) - logAdd(a.pb, a.pnb));
  const best = ranked[0];
  const spans = [];
  // Greedy spans are deliberately exposed separately: beam search returns a
  // sequence, but exact token timestamps require forced alignment/posterior review.
  for (const span of greedy.spans) spans.push({
    ...span, startMs: span.startFrame * hopMs, endMs: span.endFrame * hopMs,
    timestampSource: "GREEDY_PATH_APPROXIMATION", requiresHumanReview: true
  });
  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH65_CTC_PREFIX_BEAM_SEARCH",
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    modelSha256: modelSha256.toLowerCase(),
    tokens: best.prefix.slice(),
    greedyTokens: greedy.tokens,
    approximateGreedySpans: spans,
    scoreLogProbability: logAdd(best.pb, best.pnb),
    beamWidth,
    frameCount: frameProbabilities.length,
    hopMs,
    status: "candidate_requires_human_review",
    timestampsAreForcedAlignment: false,
    acousticModelVerified: false,
    warnings: ["CTC_MODEL_MUST_BE_TRAINED_WITH_THE_SAME_LABEL_INVENTORY_AND_BLANK_INDEX",
      "GREEDY_SPANS_ARE_APPROXIMATE_AND_MUST_NOT_REPLACE_DH63_FORCED_ALIGNMENT"]
  });
}
