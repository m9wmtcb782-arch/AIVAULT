import test from "node:test";
import assert from "node:assert/strict";
import { trainANPE, inferANPE, ANPE_SCHEMA } from "../../digital-human/anpe-runtime.mjs";

const corpus = [
  { text: "你好", pronunciations: ["ni3", "hao3"] },
  { text: "妳好", pronunciations: ["ni3", "hao3"] },
  { text: "我是", pronunciations: ["wo3", "shi4"] },
  { text: "我們", pronunciations: ["wo3", "men5"] },
  { text: "中國", pronunciations: ["zhong1", "guo2"] },
  { text: "音樂", pronunciations: ["yin1", "yue4"] },
  { text: "音樂很好聽", pronunciations: ["yin1", "yue4", "hen3", "hao3", "ting1"] },
  { text: "快樂", pronunciations: ["kuai4", "le4"] },
  { text: "快樂的音樂", pronunciations: ["kuai4", "le4", "de5", "yin1", "yue4"] },
];

test("trains a model solely from supplied labelled examples", () => {
  const model = trainANPE(corpus, { epochs: 24 });
  assert.equal(model.schema, ANPE_SCHEMA);
  assert.equal(model.training.examples, corpus.length);
  assert.equal(model.training.source, "caller-supplied-labelled-corpus");
  assert.ok(Object.keys(model.weights).length > 0);
});
test("learns context-sensitive polyphonic character readings", () => {
  const model = trainANPE(corpus, { epochs: 24 });
  const music = inferANPE(model, "音樂");
  const happy = inferANPE(model, "快樂");
  assert.deepEqual(music.tokens.map(x => x.pronunciation), ["yin1", "yue4"]);
  assert.deepEqual(happy.tokens.map(x => x.pronunciation), ["kuai4", "le4"]);
});
test("does not invent pronunciations for unseen characters", () => {
  const model = trainANPE(corpus);
  const result = inferANPE(model, "你好世界");
  assert.equal(result.tokens[2].status, "unresolved");
  assert.equal(result.tokens[2].pronunciation, null);
  assert.equal(result.complete, false);
});
test("validates one labelled tone-numbered syllable per grapheme", () => {
  assert.throws(() => trainANPE([{ text: "你好", pronunciations: ["ni3"] }]), /lengths must match/);
  assert.throws(() => trainANPE([{ text: "你", pronunciations: ["ni"] }]), /tone-numbered pinyin/);
});
test("supports punctuation as explicit silence markers", () => {
  const model = trainANPE(corpus);
  const result = inferANPE(model, "你好。");
  assert.equal(result.tokens[2].pronunciation, "sil");
});
