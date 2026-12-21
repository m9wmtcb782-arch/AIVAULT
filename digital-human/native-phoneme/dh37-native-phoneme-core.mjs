/**
 * AIVAULT DH-37 Native Mandarin Phoneme Core
 * Dependency-free deterministic frontend. This is NOT a trained acoustic model.
 * Hanzi pronunciation is resolved only from caller-supplied lexicon entries.
 */
export const DH37_VERSION = "0.1.0";

export const INITIALS = Object.freeze([
  "zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l",
  "g", "k", "h", "j", "q", "x", "z", "c", "s", "r"
]);

export const FINALS = Object.freeze([
  "a", "o", "e", "ê", "ai", "ei", "ao", "ou", "an", "en", "ang", "eng",
  "er", "i", "ia", "ie", "iao", "iu", "ian", "in", "iang", "ing", "iong",
  "u", "ua", "uo", "uai", "ui", "uei", "iou", "uan", "un", "uen", "uang", "ong", "ueng",
  "v", "ve", "van", "vn", "ɻ̩", "ɿ"
]);
const VALID_FINALS = new Set(FINALS);

const TONE_MARKS = Object.freeze({
  "ā":"a1","á":"a2","ǎ":"a3","à":"a4",
  "ē":"e1","é":"e2","ě":"e3","è":"e4",
  "ī":"i1","í":"i2","ǐ":"i3","ì":"i4",
  "ō":"o1","ó":"o2","ǒ":"o3","ò":"o4",
  "ū":"u1","ú":"u2","ǔ":"u3","ù":"u4",
  "ǖ":"v1","ǘ":"v2","ǚ":"v3","ǜ":"v4",
  "ń":"n2","ň":"n3","ǹ":"n4"
});

function normalizePinyin(input) {
  let value = String(input ?? "").trim().toLowerCase().replace(/u:/g, "v").replace(/ü/g, "v");
  let tone = 5;
  let output = "";
  for (const char of value) {
    const marked = TONE_MARKS[char];
    if (marked) {
      output += marked[0] === "v" ? "v" : marked[0];
      tone = Number(marked[1]);
    } else {
      output += char;
    }
  }
  const digit = output.match(/([1-5])$/);
  if (digit) {
    tone = Number(digit[1]);
    output = output.slice(0, -1);
  }
  if (!/^[a-zvê]+$/.test(output)) {
    return { ok: false, reason: "INVALID_PINYIN_SYMBOL", input };
  }
  return { ok: true, base: output, tone };
}

function splitSyllable(base) {
  const onset = INITIALS.find(item => base.startsWith(item)) ?? "";
  let final = onset ? base.slice(onset.length) : base;
  if (!final) return null;

  // Mandarin orthographic conventions: y/w are zero-onset spellings.
  if (!onset && base.startsWith("y")) {
    final = ({ yi:"i", ya:"ia", ye:"ie", yao:"iao", you:"iou", yan:"ian",
      yin:"in", yang:"iang", ying:"ing", yong:"iong", yu:"v", yue:"ve",
      yuan:"van", yun:"vn" })[base] ?? "";
  } else if (!onset && base.startsWith("w")) {
    final = ({ wu:"u", wa:"ua", wo:"uo", wai:"uai", wei:"uei",
      wan:"uan", wen:"uen", wang:"uang", weng:"ueng" })[base] ?? "";
  }
  if (!final) return null;

  // The written i after retroflexes and sibilants is an apical vowel.
  if (["zh", "ch", "sh", "r"].includes(onset) && final === "i") final = "ɻ̩";
  if (["z", "c", "s"].includes(onset) && final === "i") final = "ɿ";
  if (["j", "q", "x"].includes(onset)) {
    final = ({ u: "v", ue: "ve", uan: "van", un: "vn" })[final] ?? final;
  }
  if (!VALID_FINALS.has(final)) return null;
  return { onset: onset || null, final };
}

export function parsePinyinSyllable(input) {
  const normalized = normalizePinyin(input);
  if (!normalized.ok) return normalized;
  const parts = splitSyllable(normalized.base);
  if (!parts) return { ok: false, reason: "UNSUPPORTED_OR_INVALID_SYLLABLE", input };
  return {
    ok: true,
    source: input,
    normalized: normalized.base,
    initial: parts.onset,
    final: parts.final,
    tone: normalized.tone,
    phonemes: [...(parts.onset ? [parts.onset] : []), parts.final],
    toneToken: `T${normalized.tone}`
  };
}

const HAN = /\p{Script=Han}/u;
const PUNCTUATION = /[，。！？；：、,.!?;:]/u;

export function createNativePhonemeCore({ lexicon = {} } = {}) {
  const entries = new Map(Object.entries(lexicon));
  return Object.freeze({
    version: DH37_VERSION,
    parseSyllable: parsePinyinSyllable,
    analyzeText(text) {
      const results = [];
      for (const char of Array.from(String(text ?? ""))) {
        if (/\s/u.test(char)) continue;
        if (PUNCTUATION.test(char)) {
          results.push({ source: char, kind: "pause", pause: "short" });
          continue;
        }
        if (HAN.test(char)) {
          const pronunciation = entries.get(char);
          if (!pronunciation) {
            results.push({ source: char, kind: "unknown", reviewRequired: true,
              reason: "LEXICON_ENTRY_REQUIRED" });
            continue;
          }
          const parsed = parsePinyinSyllable(pronunciation);
          results.push(parsed.ok
            ? { ...parsed, source: char, pronunciation, kind: "phoneme" }
            : { source: char, kind: "unknown", reviewRequired: true,
                reason: "INVALID_LEXICON_PRONUNCIATION" });
          continue;
        }
        const parsed = parsePinyinSyllable(char);
        results.push(parsed.ok
          ? { ...parsed, kind: "phoneme" }
          : { source: char, kind: "unknown", reviewRequired: true,
              reason: "UNSUPPORTED_INPUT" });
      }
      return {
        engine: "AIVAULT_NATIVE_DH37",
        version: DH37_VERSION,
        sourceText: String(text ?? ""),
        items: results,
        reviewRequired: results.some(item => item.reviewRequired === true),
        modelInference: false
      };
    }
  });
}
