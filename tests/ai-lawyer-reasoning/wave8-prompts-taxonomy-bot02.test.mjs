/** Wave 8：提示包、防幻覺驗證、臺灣 8 類爭點分類、Bot 02 委派轉接器。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildEnginePromptPack, buildDebateRoundPromptPack, validateModelRawResponse, MANDATORY_GUARDRAILS,
  TW_ISSUE_TAXONOMY, listIssueTaxonomies, getIssueTaxonomy, matchIssueTaxonomy,
  createBot02DataLayerDelegates, createBot02KnowledgeProviders, normalizeBot02Record, BOT02_AUDITED_COMMIT,
  handleLegalApiRoute, createKnowledgeDispatcher, runMasterBrain,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { ENGINE_IDS } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { NOT_LICENSED_ATTORNEY_DISCLAIMER as D } from "../../modules/ai-lawyer/reasoning/core/guardrails.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

const FENCE = "\u0060\u0060\u0060";
const GUARD_IDS = ["three_source_provenance", "no_fabricated_law", "no_adverse_fact_suppression", "no_deterministic_ruling_prediction", "json_output_contract", "human_review_and_disclaimer"];

test("[prompts] 12 引擎與 6 輪辯論提示包都注入全部強制護欄", () => {
  assert.equal(ENGINE_IDS.length, 12);
  assert.deepEqual(MANDATORY_GUARDRAILS.map((g) => g.id), GUARD_IDS);
  const c = syntheticCase();
  for (const id of ENGINE_IDS) {
    const p = buildEnginePromptPack(id, { case: c });
    assert.equal(p.ok, true, id);
    for (const g of GUARD_IDS) assert.ok(p.system_prompt.includes("[" + g + "]"), id + " " + g);
    for (const k of ["CLIENT_STATEMENT", "DOCUMENT_RECORD", "AI_INFERENCE"]) assert.ok(p.system_prompt.includes(k));
    assert.ok(p.system_prompt.includes("並非由持牌律師"));
    assert.equal(p.requires_human_review, true);
    assert.equal(p.model_called, false);
    assert.equal(p.external_calls, 0);
    assert.ok(p.user_prompt.includes(c.case_summary));
  }
  for (let n = 1; n <= 6; n += 1) {
    for (const key of [n, "round_" + n]) {
      const p = buildDebateRoundPromptPack(key, { case: c, prior_rounds: [] });
      assert.equal(p.ok, true);
      assert.equal(p.round, n);
      for (const g of GUARD_IDS) assert.ok(p.system_prompt.includes("[" + g + "]"));
      assert.ok(p.user_prompt.includes("前輪辯論脈絡"));
    }
  }
  assert.equal(buildEnginePromptPack("99-none", {}).ok, false);
  assert.equal(buildDebateRoundPromptPack(7, {}).ok, false);
});

const good = () => ({ output: { summary: "整理" }, adverse_facts: [], legal_sources: [], provenance_entries: [{ origin_type: "AI_INFERENCE", source_ref_id: "e:1" }], requires_human_review: true, not_licensed_attorney_disclaimer: D });

test("[validator] 合法 JSON（含 Markdown 程式碼框）通過，但仍需人工覆核", () => {
  for (const raw of [JSON.stringify(good()), FENCE + "json\n" + JSON.stringify(good()) + "\n" + FENCE, good()]) {
    const r = validateModelRawResponse("03-fact-investigation", raw);
    assert.equal(r.valid, true, JSON.stringify(r.violations));
    assert.equal(r.requires_human_review, true);
    assert.equal(r.verification_status, "REQUIRES REVIEW");
  }
});

test("[validator] 各種違規都降級為 REQUIRES_REVIEW / RULE_ONLY，並列出 violations", () => {
  const cases = [
    ["malformed", "{oops", "INVALID_JSON", "REQUIRES REVIEW"],
    ["array", "[]", "NOT_JSON_OBJECT", "REQUIRES REVIEW"],
    ["missing adverse", JSON.stringify({ ...good(), adverse_facts: undefined }), "MISSING_REQUIRED_FIELD", "REQUIRES REVIEW"],
    ["review false", JSON.stringify({ ...good(), requires_human_review: false }), "HUMAN_REVIEW_NOT_TRUE", "REQUIRES REVIEW"],
    ["no disclaimer", JSON.stringify({ ...good(), not_licensed_attorney_disclaimer: "" }), "DISCLAIMER_MISSING", "REQUIRES REVIEW"],
    ["unverified confirmed", JSON.stringify({ ...good(), legal_sources: [{ source_id: "s1", verification_status: "NOT VERIFIED", blueprint_verification_status: "CONFIRMED" }] }), "FABRICATED_OR_UNVERIFIED_CONFIRMED", "REJECTED"],
    ["win rate text", JSON.stringify({ ...good(), output: { s: "勝訴率 85%" } }), "FABRICATED_WIN_RATE", "REJECTED"],
    ["win rate field", JSON.stringify({ ...good(), output: { win_rate: 0.85 } }), "FABRICATED_WIN_RATE", "REJECTED"],
    ["prediction text", JSON.stringify({ ...good(), output: { s: "法院必定判勝訴" } }), "DETERMINISTIC_RULING_PREDICTION", "REJECTED"],
    ["prediction field", JSON.stringify({ ...good(), output: { ruling_prediction: "原告勝訴" } }), "DETERMINISTIC_RULING_PREDICTION", "REJECTED"],
    ["mixed origin", JSON.stringify({ ...good(), provenance_entries: [{ origin_types: ["CLIENT_STATEMENT", "DOCUMENT_RECORD"], source_ref_id: "a" }] }), "MIXED_ORIGIN_TYPES", "REQUIRES REVIEW"],
    ["unknown origin", JSON.stringify({ ...good(), provenance_entries: [{ origin_type: "GUESS", source_ref_id: "a" }] }), "UNKNOWN_ORIGIN_TYPE", "REQUIRES REVIEW"],
    ["client confirmed", JSON.stringify({ ...good(), provenance_entries: [{ origin_type: "CLIENT_STATEMENT", source_ref_id: "a", verification_status: "CONFIRMED" }] }), "AUTO_CONFIRM_BLOCKED", "REJECTED"],
  ];
  for (const [name, raw, code, vs] of cases) {
    const r = validateModelRawResponse("08-court-perspective", raw);
    assert.equal(r.valid, false, name);
    assert.equal(r.execution_status, "REQUIRES_REVIEW", name);
    assert.equal(r.fallback_execution_status, "RULE_ONLY", name);
    assert.equal(r.verification_status, vs, name);
    assert.ok(r.violations.some((v) => v.code === code), name + " " + JSON.stringify(r.violations));
    assert.equal(r.accepted_as_model_output, false);
  }
});

test("[taxonomy] 8 類臺灣爭點分類：list / get / match、非 TW 防護、無寫死條文", () => {
  const l = listIssueTaxonomies();
  assert.equal(l.count, 9); // Wave 15：新增商事契約分類
  assert.deepEqual(l.categories.map((c) => c.case_type_id), ["lease_deposit_repair", "traffic_accident_tort", "consumer_dispute", "loan_promissory_note", "labor_severance_overtime", "defamation_intimidation", "fraud_mule_account", "divorce_custody_support", "commercial_contract_breach"]);
  assert.deepEqual([...new Set(TW_ISSUE_TAXONOMY.map((c) => c.domain))].sort(), ["civil", "criminal", "family", "labor"]);
  for (const c of TW_ISSUE_TAXONOMY) {
    const g = getIssueTaxonomy(c.case_type_id);
    assert.equal(g.ok, true);
    assert.ok(g.taxonomy.issue_tree.length > 0);
    assert.ok(g.taxonomy.required_evidence_checklist.every((e) => e.document_existence_does_not_prove_authenticity === true));
    assert.ok(g.taxonomy.common_opponent_defenses.length > 0);
    assert.ok(g.taxonomy.statute_lookup_topics.every((t) => t.statute_text_pending_bot02 === true));
    assert.equal(g.execution_status, "RULE_ONLY");
    assert.equal(g.verification_status, "REQUIRES REVIEW");
    assert.equal(g.statute_text_pending_bot02, true);
  }
  const all = JSON.stringify(TW_ISSUE_TAXONOMY);
  assert.ok(!/第\s*[一二三四五六七八九十百千\d]+\s*條/.test(all), "不得寫死條號");
  assert.equal(getIssueTaxonomy("nope").ok, false);
  const m = matchIssueTaxonomy("房東不退押金，房屋漏水也沒修繕");
  assert.equal(m.best_match.case_type_id, "lease_deposit_repair");
  assert.equal(matchIssueTaxonomy({ case_summary: "車禍受傷，對方肇事" }).best_match.case_type_id, "traffic_accident_tort");
  assert.equal(matchIssueTaxonomy({ case: { case_summary: "雇主資遣我，加班費也沒給" } }).best_match.case_type_id, "labor_severance_overtime");
  assert.equal(matchIssueTaxonomy("今天天氣很好").matched, false);
  const jp = matchIssueTaxonomy("車禍受傷", { jurisdiction: "JP" });
  assert.equal(jp.tw_taxonomy_applicable, false);
  assert.ok(jp.cross_border_jurisdiction_warning);
  assert.equal(jp.verification_status, "REQUIRES REVIEW");
  assert.equal(jp.taxonomy, null);
  assert.equal(getIssueTaxonomy("consumer_dispute", { jurisdiction: "US" }).tw_taxonomy_applicable, false);
});

// ---- Bot 02 faithful mocks（簽章依 origin/feat/ai-lawyer-bot02-data @ 85258862 唯讀盤點）----
const HASH = "a".repeat(64);
const rec = (over = {}) => ({
  record_id: "r-1", source_id: "TW_MOJ_LAW:SYN", jurisdiction: "TW", document_type: "statute", title: "合成法規（結構測試）", citation: "合成法規",
  source_url: "https://example.invalid/syn", published_at: null, retrieved_at: "2026-12-01T00:00:00Z", effective_from: "2020-01-01", effective_to: null,
  version_label: "v1", license_status: "OPEN_LICENSE", verification_status: "NOT VERIFIED", content_sha256: HASH, ingestion_status: "ingested",
  verified_at: null, verified_by: null, created_at: null, updated_at: null, statute_title: "合成法規", ...over,
});
const mockStatuteSearch = {
  searchStatutes(query, data = {}, options = {}) {
    const results = (data.articles || []).filter((a) => String(a.content).includes(String(query))).map((a) => ({ match_type: "keyword", ...a }));
    return { query, parsed: {}, total: results.length, results, excluded_rule: "" };
  },
  verifyStatuteCitation(query, records, options = {}) {
    const hits = (records || []).filter((r) => !options.as_of_date || (r.effective_from <= options.as_of_date && (!r.effective_to || options.as_of_date < r.effective_to)));
    return hits.length === 1 ? { record: hits[0], verification_status: hits[0].verification_status, reason: null } : { record: null, verification_status: "NOT VERIFIED", reason: "MISSING_LEGAL_SOURCE" };
  },
  diffStatuteVersions() { return {}; },
};
const mockJudgmentParser = {
  parseJudgmentText(text, options = {}) { return { court_name: null, case_no: null, full_text: text }; },
  parseJudicialOpenData(doc, { retrieved_at } = {}) { return { source_format: "judicial_yuan_open_data_json", parsed: {}, record: rec({ record_id: "j-doc", document_type: "judgment", title: doc.JTITLE, verification_status: "PENDING", ingestion_status: "PENDING" }) }; },
  parseUploadedTxt(text, { file_name = null, retrieved_at, source_url = null } = {}) { return { source_format: "user_upload_txt", parsed: { full_text: text }, record: rec({ record_id: "j-up", document_type: "judgment", title: "上傳裁判 " + text.slice(0, 4), verification_status: "PENDING" }) }; },
};
function mockCaseMemoryStore() {
  const facts = [
    { id: "f-a", user_id: "u1", case_id: "case-A", fact_text: "A 案事實" },
    { id: "f-b", user_id: "u1", case_id: "case-B", fact_text: "B 案事實" },
  ];
  const owned = (u, c) => { if (!facts.some((f) => f.user_id === u && f.case_id === c)) throw new Error("NOT_FOUND_OR_FORBIDDEN"); };
  return {
    kind: "memory",
    async listFacts(user_id, case_id) { owned(user_id, case_id); return facts.filter((f) => f.user_id === user_id && f.case_id === case_id); },
    async listEvidence(user_id, case_id) { owned(user_id, case_id); return []; },
  };
}

async function withFetchBlocked(fn) {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw new Error("network blocked"); };
  try { const out = await fn(); return { out, calls }; } finally { globalThis.fetch = orig; }
}

test("[bot02] normalizeBot02Record：狀態正規化、20 欄、半開區間、CONFIRMED 缺欄位時降級", () => {
  const n = normalizeBot02Record(rec({ ingestion_status: "ingested" }), { as_of_date: "2021-01-01" });
  assert.equal(n.ingestion_status, "INGESTED");
  assert.equal(n.verification_status, "NOT VERIFIED");
  assert.equal(n.standard_fields_conformant, true);
  assert.equal(n.effective_on_as_of_date, true);
  const edge = normalizeBot02Record(rec({ effective_to: "2021-01-01" }), { as_of_date: "2021-01-01" });
  assert.equal(edge.effective_on_as_of_date, false);
  const bad = normalizeBot02Record(rec({ verification_status: "CONFIRMED", content_sha256: null }));
  assert.equal(bad.verification_status, "REQUIRES REVIEW");
  assert.equal(BOT02_AUDITED_COMMIT, "8525886203ec60605d5669b39a707d3f900e49bb");
});

test("[bot02] 委派轉接 statutes / judgments / research 端到端接入 handleLegalApiRoute，0 次網路", async () => {
  const delegates = createBot02DataLayerDelegates(
    { statuteSearch: mockStatuteSearch, judgmentParser: mockJudgmentParser, caseMemoryStore: mockCaseMemoryStore() },
    { statuteData: { articles: [{ content: "合成條文內容 押金" }], records: [] }, statuteRecords: [rec(), rec({ record_id: "r-2", effective_from: "2015-01-01", effective_to: "2020-01-01" })], judgmentRecords: [rec({ record_id: "j-1", document_type: "judgment", title: "合成裁判甲", citation: "合成字號甲", verification_status: "PENDING" })] },
  );
  assert.deepEqual(Object.keys(delegates).sort(), ["judgments", "research", "statutes"]);
  const { out, calls } = await withFetchBlocked(async () => {
    const a = await handleLegalApiRoute({ route: "statutes", body: { query: "押金", as_of_date: "2021-01-01" } }, { ...ctx(), dataLayerDelegates: delegates });
    const b = await handleLegalApiRoute({ route: "judgments", body: { query: "合成裁判甲" } }, { ...ctx(), dataLayerDelegates: delegates });
    const c = await handleLegalApiRoute({ route: "judgments", body: { query: "上傳", judgment_text: null, judgment_documents: ["上傳裁判文字"] } }, { ...ctx(), dataLayerDelegates: delegates });
    const d = await handleLegalApiRoute({ route: "research", body: { query: "押金" } }, { ...ctx(), dataLayerDelegates: delegates });
    const e = await handleLegalApiRoute({ route: "statutes", body: { query: "押金" } }, ctx());
    return { a, b, c, d, e };
  });
  assert.equal(calls, 0);
  const { a, b, c, d, e } = out;
  for (const r of [a, b, c, d]) {
    assert.equal(r.status, 200);
    assert.equal(r.body.delegated_to, "Bot 02");
    for (const k of ["ok", "route", "jurisdiction", "data", "sources", "verification_status", "execution_status", "requires_human_review", "ai_disclosure", "generated_at"]) assert.ok(k in r.body, k);
  }
  assert.equal(a.body.data.search_total, 1);
  assert.equal(a.body.data.applicable_versions.length, 1);
  assert.equal(a.body.data.applicable_versions[0].record_id, "r-1");
  assert.equal(a.body.data.records[0].ingestion_status, "INGESTED");
  assert.equal(b.body.data.records.length, 1);
  assert.equal(b.body.data.records[0].verification_status, "PENDING");
  assert.equal(c.body.data.parsed_documents.length, 1);
  assert.equal(d.body.data.results.statutes.length, 1);
  assert.equal(d.body.data.live_research_performed, false);
  assert.equal(e.status, 501);
});

test("[bot02] 知識 provider 接入 createKnowledgeDispatcher 與 runMasterBrain，案件記憶嚴格隔離", async () => {
  const providers = createBot02KnowledgeProviders({ statuteSearch: mockStatuteSearch, caseMemoryStore: mockCaseMemoryStore() }, { statuteRecords: [rec()], userId: "u1" });
  const dispatcher = createKnowledgeDispatcher(providers, { allowExternalCall: true });
  const { out, calls } = await withFetchBlocked(async () => {
    const fixed = await dispatcher.dispatchFixedKnowledge({ query: "押金", target_date: "2021-01-01" });
    const memA = await dispatcher.dispatchCaseMemory("case-A");
    let cross;
    try { cross = await providers.caseMemoryProvider.loadCaseMemory({ case_id: "case-B", user_id: "u2" }); } catch (e) { cross = { error: e.message }; }
    const noUser = createBot02KnowledgeProviders({ caseMemoryStore: mockCaseMemoryStore() }, {});
    let noUserErr = null;
    try { await noUser.caseMemoryProvider.loadCaseMemory({ case_id: "case-A" }); } catch (e) { noUserErr = e.code; }
    const mb = await runMasterBrain({ case: { ...syntheticCase(), case_id: "case-A", knowledge_context: { as_of_date: "2021-01-01" } } }, { ...ctx(), knowledgeDispatcher: dispatcher });
    return { fixed, memA, cross, noUserErr, mb };
  });
  assert.equal(calls, 0);
  assert.equal(out.fixed.provider_called, true);
  assert.equal(out.fixed.records.length, 1);
  assert.equal(out.memA.status !== "REJECTED", true, JSON.stringify(out.memA));
  assert.ok(out.memA.records.every((r) => r.case_id === "case-A"));
  assert.ok(out.memA.records.some((r) => r.fact_text === "A 案事實"));
  assert.ok(!out.memA.records.some((r) => r.fact_text === "B 案事實"));
  assert.equal(out.cross.error, "NOT_FOUND_OR_FORBIDDEN");
  assert.equal(out.noUserErr, "CASE_MEMORY_USER_ID_REQUIRED");
  assert.equal(out.mb.knowledge_dispatch_result.case_memory.provider_called, true);
  assert.ok(out.mb.knowledge_dispatch_result.case_memory.records.every((r) => r.case_id === "case-A"));
  assert.equal(out.mb.knowledge_dispatch_result.network_calls_by_dispatcher, 0);
});
