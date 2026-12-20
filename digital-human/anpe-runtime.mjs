/**
 * AIVAULT Native Phonetic Engine (ANPE) — v0.1
 * Original, CPU-only, corpus-trained character-context structured perceptron.
 * No pretrained weights, external inference runtime, or vendor phoneme model.
 */
export const ANPE_SCHEMA = "aivault.anpe.model.v1";
const HAN = /\p{Script=Han}/u;
const PUNCT = /^[，。！？、；：,.!?;:…—（）()「」『』《》〈〉【】\[\]{}"'“”‘’]$/u;
const PINYIN = /^[a-züv]+[1-5]$/i;

function graphemes(text) {
  return Array.from(text.normalize("NFC"));
}
function validatePronunciation(value, index) {
  if (value === "sil" || value === "sp") return;
  if (typeof value !== "string" || !PINYIN.test(value)) {
    throw new TypeError("pronunciations[" + index + "] must be tone-numbered pinyin (e.g. ni3) or sil/sp");
  }
}
function labelForNonHan(char) {
  if (/^\s$/u.test(char)) return "sp";
  if (PUNCT.test(char)) return "sil";
  return null;
}
function baseFeatures(chars, i) {
  const c = chars[i], l1 = chars[i - 1] ?? "<BOS>", r1 = chars[i + 1] ?? "<EOS>";
  const l2 = chars[i - 2] ?? "<BOS2>", r2 = chars[i + 2] ?? "<EOS2>";
  return [
    "bias",
    "c=" + c, "l1=" + l1, "r1=" + r1,
    "l2=" + l2, "r2=" + r2,
    "lc=" + l1 + c, "cr=" + c + r1,
    "lcr=" + l1 + c + r1,
  ];
}
function features(chars, i, previousLabel) {
  return [...baseFeatures(chars, i),
    "prev=" + (previousLabel ?? "<BOS>"),
    "prev+c=" + (previousLabel ?? "<BOS>") + "|" + chars[i],
  ];
}
function addWeight(weights, key, delta) {
  const next = (weights[key] ?? 0) + delta;
  if (Math.abs(next) < 1e-12) delete weights[key];
  else weights[key] = next;
}
function score(weights, feats, label) {
  let total = 0;
  for (const f of feats) total += weights[f + "\u0001" + label] ?? 0;
  return total;
}
function bestPath(chars, candidates, weights) {
  const dp = [];
  const back = [];
  for (let i = 0; i < chars.length; i++) {
    dp[i] = Object.create(null);
    back[i] = Object.create(null);
    const labels = [...candidates[i]].sort();
    for (const label of labels) {
      const emission = score(weights, baseFeatures(chars, i), label);
      if (i === 0) {
        dp[i][label] = emission + score(weights, ["prev=<BOS>", "prev+c=<BOS>|" + chars[i]], label);
        back[i][label] = null;
        continue;
      }
      let best = -Infinity, bestPrev = null;
      for (const prev of Object.keys(dp[i - 1]).sort()) {
        const transition = score(weights, ["prev=" + prev, "prev+c=" + prev + "|" + chars[i]], label);
        const value = dp[i - 1][prev] + emission + transition;
        if (value > best || (value === best && prev < (bestPrev ?? "\uffff"))) {
          best = value; bestPrev = prev;
        }
      }
      dp[i][label] = best;
      back[i][label] = bestPrev;
    }
  }
  const last = Object.keys(dp.at(-1)).sort();
  let label = last[0], best = -Infinity;
  for (const candidate of last) {
    if (dp.at(-1)[candidate] > best) {
      best = dp.at(-1)[candidate]; label = candidate;
    }
  }
  const path = new Array(chars.length);
  for (let i = chars.length - 1; i >= 0; i--) {
    path[i] = label;
    label = back[i][label];
  }
  return path;
}
function validateExample(example, index) {
  if (!example || typeof example.text !== "string" || !Array.isArray(example.pronunciations)) {
    throw new TypeError("corpus[" + index + "] requires text and pronunciations[]");
  }
  const chars = graphemes(example.text);
  if (chars.length !== example.pronunciations.length || chars.length === 0) {
    throw new RangeError("corpus[" + index + "] grapheme/pronunciation lengths must match and be non-empty");
  }
  example.pronunciations.forEach(validatePronunciation);
  for (let i = 0; i < chars.length; i++) {
    const forced = labelForNonHan(chars[i]);
    if (forced && forced !== example.pronunciations[i]) {
      throw new TypeError("corpus[" + index + "] punctuation/space labels must be " + forced);
    }
    if (!forced && !HAN.test(chars[i])) {
      throw new TypeError("corpus[" + index + "] contains unsupported non-Han character: " + chars[i]);
    }
  }
  return { chars, gold: example.pronunciations.slice() };
}

/** Train from user-owned, human-labelled sentence/pronunciation pairs. */
export function trainANPE(corpus, options = {}) {
  if (!Array.isArray(corpus) || corpus.length === 0) throw new TypeError("corpus must be a non-empty array");
  const epochs = options.epochs ?? 12;
  if (!Number.isInteger(epochs) || epochs < 1 || epochs > 1000) throw new RangeError("epochs must be 1..1000");
  const examples = corpus.map(validateExample);
  const charLabels = Object.create(null);
  const weights = Object.create(null);
  for (const { chars, gold } of examples) {
    chars.forEach((char, i) => {
      (charLabels[char] ??= new Set()).add(gold[i]);
    });
  }
  for (const char of Object.keys(charLabels)) charLabels[char] = [...charLabels[char]].sort();

  let updates = 0;
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (const { chars, gold } of examples) {
      const candidates = chars.map((char, i) => {
        const forced = labelForNonHan(char);
        return forced ? [forced] : charLabels[char];
      });
      const predicted = bestPath(chars, candidates, weights);
      if (predicted.every((label, i) => label === gold[i])) continue;
      updates++;
      for (let i = 0; i < chars.length; i++) {
        for (const f of features(chars, i, i ? gold[i - 1] : "<BOS>")) {
          addWeight(weights, f + "\u0001" + gold[i], 1);
        }
        for (const f of features(chars, i, i ? predicted[i - 1] : "<BOS>")) {
          addWeight(weights, f + "\u0001" + predicted[i], -1);
        }
      }
    }
  }
  return {
    schema: ANPE_SCHEMA,
    engine: "AIVAULT-Native-Phonetic-Engine",
    version: "0.1.0",
    architecture: "character-context-averaged-structured-perceptron",
    training: { examples: examples.length, epochs, updates, source: "caller-supplied-labelled-corpus" },
    charLabels,
    weights,
  };
}

