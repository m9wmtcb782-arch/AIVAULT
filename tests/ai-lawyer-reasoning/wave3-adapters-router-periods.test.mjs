// Wave 3 單元測試：資料層狀態轉接、零網路 Router Handler、臺灣法定期間規則計算。
// 所有資料皆為合成測試資料（example.invalid 網址），不是真實案件、法條或判決。
import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeIngestionStatus,
  normalizeVerificationStatus,
  toEngineCitationCompat,
  adaptDataLayerRecordsToLegalSources,
} from "../../modules/ai-lawyer/data-layer/core/status-adapter.mjs";
import { toEngineCitation } from "../../modules/ai-lawyer/data-layer/core/legal-data-contract.mjs";
import {
  runMasterBrain,
  handleLegalRouterRequest,
  resolveRouterRoute,
  ROUTER_ROUTES,
  calculateStatutoryPeriod,
  TW_STATUTORY_PERIOD_RULE_IDS,
  REQUIRED_PENDING_CONDITIONS,
  ENGINES,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { NOW, exhaustedAdapter } from "./helpers.mjs";

export function bot02Record(overrides = {}) {
  return {
    record_id: "b02-rec-001",
    source_id: "B02-SRC",
    jurisdiction: "TW",
    document_type: "statute",
    title: "Bot 02 合成法規紀錄（非真實法規）",
    citation: null,
    source_url: "https://example.invalid/b02",
    published_at: "2020-01-01",
    retrieved_at: "2026-12-19T10:00:00+08:00",
    effective_from: "2020-01-01",
    effective_to: null,
    version_label: "v1",
    license_status: "PUBLIC_DOMAIN",
    verification_status: "NOT VERIFIED",
    content_sha256: "a".repeat(64),
    ingestion_status: "ingested",
    verified_at: null,
    verified_by: null,
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

const baseCase = (extra = {}) => ({
  case_id: "wave3-synthetic-001",
  jurisdiction: "TW",
  client_role: "plaintiff",
  case_summary: "【結構測試用合成資料，非真實案件】承租人主張押金未返還。",
  facts: [
    { id: "f1", statement: "雙方簽有租賃契約（合成）", favors: "client" },
    { id: "f2", statement: "承租人曾遲延給付租金（合成）", favors: "opponent", disputed: true },
  ],
  claims: [{ id: "c1", statement: "請求返還押金（合成）" }],
  evidence: [{ id: "e1", description: "租賃契約影本（合成）", supports: "client", supports_claims: ["c1"] }],
  ...extra,
});

test("[contract] normalizeIngestionStatus：Bot 02 小寫與 Bot 01/04 大寫都轉成大寫標準值，不丟錯", () => {
  const cases = {
    pending: "PENDING", ingested: "INGESTED", skipped_duplicate: "SKIPPED_DUPLICATE", halted_conflict: "HALTED_VERSION_CONFLICT",
    failed: "FAILED", quarantined: "QUARANTINED",
    PENDING: "PENDING", INGESTED: "INGESTED", SKIPPED_DUPLICATE: "SKIPPED_DUPLICATE", HALTED_VERSION_CONFLICT: "HALTED_VERSION_CONFLICT", REJECTED: "REJECTED",
    rejected: "REJECTED", " halted_conflict ": "HALTED_VERSION_CONFLICT",
  };
  for (const [input, want] of Object.entries(cases)) {
    const r = normalizeIngestionStatus(input);
    assert.equal(r.ingestion_status, want, input);
    assert.equal(r.recognized, true, input);
  }
  for (const bad of [null, undefined, "", "weird", 42, {}]) {
    const r = normalizeIngestionStatus(bad);
    assert.equal(r.ingestion_status, "PENDING");
    assert.equal(r.recognized, false);
  }
});

test("[contract] normalizeVerificationStatus：第十章 5 種狀態與舊詞彙都可對應", () => {
  for (const s of ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]) assert.equal(normalizeVerificationStatus(s).verification_status, s);
  assert.equal(normalizeVerificationStatus("VERIFIED").verification_status, "CONFIRMED");
  assert.equal(normalizeVerificationStatus("NOT_VERIFIED").verification_status, "NOT VERIFIED");
  assert.equal(normalizeVerificationStatus("REQUIRES_REVIEW").verification_status, "REQUIRES REVIEW");
  assert.equal(normalizeVerificationStatus("pending_data_integration").verification_status, "PENDING");
  assert.equal(normalizeVerificationStatus("???").verification_status, "NOT VERIFIED");
});

test("[contract] toEngineCitation：PR #157 舊格式輸出不變；Bot 02 20 欄紀錄與 5 種第十章狀態都可轉接", () => {
  const legacy = { record_id: "l1", source_id: "L", layer: "FIXED_LEGAL_KNOWLEDGE", jurisdiction: "TW", document_type: "statute", title: "合成", source_url: "https://example.invalid/l", retrieved_at: "2026-12-19T10:00:00+08:00", version_label: "v1", effective_from: "2020-01-01", license_status: "PUBLIC_DOMAIN", verification_status: "VERIFIED", content_sha256: "b".repeat(64) };
  assert.equal(toEngineCitation(legacy).verification_status, "VERIFIED_LOCAL_DATASET");
  const engineStatuses = ["VERIFIED_LOCAL_DATASET", "NOT VERIFIED", "pending_data_integration", "REQUIRES_VERIFIED_CITATION"];
  for (const vs of ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]) {
    for (const ing of ["ingested", "halted_conflict", "SKIPPED_DUPLICATE"]) {
      const c = toEngineCitation(bot02Record({ verification_status: vs, ingestion_status: ing }));
      assert.ok(engineStatuses.includes(c.verification_status), vs + "/" + ing + " → " + c.verification_status);
      assert.equal(c.source_type, "statute");
      assert.equal(c.blueprint_verification_status === "REQUIRES REVIEW" || c.blueprint_verification_status === vs, true);
    }
  }
  assert.equal(toEngineCitation(bot02Record({ verification_status: "CONFIRMED" })).verification_status, "VERIFIED_LOCAL_DATASET");
  assert.equal(toEngineCitation(bot02Record({ verification_status: "CONFIRMED", license_status: "RESTRICTED" })).verification_status, "REQUIRES_VERIFIED_CITATION");
  assert.equal(toEngineCitation(bot02Record({ verification_status: "REJECTED" })).blueprint_verification_status, "REJECTED");
  assert.equal(toEngineCitationCompat(bot02Record({ content_sha256: null })).content_sha256, null);
  assert.equal(adaptDataLayerRecordsToLegalSources([bot02Record(), null]).length, 1);
});

test("[contract] Bot 02 20 欄紀錄（小寫 ingestion_status × 5 種查證狀態）直接作為 Master Brain legal_sources 可通過驗證", async () => {
  for (const vs of ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]) {
    for (const ing of ["pending", "ingested", "skipped_duplicate", "halted_conflict", "failed", "quarantined"]) {
      const m = await runMasterBrain({ case: baseCase({ legal_sources: [bot02Record({ verification_status: vs, ingestion_status: ing })] }) }, { now: NOW });
      assert.equal(m.ok, true, vs + "/" + ing + " " + JSON.stringify(m.error));
      assert.equal(m.engines_orchestrated.length, 12);
      const src = m.data_citations.find((s) => s.source_id === "B02-SRC");
      assert.ok(src, "來源應出現在 data_citations");
      if (vs !== "CONFIRMED" || ing === "halted_conflict" || ing === "quarantined") assert.notEqual(src.verification_status, "VERIFIED_LOCAL_DATASET", vs + "/" + ing);
    }
  }
});

