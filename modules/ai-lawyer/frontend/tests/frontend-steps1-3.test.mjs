/**
 * AIVAULT AI Lawyer — Bot 04 Steps 1–3 contract tests (Node built-in test runner).
 * Run: node --test modules/ai-lawyer/frontend/tests/
 * Unit/static checks only; no live backend, no real device.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND = join(HERE, "..");
const ROOT = join(FRONTEND, "..", "..", "..");

const c = await import("../contracts/legal-contracts.js");
const api = await import("../api/legal-api-client.js");
const docs = await import("../document/document-ocr-controller.js");

function mockFetch(handler = () => jsonResponse({ ok: true })) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return handler(url, init); };
  fn.calls = calls;
  return fn;
}
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const FULL_CITATION = {
  record_id: "rec-0001",
  source_id: "TW-LAW-B0000001",
  jurisdiction: "TW",
  document_type: "statute",
  title: "民法",
  citation: "第 184 條",
  source_url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
  published_at: "2021-01-20",
  retrieved_at: "2026-12-19T10:00:00Z",
  effective_from: "2021-01-20",
  effective_to: null,
  version_label: "2021-01-20",
  license_status: "OPEN_LICENSE",
  verification_status: "CONFIRMED",
  content_sha256: "a".repeat(64),
  ingestion_status: "INGESTED",
  verified_at: "2026-12-19T11:00:00Z",
  verified_by: "test-fixture",
  created_at: "2026-12-19T10:00:00Z",
  updated_at: "2026-12-19T11:00:00Z",
};

// ------------------------------------------------------------- Ch.4 citations
test("20 source citation fields match Bot 01 authoritative contract verbatim", () => {
  assert.equal(c.SOURCE_CITATION_FIELDS.length, 20);
  assert.equal(new Set(c.SOURCE_CITATION_FIELD_NAMES).size, 20);
  assert.deepEqual(c.SOURCE_CITATION_FIELD_NAMES, [
    "record_id", "source_id", "jurisdiction", "document_type", "title", "citation", "source_url",
    "published_at", "retrieved_at", "effective_from", "effective_to", "version_label", "license_status",
    "verification_status", "content_sha256", "ingestion_status", "verified_at", "verified_by", "created_at", "updated_at",
  ]);
});

test("citation validator accepts a complete record and normalizes to exactly 20 fields", () => {
  const r = c.validateSourceCitation(FULL_CITATION);
  assert.equal(r.valid, true, JSON.stringify(r));
  assert.deepEqual(Object.keys(r.citation), c.SOURCE_CITATION_FIELD_NAMES);
  assert.equal(r.citation.verification_status, "CONFIRMED");
});

test("citation validator reports absent keys; unknown values may be explicit null", () => {
  const r = c.validateSourceCitation({ source_id: "x", verification_status: "CONFIRMED" });
  assert.equal(r.valid, false);
  for (const f of ["record_id", "document_type", "title", "source_url", "retrieved_at", "version_label", "license_status", "created_at"]) assert.ok(r.missing.includes(f), f);
  assert.equal(r.citation.verification_status, "REQUIRES REVIEW");
  const withNulls = { ...FULL_CITATION, citation: null, published_at: null, effective_from: "UNKNOWN" };
  assert.equal(c.validateSourceCitation(withNulls).valid, true);
});

test("CONFIRMED requires verified_at, verified_by and content_sha256 (Bot 01 rule)", () => {
  const r = c.validateSourceCitation({ ...FULL_CITATION, verified_by: null });
  assert.equal(r.valid, false);
  assert.equal(r.citation.verification_status, "REQUIRES REVIEW");
  const n = c.validateSourceCitation({ ...FULL_CITATION, verification_status: "NOT VERIFIED", content_sha256: null, verified_at: null, verified_by: null });
  assert.equal(n.valid, true, JSON.stringify(n));
});

test("citation validator checks formats (https, lowercase sha256, ISO instant, dates, enums)", () => {
  const bad = { ...FULL_CITATION, source_url: "http://example.com", content_sha256: "XYZ", retrieved_at: "2026-12-19", effective_from: "2021/01/20", license_status: "FREE", ingestion_status: "DONE", document_type: "precedent" };
  const r = c.validateSourceCitation(bad);
  assert.equal(r.valid, false);
  assert.ok(r.errors.length >= 7, JSON.stringify(r.errors));
});

test("legacy field names from other branches map onto Bot 01 names", () => {
  const n = c.normalizeSourceCitation({ source_id: "s", official_title: "民法", citation_number: "第 1 條", sha256: "b".repeat(64), official_url: "https://law.moj.gov.tw/", source_type: "statute", version_id: "v1" });
  assert.equal(n.title, "民法");
  assert.equal(n.citation, "第 1 條");
  assert.equal(n.content_sha256, "b".repeat(64));
  assert.equal(n.source_url, "https://law.moj.gov.tw/");
  assert.equal(n.document_type, "statute");
  assert.equal(n.version_label, "v1");
  const n2 = c.normalizeSourceCitation({ title: "正式", official_title: "別名" });
  assert.equal(n2.title, "正式", "explicit canonical value wins");
});

// ------------------------------------------------------------- Ch.10 verification statuses
test("5 verification statuses and normalization of other bots' vocabularies", () => {
  assert.deepEqual(c.VERIFICATION_STATUS_LIST, ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);
  assert.equal(c.normalizeVerificationStatus("VERIFIED"), "CONFIRMED");
  assert.equal(c.normalizeVerificationStatus("VERIFIED_LOCAL_DATASET"), "CONFIRMED");
  assert.equal(c.normalizeVerificationStatus("NOT_VERIFIED"), "NOT VERIFIED");
  assert.equal(c.normalizeVerificationStatus("REQUIRES_REVIEW"), "REQUIRES REVIEW");
  assert.equal(c.normalizeVerificationStatus("REQUIRES_VERIFIED_CITATION"), "REQUIRES REVIEW");
  assert.equal(c.normalizeVerificationStatus("REJECTED"), "REJECTED");
  assert.equal(c.normalizeVerificationStatus("BLOCKED"), "REQUIRES REVIEW");
  assert.equal(c.normalizeVerificationStatus("pending_data_integration"), "PENDING");
  assert.equal(c.normalizeVerificationStatus(null), "PENDING");
  assert.equal(c.normalizeVerificationStatus("something-else"), "NOT VERIFIED");
  for (const s of c.VERIFICATION_STATUS_LIST) assert.ok(c.VERIFICATION_STATUS_LABELS[s]);
});

// ------------------------------------------------------------- Ch.13 model states
test("5 model execution states, normalization, and offline non-AI notice", () => {
  assert.deepEqual(c.MODEL_EXECUTION_STATE_LIST, ["MODEL_AVAILABLE", "MODEL_UNAVAILABLE", "RULE_ONLY", "STRUCTURAL_OFFLINE", "REQUIRES_REVIEW"]);
  assert.equal(c.normalizeModelExecutionState("FREE_MODEL_LIVE"), "MODEL_AVAILABLE");
  assert.equal(c.normalizeModelExecutionState(undefined), "MODEL_UNAVAILABLE");
  assert.equal(c.normalizeModelExecutionState("weird"), "MODEL_UNAVAILABLE");
  assert.equal(c.modelExecutionStateFromResponse({ verification_mode: "STRUCTURAL_OFFLINE" }), "STRUCTURAL_OFFLINE");
  assert.equal(c.modelExecutionStateFromResponse({ execution_status: "RULE_ONLY", verification_mode: "FREE_MODEL_LIVE" }), "RULE_ONLY");
  assert.equal(c.modelExecutionStateFromResponse({ model_execution_state: "RULE_ONLY" }), "RULE_ONLY");
  assert.equal(c.modelExecutionStateFromResponse({}), "MODEL_UNAVAILABLE");
  for (const s of ["MODEL_UNAVAILABLE", "RULE_ONLY", "STRUCTURAL_OFFLINE", "REQUIRES_REVIEW"]) {
    const d = c.describeModelExecutionState(s);
    assert.equal(d.isRealModel, false);
    assert.match(d.notice, /離線結構流程不等於真實 AI 推理/);
  }
  assert.equal(c.describeModelExecutionState("MODEL_AVAILABLE").isRealModel, true);
});

test("UI contains model state, citation list, evidence tier legend and privacy warning hooks", () => {
  const html = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
  for (const id of ["ailModelState", "ailCitationList", "ailRouteInfo", "ailPrivacyWarning"]) assert.ok(html.includes(`id="${id}"`), id);
  for (const label of ["展示影像", "OCR 辨識結果", "已確認證據"]) assert.ok(html.includes(label), label);
  const app = readFileSync(join(FRONTEND, "app.js"), "utf8");
  assert.match(app, /describeModelExecutionState/);
  assert.match(app, /validateSourceCitation/);
  assert.match(app, /confirmEvidence/);
});

// ------------------------------------------------------------- routes
const ROUTE_NAMES = ["research", "statutes", "judgments", "sentiment", "intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "voice-session"];

test("11 /api/legal/* routes defined", () => {
  assert.equal(c.LEGAL_ROUTE_LIST.length, 11);
  assert.deepEqual(c.LEGAL_ROUTE_LIST.map((r) => r.route).sort(), [...ROUTE_NAMES].sort());
  for (const r of c.LEGAL_ROUTE_LIST) assert.equal(r.path, "/api/legal/" + r.route);
});

test("multiplexer mode dispatches all 11 routes via legal-research with route param", async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ ok: true, verification_mode: "STRUCTURAL_OFFLINE" }));
  const states = [];
  const client = api.createLegalApiClient({ fetchImpl, onModelState: (info) => states.push(info.state) });
  assert.equal(client.transport, "multiplexer");
  for (const r of ROUTE_NAMES) await client.call(r, { q: "民法" });
  assert.equal(fetchImpl.calls.length, 11);
  fetchImpl.calls.forEach((call, i) => {
    assert.equal(call.url, `/functions/v1/legal-research?route=${ROUTE_NAMES[i]}`);
    assert.equal(JSON.parse(call.init.body).route, ROUTE_NAMES[i]);
    assert.equal(call.init.method, "POST");
  });
  assert.ok(states.every((s) => s === "STRUCTURAL_OFFLINE"));
  assert.equal(client.lastModelState, "STRUCTURAL_OFFLINE");
});

test("direct mode preserves /api/legal/* REST paths for all 11 routes", async () => {
  const fetchImpl = mockFetch();
  const client = api.createLegalApiClient({ fetchImpl, transport: "direct" });
  for (const r of ROUTE_NAMES) await client.call("/api/legal/" + r, { q: "民法" });
  assert.deepEqual(fetchImpl.calls.map((x) => x.url), ROUTE_NAMES.map((r) => "/api/legal/" + r));
  for (const call of fetchImpl.calls) assert.equal(JSON.parse(call.init.body).route, undefined);
});

test("existing intake / voiceSession / evidence helpers follow the selected transport", async () => {
  const f1 = mockFetch();
  const mux = api.createLegalApiClient({ fetchImpl: f1 });
  await mux.intake({ message: "案情" });
  await mux.voiceSession({ action: "start" });
  await mux.submitEvidence({ documents: [{ document_id: "d" }], pages: undefined });
  assert.deepEqual(f1.calls.map((x) => x.url), [
    "/functions/v1/legal-research?route=intake", "/functions/v1/legal-research?route=voice-session", "/functions/v1/legal-research?route=evidence",
  ]);
  const f2 = mockFetch();
  const direct = api.createLegalApiClient({ fetchImpl: f2, transport: "direct" });
  await direct.intake({ message: "案情" });
  await direct.voiceSession({ action: "start" });
  assert.deepEqual(f2.calls.map((x) => x.url), ["/api/legal/intake", "/api/legal/voice-session"]);
});

test("unknown route is rejected", async () => {
  const client = api.createLegalApiClient({ fetchImpl: mockFetch() });
  await assert.rejects(() => client.call("nope", {}), (e) => e.code === "UNKNOWN_ROUTE");
});

test("multiplexer endpoint is configurable and carries no secrets", async () => {
  const fetchImpl = mockFetch();
  const client = api.createLegalApiClient({ fetchImpl, multiplexerEndpoint: "https://example.invalid/functions/v1/legal-research" });
  await client.statutes({ statute_code: "B0000001" });
  assert.equal(fetchImpl.calls[0].url, "https://example.invalid/functions/v1/legal-research?route=statutes");
  const keys = Object.keys(fetchImpl.calls[0].init.headers).map((k) => k.toLowerCase());
  assert.ok(!keys.includes("apikey") && !keys.includes("authorization"));
});

// ------------------------------------------------------------- confidentiality guard
test("public-search confidentiality guard blocks confidential case data (both transports)", async () => {
  for (const transport of ["multiplexer", "direct"]) {
    const fetchImpl = mockFetch();
    const blocked = [];
    const client = api.createLegalApiClient({ fetchImpl, transport, onConfidentialityBlock: (e) => blocked.push(e) });
    for (const r of ["research", "statutes", "judgments", "sentiment"]) {
      await assert.rejects(() => client.call(r, { question: "房東不修漏水", case_id: "case-1" }), (e) => e.code === "CONFIDENTIAL_IN_PUBLIC_SEARCH", `${transport}/${r}`);
      await assert.rejects(() => client.call(r, { documents: [{ text: "合約" }] }), (e) => e.code === "CONFIDENTIAL_IN_PUBLIC_SEARCH");
      await assert.rejects(() => client.call(r, { topic: "租賃" }, { confidential: true }), (e) => e.code === "CONFIDENTIAL_IN_PUBLIC_SEARCH");
    }
    await assert.rejects(() => client.call("sentiment", { topic: "當事人 A123456789 的案件" }), (e) => e.code === "CONFIDENTIAL_IN_PUBLIC_SEARCH");
    assert.equal(fetchImpl.calls.length, 0, "nothing dispatched");
    assert.ok(blocked.length >= 13);
  }
});

test("public legal search with non-confidential query is allowed; case routes may carry case data", async () => {
  const fetchImpl = mockFetch();
  const client = api.createLegalApiClient({ fetchImpl });
  await client.statutes({ statute_code: "B0000001", article: "184" });
  await client.call("intake", { case: { summary: "案情" }, message: "案情" });
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(c.isPublicSearchTarget("https://www.google.com/search?q=x"), true);
  assert.equal(c.checkPublicSearchConfidentiality("https://www.google.com/search", { transcript: "秘密" }).allowed, false);
  assert.equal(c.checkPublicSearchConfidentiality("/api/legal/judgments", { q: "侵權行為" }).allowed, true);
});

// ------------------------------------------------------------- 3-tier evidence
test("3-tier evidence separation: labels, transitions, explicit confirmation only", () => {
  assert.deepEqual(c.EVIDENCE_TIER_LABELS, { DISPLAY_IMAGE: "展示影像", OCR_RESULT: "OCR 辨識結果", CONFIRMED_EVIDENCE: "已確認證據" });
  const d = { evidenceTier: c.EVIDENCE_TIERS.DISPLAY_IMAGE };
  assert.throws(() => c.transitionEvidenceTier(d, "CONFIRMED_EVIDENCE", { userConfirmed: true }), /不允許/);
  c.transitionEvidenceTier(d, "OCR_RESULT");
  assert.equal(d.evidenceTier, "OCR_RESULT");
  assert.throws(() => c.transitionEvidenceTier(d, "CONFIRMED_EVIDENCE"), /使用者明確操作/);
  c.transitionEvidenceTier(d, "CONFIRMED_EVIDENCE", { userConfirmed: true });
  assert.equal(d.evidenceTier, "CONFIRMED_EVIDENCE");
  assert.ok(d.confirmedAt);
  c.transitionEvidenceTier(d, "OCR_RESULT", { by: "user" });
  assert.equal(d.confirmedAt, null);
  assert.equal(d.tierHistory.length, 3);
});

test("document controller only packages user-confirmed evidence", async () => {
  const sent = [];
  const fakeApi = { submitEvidence: async (pkg) => { sent.push(pkg); return { ok: true }; } };
  const ctl = new docs.DocumentOcrController({ api: fakeApi, isConsentGranted: () => true });
  const mk = (id, tier) => ({ id, kind: "pdf", status: "done", evidenceTier: tier, meta: { name: id + ".pdf", size: 1, type: "application/pdf" }, pages: [{ pageNumber: 1, text: "t", source: "pdf-text" }] });
  ctl.documents.push(mk("raw", "DISPLAY_IMAGE"), mk("ocr", "OCR_RESULT"), mk("ok", "OCR_RESULT"));
  await assert.rejects(() => ctl.submitEvidence(), /已確認證據/);
  assert.throws(() => ctl.confirmEvidence("raw", { reviewed: true }), /不允許/);
  ctl.confirmEvidence("ok", { reviewed: true });
  const pkg = ctl.buildPackage();
  assert.deepEqual(pkg.documents.map((d) => d.document_id), ["ok"]);
  assert.equal(pkg.documents[0].evidence_tier, "CONFIRMED_EVIDENCE");
  assert.equal(pkg.documents[0].evidence_tier_label, "已確認證據");
  await ctl.submitEvidence();
  assert.equal(sent.length, 1);
  ctl.unconfirmEvidence("ok");
  assert.equal(ctl.buildPackage().documents.length, 0);
});
