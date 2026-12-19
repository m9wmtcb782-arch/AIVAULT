import test from "node:test";
import assert from "node:assert/strict";
import {
  appendLegalVersion,
  assertCaseMemoryScope,
  DATA_LAYERS,
  LegalDataContractError,
  selectApplicableLegalVersion,
  toEngineCitation,
  validateLegalRecord,
} from "../core/legal-data-contract.mjs";

const base = {
  record_id: "tw-law-0001-v1",
  source_id: "MOJ-LAW-EXAMPLE",
  layer: DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE,
  jurisdiction: "TW",
  document_type: "statute",
  title: "測試法規（合成資料）",
  source_url: "https://example.invalid/law",
  retrieved_at: "2026-12-19T10:00:00+08:00",
  published_at: "2020-01-01",
  version_label: "2020-01-01",
  effective_from: "2020-01-01",
  effective_to: "2022-01-01",
  license_status: "UNKNOWN",
  verification_status: "NOT_VERIFIED",
  content_sha256: "a".repeat(64),
  ingestion_allowed: false,
};

test("accepts complete metadata and rejects missing provenance", () => {
  assert.equal(validateLegalRecord(base).record_id, base.record_id);
  assert.throws(() => validateLegalRecord({ ...base, source_url: "" }), (e) => e.code === "MISSING_METADATA");
});

test("append-only rule preserves old version and adds new version", () => {
  const newer = { ...base, record_id: "tw-law-0001-v2", version_label: "2022-01-01", effective_from: "2022-01-01", effective_to: null, content_sha256: "b".repeat(64) };
  const first = appendLegalVersion([], base);
  const second = appendLegalVersion(first.records, newer);
  assert.equal(second.action, "APPENDED_NEW_VERSION");
  assert.equal(second.records.length, 2);
  assert.equal(second.records[0].content_sha256, "a".repeat(64));
});

test("same record id cannot overwrite changed content", () => {
  assert.throws(() => appendLegalVersion([base], { ...base, content_sha256: "c".repeat(64) }), (e) => e.code === "IMMUTABLE_VERSION_CONFLICT");
});

test("selects the version effective on the historical case date", () => {
  const newer = { ...base, record_id: "tw-law-0001-v2", version_label: "2022-01-01", effective_from: "2022-01-01", effective_to: null, content_sha256: "b".repeat(64), verification_status: "VERIFIED" };
  assert.equal(selectApplicableLegalVersion([base, newer], "2021-06-01").record.record_id, base.record_id);
  assert.equal(selectApplicableLegalVersion([base, newer], "2023-06-01").record.record_id, newer.record_id);
});

test("rejects cross-case memory contamination", () => {
  const rows = [
    { layer: DATA_LAYERS.CASE_MEMORY, case_id: "case-A", item: "A" },
    { layer: DATA_LAYERS.CASE_MEMORY, case_id: "case-B", item: "B" },
  ];
  assert.throws(() => assertCaseMemoryScope(rows, "case-A"), (e) => e.code === "CROSS_CASE_DATA_LEAK");
  assert.equal(assertCaseMemoryScope([rows[0]], "case-A").length, 1);
});

test("restricted sources cannot be marked ingestion-allowed", () => {
  assert.throws(() => validateLegalRecord({ ...base, license_status: "RESTRICTED", ingestion_allowed: true }), (e) => e.code === "LICENSE_BLOCK");
});

test("live research snapshots do not invent statutory effective dates", () => {
  const snapshot = {
    ...base,
    record_id: "news-snapshot-001",
    layer: DATA_LAYERS.LIVE_RESEARCH,
    document_type: "news",
    effective_from: null,
    effective_to: null,
    published_at: "2026-12-19",
  };
  assert.equal(validateLegalRecord(snapshot).effective_from, null);
  assert.throws(() => appendLegalVersion([], snapshot), (e) => e.code === "NOT_A_LEGAL_VERSION");
});

test("maps provenance and legal version metadata into Bot 03 citation contract", () => {
  const citation = toEngineCitation({ ...base, verification_status: "VERIFIED", license_status: "PUBLIC_DOMAIN" });
  assert.equal(citation.verification_status, "VERIFIED_LOCAL_DATASET");
  assert.equal(citation.sha256, base.content_sha256);
  assert.equal(citation.effective_from, base.effective_from);
  assert.equal(citation.license_status, "PUBLIC_DOMAIN");
});

test("restricted material can never be promoted to a verified engine citation", () => {
  const citation = toEngineCitation({ ...base, verification_status: "VERIFIED", license_status: "RESTRICTED", ingestion_allowed: false });
  assert.equal(citation.verification_status, "pending_data_integration");
});
