/** Wave 11：免費層 HTTP 傳輸、文件多格式匯出、Bot 02 Wave 7 轉接。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFreeTierHttpRequest, parseFreeTierHttpResponse, createFreeTierHttpTransport, executeFreeTierEngineCall,
  exportLegalDocument, formatDocumentPrintStructure, buildEnginePromptPack, handleLegalApiRoute,
  createBot02DataLayerDelegates, createBot02KnowledgeProviders, createKnowledgeDispatcher, BOT02_WAVE7_AUDITED_COMMIT,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { ENGINES } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

const KEY = "gsk_TEST_SECRET_KEY_abcdef123456";
const DISC = "本內容為 AI 輔助之法律分析草稿，並非由持牌律師提供之法律意見，亦不構成律師與當事人關係；不得冒充持牌律師。使用或提交前必須經合格專業人員人工覆核。";
const good = { output: { summary: "整理" }, adverse_facts: [], legal_sources: [], provenance_entries: [], requires_human_review: true, not_licensed_attorney_disclaimer: DISC };
const bad = { ...good, output: { summary: "勝訴率 85%" }, win_rate: 0.85 };
const FENCE = String.fromCharCode(96, 96, 96);

function mockFetch(status, body, log) {
  return async (url, init) => { log.push({ url, init }); return { status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) }; };
}
const wrap = (provider, text) => provider === "groq_free" ? { choices: [{ message: { content: text } }] } : { candidates: [{ content: { parts: [{ text }] } }] };
const pack = buildEnginePromptPack("03-fact-investigation", { case_summary: "合成" });
const noLeak = (o) => { const s = JSON.stringify(o); assert.ok(!s.includes(KEY), "apiKey leaked"); assert.ok(!s.includes("TEST_SECRET"), "apiKey leaked"); };

test("[transport] 預設 0 外部呼叫；缺少 fetchImpl 或 apiKey 時 STRUCTURAL_OFFLINE；拒絕非免費層供應商", async () => {
  const log = [];
  for (const cfg of [
    { provider: "groq_free", fetchImpl: mockFetch(200, {}, log), apiKey: KEY },
    { provider: "groq_free", apiKey: KEY, allowExternalCall: true },
    { provider: "gemini_free", fetchImpl: mockFetch(200, {}, log), allowExternalCall: true },
  ]) {
    const r = await executeFreeTierEngineCall(cfg, { engineId: "03-fact-investigation", promptPack: pack });
    assert.equal(r.execution_status, "STRUCTURAL_OFFLINE");
    assert.equal(r.external_calls, 0);
    noLeak(r);
  }
  assert.equal(log.length, 0);
  const orig = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("network"); };
  try {
    const r = await createFreeTierHttpTransport({ provider: "gemini_free" }).execute("03-fact-investigation", pack);
    assert.equal(r.external_calls, 0);
  } finally { globalThis.fetch = orig; }
  for (const p of ["openai", "grok", "groq_paid", undefined]) {
    const b = buildFreeTierHttpRequest({ provider: p, promptPack: pack, apiKey: KEY });
    assert.equal(b.error_code, "PAID_PROVIDER_BLOCKED");
    const r = await executeFreeTierEngineCall({ provider: p, fetchImpl: mockFetch(200, {}, log), apiKey: KEY, allowExternalCall: true }, { engineId: "03-fact-investigation", promptPack: pack });
    assert.equal(r.error_code, "PAID_PROVIDER_BLOCKED");
  }
  assert.equal(log.length, 0);
});

test("[transport] 請求建構不做網路 I/O，sanitized 不含 apiKey", () => {
  for (const p of ["groq_free", "gemini_free"]) {
    const req = buildFreeTierHttpRequest({ provider: p, promptPack: pack, apiKey: KEY });
    assert.equal(req.ok, true);
    assert.equal(req.method, "POST");
    assert.ok(!req.url.includes(KEY));
    noLeak(req.sanitized);
    assert.ok(JSON.stringify(req.headers).includes(KEY));
  }
});

test("[transport] groq_free 與 gemini_free：有效 JSON 通過但仍 REQUIRES REVIEW；幻覺／勝訴率降級", async () => {
  for (const p of ["groq_free", "gemini_free"]) {
    const log = [];
    let r = await executeFreeTierEngineCall({ provider: p, fetchImpl: mockFetch(200, wrap(p, JSON.stringify(good)), log), apiKey: KEY, allowExternalCall: true }, { engineId: "03-fact-investigation", promptPack: pack });
    assert.equal(log.length, 1);
    assert.equal(r.ok, true, JSON.stringify(r.violations));
    assert.equal(r.verification_status, "REQUIRES REVIEW");
    assert.equal(r.requires_human_review, true);
    assert.equal(r.external_calls, 1);
    noLeak(r);
    for (const text of [JSON.stringify(bad), FENCE + "json\n" + JSON.stringify({ ...good, output: { t: "法院必定判勝訴" }, ruling_prediction: "勝訴" }) + "\n" + FENCE, "not json"]) {
      r = await executeFreeTierEngineCall({ provider: p, fetchImpl: mockFetch(200, wrap(p, text), []), apiKey: KEY, allowExternalCall: true }, { engineId: "03-fact-investigation", promptPack: pack });
      assert.equal(r.ok, false);
      assert.equal(r.execution_status, "REQUIRES_REVIEW");
      assert.equal(r.fallback_execution_status, "RULE_ONLY");
      assert.ok(["REQUIRES REVIEW", "REJECTED"].includes(r.verification_status));
      assert.ok(r.violations.length > 0);
      noLeak(r);
    }
    r = await executeFreeTierEngineCall({ provider: p, fetchImpl: mockFetch(200, wrap(p, JSON.stringify(bad)), []), apiKey: KEY, allowExternalCall: true }, { engineId: "03-fact-investigation", promptPack: pack });
    assert.equal(r.verification_status, "REJECTED");
  }
});

test("[transport] 429 與額度耗盡：FREE_QUOTA_EXHAUSTED、MODEL_UNAVAILABLE、不改用付費服務；錯誤不洩漏 apiKey", async () => {
  for (const p of ["groq_free", "gemini_free"]) {
    for (const [st, body] of [[429, { error: "Too Many Requests" }], [403, { error: { status: "RESOURCE_EXHAUSTED", message: "quota exceeded" } }]]) {
      const r = await executeFreeTierEngineCall({ provider: p, fetchImpl: mockFetch(st, body, []), apiKey: KEY, allowExternalCall: true }, { engineId: "03-fact-investigation", promptPack: pack });
      assert.equal(r.error_code, "FREE_QUOTA_EXHAUSTED");
      assert.equal(r.execution_status, "MODEL_UNAVAILABLE");
      assert.equal(r.fallback_execution_status, "RULE_ONLY");
      assert.equal(r.paid_fallback_attempted, false);
      assert.equal(r.external_calls, 1);
      noLeak(r);
    }
    assert.equal(parseFreeTierHttpResponse(p, 429, "").error_code, "FREE_QUOTA_EXHAUSTED");
    const r = await executeFreeTierEngineCall({ provider: p, fetchImpl: async () => { throw new Error("failed with key " + KEY + " Authorization: Bearer " + KEY); }, apiKey: KEY, allowExternalCall: true }, { engineId: "03-fact-investigation", promptPack: pack });
    assert.equal(r.error_code, "FREE_PROVIDER_REQUEST_FAILED");
    assert.equal(r.paid_fallback_attempted, false);
    noLeak(r);
  }
});

const DOC_TYPES = ["民事起訴狀", "答辯狀", "存證信函", "律師函", "和解書"];

test("[export] 5 種文件 × 3 種格式：開頭與結尾聲明、引用附錄、[待補填] 清單", async () => {
  for (const t of DOC_TYPES) {
    const r = await ENGINES["11-legal-documents"].run(syntheticCase({ requested_document_type: t }), ctx());
    assert.equal(r.output.document.document_type, t);
    const ex = exportLegalDocument(r.output);
    assert.equal(ex.format, "all");
    const p = ex.print_structure;
    assert.ok(p.header_disclaimer.includes("並非由持牌律師"));
    assert.equal(p.header_disclaimer, p.footer_disclaimer);
    assert.equal(p.requires_human_review, true);
    assert.ok(p.citation_appendix.length >= 1);
    for (const c of p.citation_appendix) for (const k of ["citation_id", "citation", "origin_type", "verification_status", "unverified_mark"]) assert.ok(k in c, k);
    assert.ok(p.missing_placeholders_checklist.length > 0, t);
    for (const s of [ex.markdown, ex.plain_text]) {
      const first = s.indexOf(p.header_disclaimer);
      const last = s.lastIndexOf(p.footer_disclaimer);
      assert.ok(first >= 0 && last > first, t);
      assert.ok(s.includes("引用查證附錄"), t);
      assert.ok(s.includes("待補填欄位清單"), t);
      assert.ok(s.includes("[待補填]"), t);
      assert.ok(!s.includes("（待填）"), t);
    }
    assert.ok(ex.markdown.includes("| citation_id |"));
    assert.equal(exportLegalDocument(r, { format: "markdown" }).markdown, ex.markdown);
    assert.equal(exportLegalDocument(r.output.document, { format: "print_structure" }).print_structure.document_type, t);
  }
  const confirmed = formatDocumentPrintStructure({ document_type: "x", sections: [], source_citations: [{ source_id: "s1", citation: "合成引用", origin_type: "DOCUMENT_RECORD", verification_status: "CONFIRMED" }] });
  assert.equal(confirmed.citation_appendix[0].pending, false);
  assert.equal(confirmed.citation_appendix[0].origin_type, "DOCUMENT_RECORD");
});

// ---- Bot 02 Wave 7 adapter (mock) ----
const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
function mockStore() {
  const calls = [];
  return {
    calls,
    async listFacts(u, c) { return [{ id: "f1", user_id: u, case_id: c, fact_text: "押金（合成）" }]; },
    async listEvidence() { return []; },
    async searchCaseMemory(u, c, q) {
      calls.push([u, c, q]);
      if (u !== U1) return { results: [], reason: "CASE_NOT_FOUND_OR_FORBIDDEN" };
      return { results: [
        { kind: "fact", id: "f1", case_id: c, user_id: u, row: { fact_text: "押金（合成）" } },
        { kind: "fact", id: "fx", case_id: "other-case", user_id: u, row: {} },
        { kind: "fact", id: "fy", case_id: c, user_id: U2, row: {} },
      ], reason: null };
    },
  };
}
const judgmentSearch = {
  calls: [],
  searchJudgments(records, filters) {
    this.calls.push(filters);
    const hits = records.filter((r) => !filters.query || String(r.title).includes(filters.query));
    return { items: hits.map((h) => ({ record_id: h.record_id, title: h.title, verification_status: h.verification_status })), total: hits.length, verification_status: "NOT VERIFIED", reason: hits.length ? null : "NO_MATCHING_JUDGMENT", jurisdiction: filters.jurisdiction };
  },
};
const statuteSearch = { searchStatutes: (q) => ({ results: [], total: 0 }) };
const judgmentRecords = [
  { record_id: "j1", title: "押金返還事件", verification_status: "NOT VERIFIED" },
  { record_id: "j2", title: "交通事件", verification_status: "NOT VERIFIED" },
];

test("[bot02v7] searchJudgments 與 searchCaseMemory 接入 judgments / research，並維持隔離", async () => {
  assert.equal(BOT02_WAVE7_AUDITED_COMMIT, "3db50cc4");
  const store = mockStore();
  const d = createBot02DataLayerDelegates({ statuteSearch, judgmentParser: {}, caseMemoryStore: store, judgmentSearch }, { judgmentRecords, userId: U1 });
  const call = (route, body) => handleLegalApiRoute({ method: "POST", path: route, body }, { dataLayerDelegates: d });
  let r = await call("/api/legal/judgments", { query: "押金" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data.records.map((x) => x.record_id), ["j1"]);
  assert.equal(r.body.data.judgment_search.total, 1);
  assert.ok(r.body.data.records[0].missing_fields !== undefined);
  r = await call("/api/legal/research", { query: "押金", case_id: "case-1", user_id: U1 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data.results.judgments.map((x) => x.record_id), ["j1"]);
  assert.deepEqual(r.body.data.results.case_memory.map((x) => x.id), ["f1"]);
  r = await call("/api/legal/research", { query: "押金", case_id: "case-1", user_id: U2 });
  assert.equal(r.body.data.results.case_memory.length, 0);
  r = await call("/api/legal/research", { query: "押金" });
  assert.equal(r.body.data.case_memory_search.reason, "CASE_ID_AND_USER_ID_REQUIRED");
  r = await call("/api/legal/statutes", { query: "押金" });
  assert.equal(r.status, 200);
});

test("[bot02v7] 知識調度第 3 層使用 searchCaseMemory；Wave 8 呼叫方式仍相容", async () => {
  const store = mockStore();
  const kp = createBot02KnowledgeProviders({ statuteSearch, caseMemoryStore: store }, { userId: U1 });
  const s = await kp.caseMemoryProvider.loadCaseMemory({ case_id: "case-1", query: "押金" });
  assert.deepEqual(s.records.map((x) => x.id), ["f1"]);
  assert.equal(s.provider, "bot02-case-memory-search");
  const l = await kp.caseMemoryProvider.loadCaseMemory({ case_id: "case-1" });
  assert.equal(l.records.length, 1);
  assert.equal(l.provider, "bot02-case-memory");
  if (typeof createKnowledgeDispatcher === "function") {
    const disp = createKnowledgeDispatcher({ fixedKnowledgeProvider: kp.fixedKnowledgeProvider, caseMemoryProvider: kp.caseMemoryProvider });
    assert.ok(disp);
  }
  const legacyStore = { async listFacts(u, c) { return [{ id: "f1", case_id: c }]; }, async listEvidence() { return []; } };
  const legacy = createBot02DataLayerDelegates({ statuteSearch, judgmentParser: {}, caseMemoryStore: legacyStore }, { judgmentRecords });
  const r = await handleLegalApiRoute({ method: "POST", path: "/api/legal/judgments", body: { query: "押金" } }, { dataLayerDelegates: legacy });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.judgment_search, undefined);
  assert.deepEqual(r.body.data.records.map((x) => x.record_id), ["j1"]);
  const kpLegacy = createBot02KnowledgeProviders({ statuteSearch, caseMemoryStore: legacyStore }, { userId: U1 });
  assert.equal((await kpLegacy.caseMemoryProvider.loadCaseMemory({ case_id: "case-1", query: "押金" })).records.length, 1);
});