// ---------- Router ----------
const COMMON_RESPONSE_FIELDS = ["ok", "route", "jurisdiction", "data", "sources", "verification_status", "execution_status", "requires_human_review", "ai_disclosure", "generated_at"];
const EXEC_STATES = ["MODEL_AVAILABLE", "MODEL_UNAVAILABLE", "RULE_ONLY", "STRUCTURAL_OFFLINE", "REQUIRES_REVIEW"];

/** 模擬 Bot 04 multiplexer 用戶端送出的請求：POST /functions/v1/legal-research?route=<route>，body 帶 route。 */
function bot04MultiplexerRequest(route, payload, placement = "query+body") {
  const params = new URLSearchParams();
  if (placement !== "body") params.set("route", route);
  const qs = params.toString();
  const body = placement !== "query" ? { route, ...payload } : payload;
  return { method: "POST", url: "/functions/v1/legal-research" + (qs ? "?" + qs : ""), body };
}

const ROUTE_PAYLOADS = {
  intake: { case_id: null, message: "我是房客，租約到期房東不退押金（合成）", channel: "text", lawyer_id: null, locale: "zh-TW", context: null, consent: null },
  "case-analysis": { case: baseCase() },
  evidence: { case_id: "wave3-synthetic-001", documents: [{ id: "d1", name: "租約.pdf（合成）" }], pages: [{ page_number: 1, text: "租賃契約第一頁（合成）" }] },
  "opponent-analysis": { case: baseCase({ opponent_arguments: ["押金已抵扣欠租（合成）"] }) },
  strategy: { case: baseCase() },
  documents: { case: baseCase({ requested_document_type: "civil_complaint" }) },
};

