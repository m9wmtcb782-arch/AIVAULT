import test from "node:test";
import assert from "node:assert/strict";
import { createPronunciationLexicon, validateLexiconDocument } from "./dh38-pronunciation-lexicon.mjs";

const source = {
  kind: "original_annotation",
  reference: "TEST_FIXTURE_ONLY",
  rightsNote: "Synthetic test fixture; not production lexicon data.",
  verifiedBy: "automated-test-fixture",
  verifiedAt: "2026-12-20"
};

const entry = {
  id: "fixture-polyphone-1",
  hanzi: "行",
  readings: [
    { pinyin: "xing2", contexts: ["verb_walk"], source },
    { pinyin: "hang2", contexts: ["noun_profession"], source }
  ]
};

test("accepts an empty owned lexicon without inventing vocabulary", () => {
  const result = validateLexiconDocument({ schemaVersion: "1.0.0", entries: [] });
  assert.equal(result.ok, true);
  assert.equal(result.entryCount, 0);
});

test("rejects entries without provenance", () => {
  const result = validateLexiconDocument({
    schemaVersion: "1.0.0",
    entries: [{ id: "bad", hanzi: "中", readings: [{ pinyin: "zhong1", contexts: [] }] }]
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(item => item.code === "SOURCE_REQUIRED"));
});

test("resolves polyphones only when context matches", () => {
  const lexicon = createPronunciationLexicon({ schemaVersion: "1.0.0", entries: [entry] });
  assert.equal(lexicon.resolve("行", ["verb_walk"]).pinyin, "xing2");
  assert.equal(lexicon.resolve("行", ["noun_profession"]).pinyin, "hang2");
});

test("does not guess when context is missing or ambiguous", () => {
  const lexicon = createPronunciationLexicon({ schemaVersion: "1.0.0", entries: [entry] });
  assert.equal(lexicon.resolve("行").status, "context_required");
  const ambiguous = createPronunciationLexicon({
    schemaVersion: "1.0.0",
    entries: [{ ...entry, readings: [
      { pinyin: "xing2", contexts: [], source },
      { pinyin: "hang2", contexts: [], source }
    ] }]
  });
  assert.equal(ambiguous.resolve("行").status, "ambiguous");
});

test("rejects duplicate IDs and invalid Pinyin", () => {
  const result = validateLexiconDocument({
    schemaVersion: "1.0.0",
    entries: [
      { id: "same", hanzi: "甲", readings: [{ pinyin: "not-pinyin", contexts: [], source }] },
      { id: "same", hanzi: "乙", readings: [{ pinyin: "yi3", contexts: [], source }] }
    ]
  });
  assert.ok(result.errors.some(item => item.code === "DUPLICATE_ENTRY_ID"));
  assert.ok(result.errors.some(item => item.code === "INVALID_PINYIN"));
});
