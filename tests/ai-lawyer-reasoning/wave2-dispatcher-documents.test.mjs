// Wave 2 單元測試：20 標準欄位、半開區間、三層調度器 PII／案號阻擋、免費模型安全退回、引擎 11 五種模板。
// 所有資料皆為合成測試資料（example.invalid 網址、虛構號碼），不是真實案件、法條或判決。
import test from "node:test";
import assert from "node:assert/strict";
import {
  STANDARD_FIELDS_20,
  checkStandardFields,
  isEffectiveOn,
  filterEffectiveVersions,
} from "../../modules/ai-lawyer/reasoning/core/blueprint-contract.mjs";
import {
  createKnowledgeDispatcher,
  sanitizePublicQuery,
  detectSensitive,
  MASK,
} from "../../modules/ai-lawyer/reasoning/core/knowledge-dispatcher.mjs";
import { FreeTierProviderAdapter, FREE_TIER_PROVIDERS, FreeModelAdapter } from "../../modules/ai-lawyer/reasoning/core/free-model-adapter.mjs";
import { ENGINES } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { TW_DOCUMENT_TEMPLATE_IDS, ATTORNEY_DEMAND_LETTER_NOTICE } from "../../modules/ai-lawyer/reasoning/templates/tw-legal-documents.mjs";
import { runMasterBrain } from "../../modules/ai-lawyer/reasoning/orchestrator/master-brain.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

export function fullRecord(overrides = {}) {
  return {
    record_id: "syn-rec-v1",
    source_id: "SYN-SOURCE",
    jurisdiction: "TW",
    document_type: "statute",
    title: "合成法規紀錄（非真實法規）",
    citation: null,
    source_url: "https://example.invalid/law",
    published_at: null,
    retrieved_at: "2026-12-19T10:00:00+08:00",
    effective_from: "2020-01-01",
    effective_to: "2022-01-01",
    version_label: "v1",
    license_status: "UNKNOWN",
    verification_status: "NOT_VERIFIED",
    content_sha256: "a".repeat(64),
    ingestion_status: "NOT_INGESTED",
    verified_at: null,
    verified_by: null,
    created_at: null,
    updated_at: null,
    layer: "FIXED_LEGAL_KNOWLEDGE",
    ...overrides,
  };
}

test("[contract] 20 標準欄位：權威清單逐字一致；checkStandardFields 偵測缺欄與必要欄位為空", () => {
  assert.equal(STANDARD_FIELDS_20.length, 20);
  assert.equal(STANDARD_FIELDS_20[15], "ingestion_status");
  assert.equal(STANDARD_FIELDS_20[19], "updated_at");
  assert.equal(checkStandardFields(fullRecord()).conformant, true);
  const { citation, ...missing } = fullRecord();
  assert.deepEqual(checkStandardFields(missing).missing_fields, ["citation"]);
  assert.deepEqual(checkStandardFields(fullRecord({ title: "" })).null_required_fields, ["title"]);
  assert.equal(checkStandardFields(fullRecord({ effective_to: null })).conformant, true, "可為 null 的欄位不影響符合性");
});

test("[contract] 半開區間 [effective_from, effective_to)：起始日當天有效、結束日當天無效", () => {
  const r = { effective_from: "2020-01-01", effective_to: "2022-01-01" };
  assert.equal(isEffectiveOn(r, "2020-01-01"), true, "targetDate === effective_from 應包含");
  assert.equal(isEffectiveOn(r, "2021-12-31"), true);
  assert.equal(isEffectiveOn(r, "2022-01-01"), false, "targetDate === effective_to 應排除");
  assert.equal(isEffectiveOn(r, "2019-12-31"), false);
  assert.equal(isEffectiveOn({ effective_from: "2022-01-01", effective_to: null }, "2099-01-01"), true);
  assert.equal(isEffectiveOn({ effective_from: "2022-01-01" }, "2022-01-01"), true);
  assert.equal(isEffectiveOn({ effective_from: "bad", effective_to: null }, "2022-01-01"), false);
});