test("[contract] Router：6 條推理路由與 Bot 04 11 條路由中的 route 名稱、路徑一致", () => {
  assert.deepEqual(Object.keys(ROUTER_ROUTES), ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents"]);
  for (const [k, v] of Object.entries(ROUTER_ROUTES)) assert.equal(v.path, "/api/legal/" + k);
});

for (const route of Object.keys(ROUTE_PAYLOADS)) {
  test("[contract] Router " + route + "：Bot 04 multiplexer 三種 route 放置方式與路徑別名都逐欄回傳共同回應", async () => {
    const variants = [
      bot04MultiplexerRequest(route, ROUTE_PAYLOADS[route], "query+body"),
      bot04MultiplexerRequest(route, ROUTE_PAYLOADS[route], "query"),
      bot04MultiplexerRequest(route, ROUTE_PAYLOADS[route], "body"),
      { method: "POST", route, body: ROUTE_PAYLOADS[route] },
      { method: "POST", query: { route }, body: ROUTE_PAYLOADS[route] },
      { method: "POST", pathname: "/api/legal/" + route, body: ROUTE_PAYLOADS[route] },
      { method: "POST", url: "/api/legal/" + route, body: ROUTE_PAYLOADS[route] },
      { method: "POST", route: "/api/legal/" + route, body: JSON.stringify(ROUTE_PAYLOADS[route]) },
    ];
    for (const req of variants) {
      const res = await handleLegalRouterRequest(req, { now: NOW });
      assert.equal(res.status, 200, route + " " + JSON.stringify(req) + " " + JSON.stringify(res.body.error));
      assert.deepEqual(Object.keys(res).sort(), ["body", "status"]);
      for (const f of COMMON_RESPONSE_FIELDS) assert.ok(f in res.body, route + " 缺少 " + f);
      assert.equal(res.body.ok, true);
      assert.equal(res.body.route, route);
      assert.equal(res.body.jurisdiction, "TW");
      assert.equal(typeof res.body.data, "object");
      assert.ok(Array.isArray(res.body.sources));
      for (const s of res.body.sources) for (const f of ["record_id", "version_label", "source_url", "content_sha256", "verification_status"]) assert.ok(f in s, "sources 缺少 " + f);
      assert.ok(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"].includes(res.body.verification_status));
      assert.ok(EXEC_STATES.includes(res.body.execution_status));
      assert.equal(res.body.execution_status, "STRUCTURAL_OFFLINE");
      assert.equal(res.body.ai_reasoning_performed, false);
      assert.equal(res.body.requires_human_review, true);
      assert.match(res.body.ai_disclosure, /非持牌律師|並非持牌律師/);
      assert.equal(res.body.generated_at, NOW);
      assert.equal(res.body.network_calls_performed, 0);
    }
  });
}

test("[contract] Router：Bot 04 intake message 與 evidence documents/pages 會轉成案件輸入", async () => {
  const intake = await handleLegalRouterRequest(bot04MultiplexerRequest("intake", ROUTE_PAYLOADS.intake), { now: NOW });
  assert.equal(intake.body.data.normalized_case.case_summary, ROUTE_PAYLOADS.intake.message);
  assert.ok(Array.isArray(intake.body.data.proactive_follow_up_questions));
  const ev = await handleLegalRouterRequest(bot04MultiplexerRequest("evidence", ROUTE_PAYLOADS.evidence), { now: NOW });
  const ids = ev.body.data.engine_results[0].output.evidence_items.map((e) => e.evidence_id);
  assert.ok(ids.includes("d1") && ids.includes("page-1"));
});

test("[contract] Router：錯誤格式與錯誤碼標準化", async () => {
  const check = (res, status, code) => {
    assert.equal(res.status, status);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error.code, code);
    assert.equal(typeof res.body.error.message, "string");
    assert.equal(res.body.error.paid_fallback_attempted, false);
    for (const f of COMMON_RESPONSE_FIELDS) assert.ok(f in res.body, "錯誤回應缺少 " + f);
  };
  check(await handleLegalRouterRequest({ method: "POST", body: { case: baseCase() } }), 404, "INVALID_ROUTE");
  check(await handleLegalRouterRequest({ method: "POST", route: "research", body: {} }), 404, "INVALID_ROUTE");
  check(await handleLegalRouterRequest({ method: "POST", url: "/x?route=intake", body: { route: "evidence" } }), 400, "INVALID_ROUTE");
  check(await handleLegalRouterRequest({ method: "POST", route: "intake", body: { channel: "text" } }), 400, "INVALID_INPUT");
  check(await handleLegalRouterRequest({ method: "POST", route: "evidence", body: { case_id: "x" } }), 400, "INVALID_INPUT");
  check(await handleLegalRouterRequest({ method: "POST", route: "strategy", body: "{bad json" }), 400, "INVALID_INPUT");
  check(await handleLegalRouterRequest({ method: "POST", route: "strategy", body: { case: { facts: [] } } }), 400, "INVALID_INPUT");
  check(await handleLegalRouterRequest({ method: "POST", route: "strategy", body: { case: baseCase({ suppress_adverse_facts: true }) } }), 400, "ADVERSE_FACT_SUPPRESSED");
  check(await handleLegalRouterRequest({ method: "GET", route: "strategy", body: {} }), 405, "METHOD_NOT_ALLOWED");
  const quota = await handleLegalRouterRequest({ method: "POST", route: "case-analysis", body: { case: baseCase() } }, {
    now: NOW,
    modelAdapter: exhaustedAdapter().adapter,
  });
  check(quota, 429, "FREE_QUOTA_EXHAUSTED");
  assert.equal(quota.body.execution_status, "MODEL_UNAVAILABLE");
  assert.equal(resolveRouterRoute({ body: { route: "documents" } }).route, "documents");
});

test("[contract] Router：Bot 02 20 欄紀錄放在 case.legal_sources 也能通過", async () => {
  const res = await handleLegalRouterRequest(bot04MultiplexerRequest("documents", { case: baseCase({ legal_sources: [bot02Record({ verification_status: "REQUIRES REVIEW", ingestion_status: "halted_conflict" })] }) }), { now: NOW });
  assert.equal(res.status, 200, JSON.stringify(res.body.error));
  assert.ok(res.body.data.document.requires_human_review);
});

// ---------- 法定期間 ----------
test("[contract] 臺灣法定期間：8 種規則齊全，每筆都有 RULE_ONLY、計算依據、法條 REQUIRES REVIEW、待確認條件與非定論聲明", () => {
  assert.deepEqual([...TW_STATUTORY_PERIOD_RULE_IDS], ["civil_general_15y", "civil_tort_2y_10y", "criminal_complaint_6m", "civil_appeal_20d", "criminal_appeal_20d", "interlocutory_appeal_10d", "admin_appeal_30d", "admin_litigation_2m"]);
  const dates = { start_date: "2020-01-10", knowledge_date: "2020-01-10", act_date: "2019-06-01", service_date: "2020-01-10" };
  for (const id of TW_STATUTORY_PERIOD_RULE_IDS) {
    const r = calculateStatutoryPeriod(id, dates);
    assert.equal(r.execution_status, "RULE_ONLY", id);
    assert.equal(r.ai_reasoning_performed, false, id);
    assert.ok(r.calculation_basis && r.calculation_basis.formula && Object.keys(r.calculation_basis.start_dates).length && r.calculation_basis.calendar_arithmetic.length, id);
    assert.ok(r.statute_ref.length >= 1 && r.statute_ref.every((s) => s.verification_status === "REQUIRES REVIEW" && s.live_statutory_db_checked === false), id);
    for (const c of REQUIRED_PENDING_CONDITIONS) assert.ok(r.pending_verification_conditions.includes(c), id + " 缺少 " + c);
    assert.equal(r.is_final_legal_deadline, false, id);
    assert.match(r.non_conclusive_notice, /不是最終法律期限結論/);
    assert.notEqual(r.verification_status, "CONFIRMED");
  }
});

test("[contract] 臺灣法定期間：曆法計算（始日不算入、月末相當日、跨年）", () => {
  assert.equal(calculateStatutoryPeriod("civil_general_15y", { start_date: "2010-05-01" }).candidate_end_date, "2025-05-01");
  assert.equal(calculateStatutoryPeriod("civil_appeal_20d", { service_date: "2025-03-10" }).candidate_end_date, "2025-03-30");
  assert.equal(calculateStatutoryPeriod("criminal_appeal_20d", { service_date: "2025-12-20" }).candidate_end_date, "2026-01-09");
  assert.equal(calculateStatutoryPeriod("interlocutory_appeal_10d", { service_date: "2025-03-10" }).candidate_end_date, "2025-03-20");
  assert.equal(calculateStatutoryPeriod("admin_appeal_30d", { service_date: "2025-01-31" }).candidate_end_date, "2025-03-02");
  assert.equal(calculateStatutoryPeriod("criminal_complaint_6m", { knowledge_date: "2025-08-31" }).candidate_end_date, "2026-02-28");
  assert.equal(calculateStatutoryPeriod("admin_litigation_2m", { service_date: "2024-12-31" }).candidate_end_date, "2025-02-28");
  const tort = calculateStatutoryPeriod("civil_tort_2y_10y", { knowledge_date: "2024-02-29", act_date: "2020-01-31" });
  assert.deepEqual(tort.candidate_periods.map((p) => p.candidate_end_date), ["2026-02-28", "2030-01-31"]);
  assert.equal(tort.candidate_end_date, null, "兩個期間只列候選，不挑選單一定論");
  assert.equal(tort.earliest_candidate_end_date, "2026-02-28");
  const missing = calculateStatutoryPeriod("civil_appeal_20d", {});
  assert.equal(missing.calculation_status, "NOT_COMPUTED_MISSING_START_DATE");
  assert.equal(missing.candidate_end_date, null);
  assert.equal(calculateStatutoryPeriod("unknown", {}).calculation_status, "UNKNOWN_RULE");
});

test("[contract] 引擎 09 輸出 statutory_period_calculations，且不給出最終期限", async () => {
  const r = await ENGINES["09-procedure-limitation-risk"].run(baseCase({ statutory_period_requests: [{ rule_id: "civil_appeal_20d", service_date: "2025-03-10" }] }), { now: NOW });
  assert.equal(r.error, undefined, JSON.stringify(r.error));
  const s = r.output.statutory_period_calculations[0];
  assert.equal(s.candidate_end_date, "2025-03-30");
  assert.equal(s.is_final_legal_deadline, false);
  assert.equal(r.output.available_statutory_period_rules.length, 8);
});
