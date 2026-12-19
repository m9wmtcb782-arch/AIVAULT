// 藍圖對齊測試：PR #157 三層知識契約、20 個標準欄位、第 10 章 5 種查證狀態、第 13 章 5 種執行狀態，
// 以及 04 / 08 / 09 / 11 引擎硬性規則。
//  [contract] 驗證程式契約與規則。
//  [pending Bot 02] 真實法規／判決資料尚未串接，法律內容正確性不在本測試範圍。
import test from "node:test";
import assert from "node:assert/strict";
import {
  DATA_LAYERS,
  KNOWLEDGE_LAYERS,
  STANDARD_FIELDS_20,
  VERIFICATION_STATUSES,
  EXECUTION_STATUSES,
  toBlueprintVerification,
} from "../../modules/ai-lawyer/reasoning/core/blueprint-contract.mjs";
import { assertNotImpersonatingAI, STRUCTURAL_OFFLINE_NOTICE } from "../../modules/ai-lawyer/reasoning/core/execution-status.mjs";
import { FreeModelAdapter } from "../../modules/ai-lawyer/reasoning/core/free-model-adapter.mjs";
import { validateEngineResult } from "../../modules/ai-lawyer/reasoning/core/validator.mjs";
import { ENGINES, ENGINE_IDS } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { citationConsistencyCheck } from "../../modules/ai-lawyer/reasoning/engines/11-legal-documents.mjs";
import { toEngineCitation } from "../../modules/ai-lawyer/data-layer/core/legal-data-contract.mjs";
import { syntheticCase, ctx, exhaustedAdapter } from "./helpers.mjs";

test("[contract] 三層知識架構對齊 PR #157 DATA_LAYERS", () => {
  assert.deepEqual(KNOWLEDGE_LAYERS, {
    fixed_knowledge_base: "FIXED_LEGAL_KNOWLEDGE",
    live_web_search: "LIVE_RESEARCH",
    case_memory: "CASE_MEMORY",
  });
  assert.deepEqual(Object.values(KNOWLEDGE_LAYERS).sort(), Object.values(DATA_LAYERS).sort());
});

test("[contract] 20 個標準欄位：恰為 20 個且不重複，包含 PR #157 契約的全部欄位", () => {
  assert.equal(STANDARD_FIELDS_20.length, 20);
  assert.equal(new Set(STANDARD_FIELDS_20).size, 20);
  // 整合階段：對齊 Bot 01 權威契約 legal-version.schema.json 的 20 欄（順序一致）
  assert.deepEqual([...STANDARD_FIELDS_20], [
    "record_id", "source_id", "jurisdiction", "document_type", "title",
    "citation", "source_url", "published_at", "retrieved_at", "effective_from",
    "effective_to", "version_label", "license_status", "verification_status",
    "content_sha256", "ingestion_status", "verified_at", "verified_by",
    "created_at", "updated_at",
  ]);
  for (const f of ["layer", "case_id", "issuing_authority", "ingestion_allowed", "excerpt"]) {
    assert.ok(!STANDARD_FIELDS_20.includes(f), f + " 不屬於第四章 20 欄");
  }
});

test("[contract] 第 10 章 5 種查證狀態，且來源狀態對應不會把未驗證資料升級為 CONFIRMED", () => {
  assert.deepEqual([...VERIFICATION_STATUSES], ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);
  assert.equal(toBlueprintVerification("pending_data_integration"), "PENDING");
  assert.equal(toBlueprintVerification("REQUIRES_VERIFIED_CITATION"), "REQUIRES REVIEW");
  assert.equal(toBlueprintVerification("NOT VERIFIED"), "NOT VERIFIED");
  assert.equal(toBlueprintVerification("REJECTED"), "REJECTED");
  assert.equal(toBlueprintVerification("VERIFIED_LOCAL_DATASET"), "REQUIRES REVIEW");
  assert.equal(toBlueprintVerification("VERIFIED_LOCAL_DATASET", { human_confirmed: true }), "CONFIRMED");
  assert.equal(toBlueprintVerification("something-unknown"), "NOT VERIFIED");
});

test("[pending Bot 02] PR #157 toEngineCitation 產生的引用可被引擎接受並附藍圖查證狀態", async () => {
  const rec = {
    record_id: "synthetic-rec-v1", source_id: "SYNTHETIC-SOURCE", layer: DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE, jurisdiction: "TW",
    document_type: "statute", title: "合成法規紀錄（非真實法規）", source_url: "https://example.invalid/law",
    retrieved_at: "2026-12-19T10:00:00+08:00", version_label: "v1", effective_from: "2020-01-01", effective_to: null,
    license_status: "PUBLIC_DOMAIN", verification_status: "VERIFIED", content_sha256: "a".repeat(64),
  };
  const cit = toEngineCitation(rec);
  const r = await ENGINES["01-legal-retrieval"].run(syntheticCase({ legal_sources: [cit] }), ctx());
  assert.equal(r.error, undefined, JSON.stringify(r.error));
  assert.equal(r.legal_sources[0].record_id, "synthetic-rec-v1");
  assert.equal(r.legal_sources[0].verification_status, "VERIFIED_LOCAL_DATASET");
  assert.equal(r.legal_sources[0].blueprint_verification_status, "REQUIRES REVIEW");
});

