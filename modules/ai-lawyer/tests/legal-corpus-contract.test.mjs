import test from "node:test";
import assert from "node:assert/strict";
import {
  LEGAL_CORPUS_CONTRACT_VERSION,
  validateLegalInstrumentRecord,
  validateLegalArticleRecord,
  validateLegalImportRun,
} from "../backend/legal-corpus-contract.mjs";

const hash = "a".repeat(64);

test("declares a versioned canonical legal corpus contract", () => {
  assert.equal(LEGAL_CORPUS_CONTRACT_VERSION, "tw-legal-corpus.v1");
});

test("accepts a normalized Taiwan statute record", () => {
  const result = validateLegalInstrumentRecord({
    source_id: "taiwan_law_xml", jurisdiction: "TW", instrument_level: "law",
    law_name: "民法", pcode: "B0000001", official_url: "https://law.moj.gov.tw/",
    latest_amendment_date: "2024-01-01", effective_date: "2024-01-01",
    effective_content: null, repealed: false, content_hash: hash,
    attribution: "全國法規資料庫，法務部",
  });
  assert.equal(result.valid, true);
});

test("rejects source and instrument-level mismatch", () => {
  const result = validateLegalInstrumentRecord({
    source_id: "taiwan_law_xml", jurisdiction: "TW", instrument_level: "order",
    law_name: "某施行細則", pcode: "N0000001", official_url: "https://law.moj.gov.tw/",
    latest_amendment_date: null, effective_date: null, effective_content: null,
    repealed: false, content_hash: hash, attribution: "全國法規資料庫，法務部",
  });
  assert.equal(result.error.code, "SOURCE_LEVEL_MISMATCH");
});

test("rejects unexpected fields that might smuggle case data", () => {
  const result = validateLegalInstrumentRecord({
    source_id: "taiwan_law_xml", jurisdiction: "TW", instrument_level: "law",
    law_name: "民法", pcode: "B0000001", official_url: "https://law.moj.gov.tw/",
    latest_amendment_date: null, effective_date: null, effective_content: null,
    repealed: false, content_hash: hash, attribution: "全國法規資料庫，法務部",
    user_case_facts: "private facts",
  });
  assert.equal(result.error.code, "UNEXPECTED_FIELDS");
});

test("accepts an article with provenance hash and chapter path", () => {
  const result = validateLegalArticleRecord({
    instrument_key: "TW:law:B0000001", article_number: "第184條",
    article_text: "條文內容", chapter_path: ["第二章", "第一節"],
    article_order: 184, content_hash: hash,
  });
  assert.equal(result.valid, true);
});

test("rejects malformed article identifiers and hashes", () => {
  const article = validateLegalArticleRecord({
    instrument_key: "TW:law:B0000001", article_number: "184",
    article_text: "條文內容", content_hash: "bad",
  });
  assert.equal(article.valid, false);
});

test("accepts a staged import run and rejects invalid status", () => {
  const base = {
    source_id: "taiwan_order_xml", retrieved_at: "2026-12-31T00:00:00Z",
    source_content_hash: hash, parser_version: "not-implemented",
    status: "staged", instrument_count: 0, article_count: 0,
  };
  assert.equal(validateLegalImportRun(base).valid, true);
  assert.equal(validateLegalImportRun({ ...base, status: "published" }).error.code, "INVALID_IMPORT_STATUS");
});