/** Infer tone-numbered pinyin; unknown characters remain explicitly unresolved. */
export function inferANPE(model, text) {
  if (!model || model.schema !== ANPE_SCHEMA || !model.charLabels || !model.weights) {
    throw new TypeError("invalid ANPE model");
  }
  if (typeof text !== "string" || !text.length) throw new TypeError("text must be non-empty");
  const chars = graphemes(text);
  const output = new Array(chars.length);
  let cursor = 0;
  while (cursor < chars.length) {
    const char = chars[cursor];
    const forced = labelForNonHan(char);
    if (forced) {
      output[cursor] = { char, pronunciation: forced, status: "resolved", source: "format-rule" };
      cursor++;
      continue;
    }
    const labels = model.charLabels[char];
    if (!labels?.length) {
      output[cursor] = { char, pronunciation: null, status: "unresolved", source: "no-trained-example" };
      cursor++;
      continue;
    }
    let end = cursor;
    while (end < chars.length && !labelForNonHan(chars[end]) && model.charLabels[chars[end]]?.length) end++;
    const segment = chars.slice(cursor, end);
    const candidates = segment.map(c => model.charLabels[c]);
    const path = bestPath(segment, candidates, model.weights);
    path.forEach((pronunciation, offset) => {
      output[cursor + offset] = { char: segment[offset], pronunciation, status: "resolved", source: "anpe-model" };
    });
    cursor = end;
  }
  return {
    engine: "AIVAULT-Native-Phonetic-Engine",
    modelVersion: model.version,
    text,
    tokens: output,
    complete: output.every(x => x.status === "resolved"),
  };
}