test("[contract] 第 13 章 5 種執行狀態", () => {
  assert.deepEqual([...EXECUTION_STATUSES], ["MODEL_AVAILABLE", "MODEL_UNAVAILABLE", "RULE_ONLY", "STRUCTURAL_OFFLINE", "REQUIRES_REVIEW"]);
});

test("[contract] STRUCTURAL_OFFLINE 不得冒充 AI 推理：所有引擎標示 ai_reasoning_performed=false 並附說明", async () => {
  for (const id of ENGINE_IDS) {
    const r = await ENGINES[id].run(syntheticCase(), ctx());
    assert.equal(r.execution_status, "STRUCTURAL_OFFLINE", id);
    assert.equal(r.ai_reasoning_performed, false, id);
    assert.equal(r.execution_notice, STRUCTURAL_OFFLINE_NOTICE);
    assert.ok(VERIFICATION_STATUSES.includes(r.verification_status), id);
  }
  assert.throws(() => assertNotImpersonatingAI({ execution_status: "STRUCTURAL_OFFLINE", ai_reasoning_performed: true }));
  assert.throws(() => assertNotImpersonatingAI({ execution_status: "MADE_UP" }));
  const v = await validateEngineResult({ ...(await ENGINES["03-fact-investigation"].run(syntheticCase(), ctx())), ai_reasoning_performed: true });
  assert.equal(v.ok, false);
});

test("[contract] 免費模型轉接回報執行狀態：離線 STRUCTURAL_OFFLINE、成功 MODEL_AVAILABLE、空回應 RULE_ONLY、額度耗盡 MODEL_UNAVAILABLE", async () => {
  const off = await new FreeModelAdapter().generate({});
  assert.equal(off.execution_status, "STRUCTURAL_OFFLINE");
  const ok = await new FreeModelAdapter({ mode: "FREE_MODEL_LIVE", invokeFree: async () => ({ text: "synthetic" }) }).generate({});
  assert.equal(ok.execution_status, "MODEL_AVAILABLE");
  const empty = await new FreeModelAdapter({ mode: "FREE_MODEL_LIVE", invokeFree: async () => ({ text: "" }) }).generate({});
  assert.equal(empty.execution_status, "RULE_ONLY");
  const { adapter } = exhaustedAdapter();
  await assert.rejects(() => adapter.generate({}), (e) => e.code === "FREE_QUOTA_EXHAUSTED" && e.details.execution_status === "MODEL_UNAVAILABLE");
  const r = await ENGINES["04-evidence-analysis"].run(syntheticCase(), { ...ctx(), modelAdapter: adapter });
  assert.equal(r.execution_status, "MODEL_UNAVAILABLE");
  assert.equal(r.ai_reasoning_performed, false);
});

test("[contract] 引擎 01：版本追蹤使用 PR #157 版本選擇；日期不明或版本衝突時不自動選法", async () => {
  const v1 = { record_id: "s-v1", source_id: "S", layer: "FIXED_LEGAL_KNOWLEDGE", effective_from: "2020-01-01", effective_to: "2022-01-01", version_label: "v1" };
  const v2 = { record_id: "s-v2", source_id: "S", layer: "FIXED_LEGAL_KNOWLEDGE", effective_from: "2022-01-01", effective_to: null, version_label: "v2" };
  const r = await ENGINES["01-legal-retrieval"].run(syntheticCase({ knowledge_context: { fixed_knowledge_base: [v1, v2], as_of_date: "2021-06-01" } }), ctx());
  assert.equal(r.output.version_tracking.sources[0].applicable_record_id, "s-v1");
  const overlap = { ...v2, record_id: "s-v3", effective_from: "2021-01-01" };
  const r2 = await ENGINES["01-legal-retrieval"].run(syntheticCase({ knowledge_context: { fixed_knowledge_base: [v1, overlap], as_of_date: "2021-06-01" } }), ctx());
  assert.equal(r2.output.version_tracking.sources[0].selection_status, "REQUIRES REVIEW");
  assert.equal(r2.output.version_tracking.sources[0].applicable_record_id, null);
  const none = await ENGINES["01-legal-retrieval"].run(syntheticCase(), ctx());
  assert.equal(none.output.version_tracking.status, "PENDING_BOT02_DATA");
});

test("[contract] 引擎 03：產生訪談追問", async () => {
  const r = await ENGINES["03-fact-investigation"].run(syntheticCase(), ctx());
  assert.ok(Array.isArray(r.output.interview_questions));
  assert.ok(r.output.interview_questions.some((q) => q.question_id === "iq-event-date"));
});