test("[contract] 相鄰版本在交界日只會命中新版本；引擎 01 使用相同半開區間規則", async () => {
  const v1 = fullRecord();
  const v2 = fullRecord({ record_id: "syn-rec-v2", version_label: "v2", effective_from: "2022-01-01", effective_to: null, content_sha256: "b".repeat(64) });
  assert.deepEqual(filterEffectiveVersions([v1, v2], "2022-01-01").matches.map((r) => r.record_id), ["syn-rec-v2"]);
  assert.deepEqual(filterEffectiveVersions([v1, v2], "2020-01-01").matches.map((r) => r.record_id), ["syn-rec-v1"]);
  const r = await ENGINES["01-legal-retrieval"].run(syntheticCase({ knowledge_context: { fixed_knowledge_base: [v1, v2], as_of_date: "2022-01-01" } }), ctx());
  assert.equal(r.output.version_tracking.sources[0].applicable_record_id, "syn-rec-v2");
  assert.equal(r.output.version_tracking.sources[0].interval, "[effective_from, effective_to)");
  const r2 = await ENGINES["01-legal-retrieval"].run(syntheticCase({ knowledge_context: { fixed_knowledge_base: [v1, v2], as_of_date: "2021-12-31" } }), ctx());
  assert.equal(r2.output.version_tracking.sources[0].applicable_record_id, "syn-rec-v1");
});

const PII_SAMPLES = [
  ["national_id", "當事人證號 A123456789 請查"],
  ["phone", "請打 0912-345-678"],
  ["phone", "市話 02-2345-6789"],
  ["email", "寄到 someone@example.com"],
  ["address", "住在台北市大安區和平東路二段100號"],
  ["bank_account", "匯款帳號 012-345-678901"],
  ["case_number", "113年度訴字第1234號"],
  ["case_number", "112年偵字第567號"],
];

test("[contract] sanitizePublicQuery：身分證、電話、email、地址、帳號、案號、當事人姓名都會被偵測並遮蔽", () => {
  for (const [type, q] of PII_SAMPLES) {
    const s = sanitizePublicQuery(q, {});
    assert.equal(s.detected, true, q);
    assert.ok(s.detected_types.includes(type), q + " → " + s.detected_types);
    assert.ok(s.sanitized.includes(MASK[type]), q + " → " + s.sanitized);
  }
  const n = sanitizePublicQuery("王小明 與 陳大文 的契約糾紛", { parties: [{ name: "王小明" }, "陳大文"] });
  assert.ok(!n.sanitized.includes("王小明") && !n.sanitized.includes("陳大文"));
  assert.equal(sanitizePublicQuery("民法契約解除的要件", {}).detected, false);
});

test("[contract] 即時檢索：預設阻擋模式在呼叫 provider 之前擋下含敏感資料的查詢", async () => {
  let calls = 0;
  const live = { search: async () => { calls += 1; return { results: [] }; } };
  const d = createKnowledgeDispatcher({ liveResearchProvider: live }, { allowExternalCall: true });
  for (const [, q] of PII_SAMPLES) {
    const r = await d.dispatchLiveResearch(q, {});
    assert.equal(r.status, "REJECTED", q);
    assert.equal(r.provider_called, false);
  }
  const named = await d.dispatchLiveResearch("王小明 的案件", { party_names: ["王小明"] });
  assert.equal(named.status, "REJECTED");
  assert.equal(calls, 0, "敏感查詢不得送達 provider");
});

test("[contract] 即時檢索：mask 模式只送出遮蔽後的查詢；未同意外部呼叫時不呼叫 provider", async () => {
  const seen = [];
  const live = { search: async (req) => { seen.push(req.query); return { results: [{ title: "合成結果" }] }; } };
  const d = createKnowledgeDispatcher({ liveResearchProvider: live }, { allowExternalCall: true, liveQueryPolicy: "mask" });
  const r = await d.dispatchLiveResearch("113年度訴字第1234號 王小明 0912-345-678 契約", { party_names: ["王小明"] });
  assert.equal(r.provider_called, true);
  assert.equal(seen.length, 1);
  assert.equal(detectSensitive(seen[0], { party_names: ["王小明"] }).detected, false, "送出的查詢不得含敏感資料");
  const d2 = createKnowledgeDispatcher({ liveResearchProvider: live }, { liveQueryPolicy: "mask" });
  const r2 = await d2.dispatchLiveResearch("契約解除", {});
  assert.equal(r2.reason, "EXTERNAL_CALL_NOT_ALLOWED");
  assert.equal(seen.length, 1);
});

