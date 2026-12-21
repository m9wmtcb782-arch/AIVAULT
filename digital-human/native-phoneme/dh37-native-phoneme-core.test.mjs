import test from "node:test";
import assert from "node:assert/strict";
import { createNativePhonemeCore, parsePinyinSyllable } from "./dh37-native-phoneme-core.mjs";

test("parses initials, finals and numbered tones", () => {
  assert.deepEqual(parsePinyinSyllable("zhong1").phonemes, ["zh", "ong"]);
  assert.equal(parsePinyinSyllable("ma3").tone, 3);
  assert.equal(parsePinyinSyllable("lü4").final, "v");
});

test("normalizes zero-onset y/w spellings and ü after j/q/x", () => {
  assert.equal(parsePinyinSyllable("yu2").final, "v");
  assert.equal(parsePinyinSyllable("yue4").final, "ve");
  assert.equal(parsePinyinSyllable("jue2").final, "ve");
  assert.equal(parsePinyinSyllable("wu3").final, "u");
  assert.equal(parsePinyinSyllable("you3").final, "iou");
  assert.equal(parsePinyinSyllable("wei4").final, "uei");
});

test("parses tone-marked pinyin", () => {
  const parsed = parsePinyinSyllable("nǐ");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.tone, 3);
  assert.equal(parsed.normalized, "ni");
});

test("uses only supplied Hanzi lexicon and flags unknown characters", () => {
  const core = createNativePhonemeCore({ lexicon: { 你: "ni3", 好: "hao3" } });
  const result = core.analyzeText("你好，世");
  assert.equal(result.items[0].tone, 3);
  assert.equal(result.items[2].kind, "pause");
  assert.equal(result.items[3].reviewRequired, true);
  assert.equal(result.modelInference, false);
});

test("does not invent pronunciation for unlisted Hanzi", () => {
  const result = createNativePhonemeCore().analyzeText("中");
  assert.equal(result.items[0].reason, "LEXICON_ENTRY_REQUIRED");
});