test("[contract] 引擎 04 硬性規則：文件存在不等於內容真實或具證明力", async () => {
  const r = await ENGINES["04-evidence-analysis"].run(syntheticCase(), ctx());
  assert.equal(r.output.document_existence_does_not_prove_authenticity, true);
  for (const e of r.output.evidence_items) {
    assert.equal(e.authenticity_verified, false);
    assert.equal(e.probative_value_verified, false);
    assert.notEqual(e.verification_status, "CONFIRMED");
  }
  assert.ok(r.output.unverified_authenticity_or_probative_ids.includes("e1"));
  const claimed = await ENGINES["04-evidence-analysis"].run(syntheticCase({ evidence: [{ id: "x1", description: "合成文件", authenticity_status: "verified", probative_value_status: "assessed" }] }), ctx());
  assert.equal(claimed.output.evidence_items[0].verification_status, "REQUIRES REVIEW", "即使呼叫端聲稱已驗證，仍須人工覆核");
});

test("[contract] 引擎 08 硬性規則：不得宣稱確定預測法官裁判", async () => {
  const r = await ENGINES["08-court-perspective"].run(syntheticCase(), ctx());
  assert.equal(r.output.no_deterministic_ruling_prediction, true);
  assert.equal(r.output.ruling_prediction, null);
  assert.match(r.output.prediction_notice, /不能確定預測/);
  for (const p of r.output.predicted_issues) {
    assert.equal(p.framing, "ISSUE_FOCUSED_POSSIBILITY");
    assert.equal(p.likelihood_label, "UNCERTAIN");
  }
  assert.equal("win_probability" in r.output, false);
});

test("[contract] 引擎 09 硬性規則：期限／時效計算必附 calculation_basis 與 pending_verification_conditions", async () => {
  const r = await ENGINES["09-procedure-limitation-risk"].run(syntheticCase(), ctx());
  assert.ok(r.output.deadline_calculations.length > 0);
  const r2 = await ENGINES["09-procedure-limitation-risk"].run(syntheticCase({
    procedural_deadlines: [
      { id: "d1", label: "合成期限", kind: "procedural_deadline", start_date: "2026-01-01", period_days: 20 },
      { id: "d2", label: "合成時效", kind: "limitation" },
    ],
  }), ctx());
  const all = [...r.output.deadline_calculations, ...r2.output.deadline_calculations];
  for (const c of all) {
    assert.ok(c.calculation_basis && typeof c.calculation_basis === "object", c.deadline_id);
    assert.ok(Array.isArray(c.pending_verification_conditions) && c.pending_verification_conditions.length > 0, c.deadline_id);
  }
  const d1 = r2.output.deadline_calculations.find((c) => c.deadline_id === "d1");
  assert.equal(d1.computed_end_date, "2026-01-21");
  assert.equal(d1.calculation_status, "COMPUTED_FROM_UNVERIFIED_BASIS");
  const d2 = r2.output.deadline_calculations.find((c) => c.deadline_id === "d2");
  assert.equal(d2.computed_end_date, null, "沒有期間長度時不推定天數");
});

test("[pending Bot 02] 引擎 11 硬性規則：執行引用一致性檢查，未驗證項目標記且不自動 CONFIRMED", async () => {
  const r = await ENGINES["11-legal-documents"].run(syntheticCase(), ctx());
  const cc = r.output.citation_consistency_check;
  assert.equal(cc.performed, true);
  for (const d of ["statute", "case_number", "url", "statute_version", "case_facts"]) assert.ok(cc.dimensions_checked.includes(d), d);
  assert.equal(cc.summary.CONFIRMED, 0);
  assert.equal(r.output.document.requires_human_review, true);
  assert.match(r.output.document.not_licensed_attorney_disclaimer, /不得冒充持牌律師/);

  const sources = [
    { source_id: "law-1", source_type: "statute", title: "合成法規", citation: "合成引用", source_url: "https://example.invalid/a", sha256: "b".repeat(64), verification_status: "VERIFIED_LOCAL_DATASET", effective_from: "2020-01-01", effective_to: "2022-01-01" },
    { source_id: "jd-1", source_type: "judgment", title: "合成判決", source_url: "http://example.invalid/b", verification_status: "NOT VERIFIED" },
  ];
  const res = await ENGINES["11-legal-documents"].run(syntheticCase({ legal_sources: sources, key_dates: { event_date: "2023-05-01" } }), ctx());
  const checks = res.output.citation_consistency_check.checks;
  assert.equal(checks.find((c) => c.source_id === "law-1" && c.dimension === "statute_version").status, "REJECTED", "事件日期不在版本期間內");
  assert.equal(checks.find((c) => c.source_id === "jd-1" && c.dimension === "case_number").status, "NOT VERIFIED");
  assert.equal(checks.find((c) => c.source_id === "jd-1" && c.dimension === "url").status, "NOT VERIFIED");
  assert.equal(res.output.citation_consistency_check.overall_status, "REJECTED");
  assert.equal(citationConsistencyCheck([], {}).performed, true);
});

test("[contract] 引擎 12：最終覆核清單與不利事實摘要", async () => {
  const r = await ENGINES["12-integrated-strategy-review"].run(syntheticCase(), ctx());
  assert.ok(r.output.review_checklist.length > 0);
  assert.ok(r.output.adverse_facts_summary.some((a) => a.adverse_id === "adv-f2"));
  assert.equal(r.output.integrated_strategy.guarantee, null);
});