test("[contract] 三層調度器：未注入 provider 時 0 次呼叫，標記 PENDING / STRUCTURAL_OFFLINE", async () => {
  const d = createKnowledgeDispatcher();
  const r = await d.dispatchAll({ case_id: "case-A", live_query: "契約" });
  for (const k of ["fixed_knowledge_base", "live_web_search", "case_memory"]) {
    assert.equal(r[k].status, "PENDING", k);
    assert.equal(r[k].provider_called, false, k);
    assert.equal(r[k].execution_status, "STRUCTURAL_OFFLINE", k);
  }
  assert.deepEqual(r.provider_calls, { fixed_knowledge_base: 0, live_web_search: 0, case_memory: 0 });
});

test("[contract] 固定知識庫 provider：半開區間篩選與 20 欄位檢查；案件記憶跨案件拒絕", async () => {
  const v1 = fullRecord();
  const v2 = fullRecord({ record_id: "syn-rec-v2", effective_from: "2022-01-01", effective_to: null });
  const { citation, ...bad } = fullRecord({ record_id: "syn-bad" });
  let fixedCalls = 0;
  const providers = {
    fixedKnowledgeProvider: { queryFixed: async () => { fixedCalls += 1; return { records: [v1, v2, bad] }; } },
    caseMemoryProvider: { loadCaseMemory: async () => ({ records: [
      { layer: "CASE_MEMORY", case_id: "case-A", item: "A" },
      { layer: "CASE_MEMORY", case_id: "case-B", item: "B" },
    ] }) },
  };
  const blocked = createKnowledgeDispatcher(providers);
  assert.equal((await blocked.dispatchFixedKnowledge({ target_date: "2022-01-01" })).reason, "EXTERNAL_CALL_NOT_ALLOWED");
  assert.equal(fixedCalls, 0);
  const d = createKnowledgeDispatcher(providers, { allowExternalCall: true });
  const f = await d.dispatchFixedKnowledge({ target_date: "2022-01-01" });
  assert.deepEqual(f.records.map((r) => r.record_id), ["syn-rec-v2"]);
  assert.equal(f.field_conformance.find((c) => c.record_id === "syn-bad").conformant, false);
  assert.equal(f.reason, "STANDARD_FIELDS_NONCONFORMANT");
  const start = await d.dispatchFixedKnowledge({ target_date: "2020-01-01" });
  assert.deepEqual(start.records.map((r) => r.record_id), ["syn-rec-v1", "syn-bad"]);
  const m = await d.dispatchCaseMemory("case-A");
  assert.equal(m.status, "REJECTED");
  assert.equal(m.reason, "CROSS_CASE_DATA_LEAK");
  assert.equal(m.records.length, 0);
  assert.equal((await d.dispatchCaseMemory("")).reason, "CASE_ID_REQUIRED");
});

test("[contract] Master Brain 使用注入的調度器，並把固定知識庫紀錄交給引擎", async () => {
  const rec = fullRecord({ effective_from: "2020-01-01", effective_to: null, verification_status: "VERIFIED", license_status: "PUBLIC_DOMAIN", source_type: "statute", verification_status_engine: undefined });
  const d = createKnowledgeDispatcher({ fixedKnowledgeProvider: { queryFixed: async () => ({ records: [rec] }) } }, { allowExternalCall: true });
  const m = await runMasterBrain({ case: syntheticCase({ key_dates: { event_date: "2021-01-01" } }) }, { ...ctx(), knowledgeDispatcher: d });
  assert.equal(m.ok, true, JSON.stringify(m.error));
  assert.equal(m.knowledge_dispatch_result.fixed_knowledge_base.records.length, 1);
  const e01 = m.engine_results.find((r) => r.engine_id === "01-legal-retrieval");
  assert.equal(e01.legal_sources[0].record_id, "syn-rec-v1");
});

