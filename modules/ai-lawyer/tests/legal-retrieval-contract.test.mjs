import test from "node:test";
import assert from "node:assert/strict";
import { validateLegalRetrievalRequest } from "../backend/legal-retrieval-contract.mjs";

test("accepts a structured Taiwan statute request", () => {
  const result = validateLegalRetrievalRequest({
    jurisdiction: "TW",
    domain: "civil",
    source_kind: "statute",
    law_name: "民法",
    article_number: 184,
  });
  assert.equal(result.valid, true);
  assert.equal(result.value.article_number, 184);
});

test("accepts multiple approved legal terms", () => {
  const result = validateLegalRetrievalRequest({
    jurisdiction: "TW",
    domain: "tax",
    source_kind: "statute",
    search_terms: ["所得稅", "核課期間"],
  });
  assert.equal(result.valid, true);
  assert.equal(result.value.search_terms.length, 2);
});

test("rejects unknown fields that could carry case facts", () => {
  const result = validateLegalRetrievalRequest({
    jurisdiction: "TW",
    domain: "civil",
    source_kind: "statute",
    law_name: "民法",
    case_facts: "這是當事人的未公開案情",
  });
  assert.equal(result.valid, false);
  assert.equal(result.error.code, "UNEXPECTED_FIELDS");
});

test("rejects personal identifiers", () => {
  const result = validateLegalRetrievalRequest({
    jurisdiction: "TW",
    domain: "civil",
    source_kind: "statute",
    law_name: "A123456789",
  });
  assert.equal(result.valid, false);
  assert.equal(result.error.code, "PERSONAL_DATA_BLOCKED");
});

test("rejects arbitrary free text and party names", () => {
  const result = validateLegalRetrievalRequest({
    jurisdiction: "TW",
    domain: "civil",
    source_kind: "judgment",
    search_terms: ["王小明"],
  });
  assert.equal(result.valid, false);
  assert.equal(result.error.code, "SEARCH_TERM_NOT_ALLOWLISTED");
});

test("rejects unsupported jurisdictions and malformed docket numbers", () => {
  const jurisdiction = validateLegalRetrievalRequest({
    jurisdiction: "US", domain: "civil", source_kind: "statute", law_name: "民法",
  });
  const docket = validateLegalRetrievalRequest({
    jurisdiction: "TW", domain: "judgment_research", source_kind: "judgment",
    case_number: "王小明的案件",
  });
  assert.equal(jurisdiction.error.code, "UNSUPPORTED_JURISDICTION");
  assert.equal(docket.error.code, "INVALID_CASE_NUMBER");
});

test("rejects oversized term lists and invalid article numbers", () => {
  const terms = validateLegalRetrievalRequest({
    jurisdiction: "TW", domain: "civil", source_kind: "statute",
    search_terms: ["民法", "契約", "債務不履行", "侵權行為", "損害賠償", "不當得利"],
  });
  const article = validateLegalRetrievalRequest({
    jurisdiction: "TW", domain: "civil", source_kind: "statute",
    law_name: "民法", article_number: 0,
  });
  assert.equal(terms.error.code, "INVALID_SEARCH_TERMS");
  assert.equal(article.error.code, "INVALID_ARTICLE_NUMBER");
});

test("does not accept an empty search", () => {
  const result = validateLegalRetrievalRequest({
    jurisdiction: "TW", domain: "civil", source_kind: "statute",
  });
  assert.equal(result.error.code, "SEARCH_CRITERION_REQUIRED");
});