test("[contract] 免費層轉接 groq_free / gemini_free：預設不呼叫、缺 transport、限流、額度耗盡時安全退回", async () => {
  assert.deepEqual(Object.keys(FREE_TIER_PROVIDERS), ["groq_free", "gemini_free"]);
  assert.throws(() => new FreeTierProviderAdapter({ provider: "grok" }), (e) => e.code === "INVALID_INPUT");
  let calls = 0;
  const ok = async () => { calls += 1; return { text: "synthetic" }; };
  const noOptIn = new FreeTierProviderAdapter({ provider: "groq_free", transport: ok });
  const r0 = await noOptIn.generate({ prompt: "x" });
  assert.equal(r0.reason, "EXTERNAL_CALL_NOT_ALLOWED");
  assert.equal(r0.execution_status, "STRUCTURAL_OFFLINE");
  assert.equal(r0.ai_reasoning_performed, false);
  assert.equal(calls, 0);
  const missing = await new FreeTierProviderAdapter({ provider: "gemini_free", allowExternalCall: true }).generate({});
  assert.equal(missing.reason, "TRANSPORT_MISSING");
  assert.equal(missing.model_execution_status, "MODEL_UNAVAILABLE");
  assert.equal(missing.execution_status, "RULE_ONLY");
  const limited = await new FreeTierProviderAdapter({ provider: "groq_free", allowExternalCall: true, transport: async () => ({ status: 429 }) }).generate({});
  assert.equal(limited.error_code, "FREE_QUOTA_EXHAUSTED");
  assert.equal(limited.execution_status, "RULE_ONLY");
  const quota = await new FreeTierProviderAdapter({ provider: "gemini_free", allowExternalCall: true, fallback: "STRUCTURAL_OFFLINE", transport: async () => { throw new Error("quota exceeded"); } }).generate({});
  assert.equal(quota.reason, "FREE_QUOTA_EXHAUSTED");
  assert.equal(quota.execution_status, "STRUCTURAL_OFFLINE");
  assert.equal(quota.paid_fallback_attempted, false);
  const good = await new FreeTierProviderAdapter({ provider: "groq_free", allowExternalCall: true, transport: ok }).generate({ prompt: "x" });
  assert.equal(good.execution_status, "MODEL_AVAILABLE");
  assert.equal(calls, 1);
  const off = await new FreeModelAdapter().generate({});
  assert.equal(off.execution_status, "STRUCTURAL_OFFLINE");
  assert.equal(off.ai_reasoning_performed, false);
});

test("[contract] 引擎 11：5 種臺灣文件模板皆可產生，章節齊全，且保留人工覆核與非律師聲明", async () => {
  assert.deepEqual([...TW_DOCUMENT_TEMPLATE_IDS], ["civil_complaint", "answer_brief", "legal_attest_letter", "attorney_demand_letter", "settlement_agreement"]);
  const expected = {
    civil_complaint: ["當事人", "訴之聲明", "事實及理由", "證據清單", "法條引用", "此致法院", "具狀人與覆核欄"],
    answer_brief: ["案號/股別", "答辯聲明", "對事實之認否", "法律抗辯", "證據清單", "法條引用"],
    legal_attest_letter: ["寄件人/收件人/副本", "主旨", "事實經過", "催告/通知事項", "期限計算依據", "聲明"],
    attorney_demand_letter: ["標註", "受文者", "主旨", "事實與法理", "請求事項", "法條引用"],
    settlement_agreement: ["立和解書人", "和解緣由", "和解條件與給付方式", "拋棄其餘請求條款", "違約/管轄條款", "簽署欄"],
  };
  for (const id of TW_DOCUMENT_TEMPLATE_IDS) {
    const r = await ENGINES["11-legal-documents"].run(syntheticCase({ requested_document_type: id }), ctx());
    assert.equal(r.error, undefined, JSON.stringify(r.error));
    const doc = r.output.document;
    assert.equal(doc.template_id, id);
    const heads = doc.sections.map((s) => s.heading);
    for (const h of expected[id]) assert.ok(heads.includes(h), id + " 缺少章節 " + h);
    assert.ok(doc.sections.some((s) => s.heading === "對當事人不利事項" && s.content.includes("遲延給付租金")));
    assert.equal(doc.requires_human_review, true);
    assert.match(doc.not_licensed_attorney_disclaimer, /不得冒充持牌律師/);
    assert.ok(doc.source_citations.length >= 1);
    if (id === "attorney_demand_letter") {
      assert.equal(doc.attorney_letter_notice, ATTORNEY_DEMAND_LETTER_NOTICE);
      assert.equal(ATTORNEY_DEMAND_LETTER_NOTICE, "AI 輔助草稿，非持牌律師出具，須由執業律師覆核簽署後始得寄發");
      assert.ok(doc.sections.find((s) => s.heading === "標註").content.includes(ATTORNEY_DEMAND_LETTER_NOTICE));
    }
  }
});

test("[pending Bot 02] 引擎 11：逐筆五面向檢查；缺欄位降級，雜湊／版本／事實矛盾為 REJECTED", async () => {
  const base = { source_id: "s1", source_type: "statute", title: "合成法規", citation: "合成引用", source_url: "https://example.invalid/a", sha256: "b".repeat(64), content_sha256: "b".repeat(64), verification_status: "VERIFIED_LOCAL_DATASET", version_label: "v1", effective_from: "2020-01-01", effective_to: null, fact_ids: ["f1"] };
  const run = async (src, extra = {}) => (await ENGINES["11-legal-documents"].run(syntheticCase({ legal_sources: [src], key_dates: { event_date: "2021-06-01" }, ...extra }), ctx())).output;
  const good = await run(base);
  const item = good.citation_consistency_check.items[0];
  for (const d of ["citation", "case_number", "source_url", "version", "content_sha256", "fact_alignment"]) assert.ok(d in item.dimensions, d);
  assert.equal(item.item_verification_status, "REQUIRES REVIEW");
  assert.equal(good.document.verification_status, good.citation_consistency_check.overall_status);

  const noHash = await run({ ...base, sha256: null, content_sha256: null, verification_status: "NOT VERIFIED" });
  assert.equal(noHash.citation_consistency_check.items[0].dimensions.content_sha256.status, "NOT VERIFIED");

  const badHash = await run({ ...base, content_sha256: "c".repeat(64) });
  assert.equal(badHash.citation_consistency_check.items[0].item_verification_status, "REJECTED");
  assert.equal(badHash.document.verification_status, "REJECTED");

  const badVer = await run({ ...base, effective_to: "2021-06-01" });
  assert.equal(badVer.citation_consistency_check.items[0].dimensions.version.status, "REJECTED", "結束日當天不在半開區間內");
  const startVer = await run({ ...base, effective_from: "2021-06-01" });
  assert.equal(startVer.citation_consistency_check.items[0].dimensions.version.status, "REQUIRES REVIEW", "起始日當天在半開區間內");

  const badFact = await run({ ...base, fact_ids: ["no-such-fact"] });
  assert.equal(badFact.citation_consistency_check.items[0].dimensions.fact_alignment.status, "REJECTED");
  const contra = await run({ ...base, fact_alignment: "contradicted" });
  assert.equal(contra.citation_consistency_check.items[0].dimensions.fact_alignment.status, "REJECTED");

  const judgment = await run({ source_id: "j1", source_type: "judgment", title: "合成判決", verification_status: "NOT VERIFIED" });
  assert.equal(judgment.citation_consistency_check.items[0].dimensions.case_number.status, "NOT VERIFIED");
  assert.equal(judgment.document.source_citations[0].verification_status, "REQUIRES_VERIFIED_CITATION");
});
