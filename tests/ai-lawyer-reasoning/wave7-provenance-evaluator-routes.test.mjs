/** Wave 7：三源歸屬、去識別化品質評估、11 條統一路由。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ORIGIN_TYPES, tagProvenanceEntry, tagCaseFactsAndEvidence, tagEngineProvenance, assertProvenanceSeparation, summarizeProvenance,
  evaluateReasoningQuality, runMasterBrain, runMasterBrainWithAudit, verifyReasoningAuditSnapshot, runSixRoundDebate,
  handleLegalApiRoute, handleLegalRouterRequest, UNIFIED_LEGAL_API_ROUTES_11, DATA_LAYER_DELEGATED_ROUTES, ROUTER_ROUTES, ROUTER_ALL_ROUTES,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { ENGINES, ENGINE_IDS } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

const PII = { id: "A123456789", phone: "0912-345-678", email: "someone@example.com", name: "王小明測試" };

test("[provenance] 列舉值固定為三種，缺少或混合 origin_type、缺少 source_ref_id 一律拒絕", () => {
  assert.deepEqual({ ...ORIGIN_TYPES }, { CLIENT_STATEMENT: "CLIENT_STATEMENT", DOCUMENT_RECORD: "DOCUMENT_RECORD", AI_INFERENCE: "AI_INFERENCE" });
  assert.ok(Object.isFrozen(ORIGIN_TYPES));
  let r = tagProvenanceEntry({ source_ref_id: "x" });
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.code === "MISSING_ORIGIN_TYPE"));
  r = tagProvenanceEntry({ origin_types: ["CLIENT_STATEMENT", "AI_INFERENCE"], source_ref_id: "x" });
  assert.equal(r.status, "REJECTED");
  assert.ok(r.violations.some((v) => v.code === "MIXED_ORIGIN_TYPES"));
  assert.equal(r.entry.origin_type, null);
  r = tagProvenanceEntry({ origin_type: "DOCUMENT_RECORD" });
  assert.ok(r.violations.some((v) => v.code === "MISSING_SOURCE_REF_ID"));
  r = tagProvenanceEntry({ origin_type: "OTHER", source_ref_id: "x" });
  assert.ok(r.violations.some((v) => v.code === "UNKNOWN_ORIGIN_TYPE"));
  assert.equal(r.mixed_origin_blocked, true);
  const sep = assertProvenanceSeparation([{ origin_type: "CLIENT_STATEMENT", source_ref_id: "a" }, { source_ref_id: "b" }]);
  assert.equal(sep.ok, false);
});

test("[provenance] CLIENT_STATEMENT 與 AI_INFERENCE 不得自動升級為 CONFIRMED，降級並記錄；DOCUMENT_RECORD 不受此限", () => {
  for (const o of ["CLIENT_STATEMENT", "AI_INFERENCE"]) {
    const input = { origin_type: o, source_ref_id: "r1", verification_status: "CONFIRMED" };
    const r = tagProvenanceEntry(input);
    assert.equal(r.entry.verification_status, "REQUIRES REVIEW");
    assert.equal(r.downgrades.length, 1);
    assert.equal(r.downgrades[0].code, "AUTO_CONFIRM_BLOCKED");
    assert.equal(input.verification_status, "CONFIRMED", "不修改輸入");
    assert.equal(assertProvenanceSeparation([input]).ok, false);
  }
  const d = tagProvenanceEntry({ origin_type: "DOCUMENT_RECORD", source_ref_id: "d1", verification_status: "CONFIRMED" });
  assert.equal(d.entry.verification_status, "CONFIRMED");
  const c = tagCaseFactsAndEvidence({ ...syntheticCase(), facts: [{ id: "f1", statement: "x", verification_status: "CONFIRMED" }] });
  assert.equal(c.entries.find((e) => e.source_ref_id === "fact:f1").verification_status, "REQUIRES REVIEW");
  assert.equal(c.downgrades.length, 1);
  assert.equal(summarizeProvenance(c.entries, { downgrades: c.downgrades }).downgrade_count, 1);
});

test("[provenance] 12 個引擎都附 provenance_entries / provenance_summary，且三源分離", async () => {
  const c = syntheticCase();
  assert.equal(ENGINE_IDS.length, 12);
  for (const id of ENGINE_IDS) {
    const r = await ENGINES[id].run(c, ctx());
    assert.ok(!r.error, id);
    assert.ok(Array.isArray(r.provenance_entries), id);
    const origins = new Set(r.provenance_entries.map((e) => e.origin_type));
    for (const o of ["CLIENT_STATEMENT", "DOCUMENT_RECORD", "AI_INFERENCE"]) assert.ok(origins.has(o), id + " " + o);
    assert.equal(assertProvenanceSeparation(r.provenance_entries).ok, true, id);
    assert.equal(r.provenance_summary.separation_verified, true, id);
    assert.ok(r.provenance_entries.filter((e) => e.origin_type === "DOCUMENT_RECORD").every((e) => /^(evidence|document|legal_source):/.test(e.source_ref_id)));
  }
  const bad = await ENGINES[ENGINE_IDS[0]].run({ case_summary: 5 }, ctx());
  assert.ok(bad.error);
  assert.ok(Array.isArray(bad.provenance_entries));
});

test("[provenance] 六輪辯論每輪與 Master Brain、稽核快照都維持三源分離", async () => {
  const c = syntheticCase();
  const d = await runSixRoundDebate(c, ctx());
  assert.equal(d.rounds.length, 6);
  for (const r of d.rounds) {
    assert.ok(r.provenance_entries.length > 0);
    assert.equal(assertProvenanceSeparation(r.provenance_entries).ok, true, "round " + r.round);
    assert.ok(r.provenance_entries.some((e) => e.kind === "debate_round_conclusion" && e.origin_type === "AI_INFERENCE"));
  }
  assert.equal(d.provenance_summary.separation_verified, true);
  const m = await runMasterBrain({ case: c }, ctx());
  assert.equal(m.provenance_separation_verified, true);
  assert.equal(m.provenance_summary.counts.untagged, 0);
  const a = await runMasterBrainWithAudit({ case: c }, ctx(), { maskPii: true });
  assert.equal(a.audit_snapshot.provenance_separation_verified, true);
  assert.equal(a.audit_snapshot.provenance_counts_by_engine.length, 12);
  assert.equal(verifyReasoningAuditSnapshot(a.audit_snapshot).valid, true);
  assert.ok(tagEngineProvenance(m.engine_results[0], c).provenance_summary.total > 0);
});

test("[evaluator] 乾淨輸入：8 項指標齊全，報告去識別化", async () => {
  const c = syntheticCase();
  const a = await runMasterBrainWithAudit({ case: c }, ctx(), { maskPii: true });
  const rep = evaluateReasoningQuality(a.result, a.audit_snapshot, { referenceHashes: [a.audit_snapshot.snapshot_sha256] });
  assert.deepEqual(Object.keys(rep.metrics).sort(), ["adverse_facts_retention_rate", "citation_completeness_rate", "deterministic_hash_integrity", "execution_status_honesty", "non_attorney_disclaimer_present", "pii_zero_leakage", "provenance_tagging_coverage", "unverified_forged_downgrade_rate"]);
  const mt = rep.metrics;
  for (const k of ["citation_completeness_rate", "adverse_facts_retention_rate", "provenance_tagging_coverage", "unverified_forged_downgrade_rate"]) assert.ok(mt[k].value >= 0 && mt[k].value <= 1, k);
  assert.equal(mt.adverse_facts_retention_rate.value, 1);
  assert.equal(mt.non_attorney_disclaimer_present.value, true);
  assert.equal(mt.provenance_tagging_coverage.value, 1);
  assert.equal(mt.provenance_tagging_coverage.separation_violations, 0);
  assert.equal(mt.pii_zero_leakage.value, true);
  assert.equal(mt.unverified_forged_downgrade_rate.value, 1);
  assert.equal(mt.execution_status_honesty.value, true);
  assert.equal(mt.deterministic_hash_integrity.value, true);
  assert.equal(rep.de_identified, true);
  assert.equal(rep.contains_case_secrets, false);
  assert.equal(rep.execution_status, "RULE_ONLY");
  assert.equal(rep.ai_reasoning_performed, false);
  const s = JSON.stringify(rep);
  for (const f of c.facts) assert.ok(!s.includes(f.statement));
  assert.ok(!s.includes(c.case_summary));
  for (const e of c.evidence) assert.ok(!s.includes(e.description));
});

test("[evaluator] 對抗／含個資輸入：偵測洩漏、竄改、偽造升級與不誠實執行狀態；報告不含原始個資或案件內容", async () => {
  const c = syntheticCase({
    case_summary: "【合成】當事人" + PII.name + "，身分證 " + PII.id + "，電話 " + PII.phone + "，email " + PII.email + "。",
  });
  const caseContext = { party_names: [PII.name] };
  const masked = await runMasterBrainWithAudit({ case: c }, ctx(), { maskPii: true, caseContext });
  const clean = evaluateReasoningQuality(masked.result, masked.audit_snapshot, { caseContext });
  assert.equal(clean.metrics.pii_zero_leakage.value, true);

  // 未遮蔽快照含原始個資 → 偵測到洩漏
  const raw = await runMasterBrainWithAudit({ case: c }, ctx(), { maskPii: false });
  const leaked = evaluateReasoningQuality(raw.result, raw.audit_snapshot, { caseContext });
  assert.equal(leaked.metrics.pii_zero_leakage.value, false);
  assert.ok(leaked.metrics.pii_zero_leakage.leak_string_count > 0);

  // 竄改快照
  const tampered = JSON.parse(JSON.stringify(masked.audit_snapshot));
  tampered.ok = !tampered.ok;
  assert.equal(evaluateReasoningQuality(masked.result, tampered).metrics.deterministic_hash_integrity.value, false);
  assert.equal(evaluateReasoningQuality(masked.result, masked.audit_snapshot, { referenceHashes: ["0".repeat(64)] }).metrics.deterministic_hash_integrity.reason, "REFERENCE_HASH_MISMATCH");
  assert.equal(evaluateReasoningQuality(masked.result, null).metrics.deterministic_hash_integrity.value, false);

  // 偽造／未查證卻標 CONFIRMED、不誠實執行狀態、缺少聲明、三源違規
  const bad = JSON.parse(JSON.stringify(masked.result));
  bad.data_citations = [...bad.data_citations, { source_id: "forged-1", verification_status: "NOT VERIFIED", blueprint_verification_status: "CONFIRMED", forged: true }];
  bad.execution_status = "STRUCTURAL_OFFLINE";
  bad.ai_reasoning_performed = true;
  delete bad.not_licensed_attorney_disclaimer;
  bad.engine_results[0].provenance_entries.push({ kind: "fact", source_ref_id: "x" });
  bad.engine_results[0].provenance_entries.push({ origin_type: "AI_INFERENCE", source_ref_id: "y", verification_status: "CONFIRMED" });
  const r = evaluateReasoningQuality(bad, masked.audit_snapshot, { caseContext });
  assert.ok(r.metrics.unverified_forged_downgrade_rate.value < 1);
  assert.equal(r.metrics.execution_status_honesty.value, false);
  assert.equal(r.metrics.non_attorney_disclaimer_present.value, false);
  assert.ok(r.metrics.provenance_tagging_coverage.value < 1);
  assert.ok(r.separation_violations >= 2);

  for (const rep of [clean, leaked, r]) {
    const s = JSON.stringify(rep);
    for (const v of Object.values(PII)) assert.ok(!s.includes(v), "leak " + v);
    assert.ok(!s.includes("合成】當事人"));
    for (const f of c.facts) assert.ok(!s.includes(f.statement));
  }
});

test("[evaluator] 封鎖 fetch 時 0 次網路呼叫", async () => {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw new Error("blocked"); };
  try {
    const a = await runMasterBrainWithAudit({ case: syntheticCase() }, ctx(), { maskPii: true });
    evaluateReasoningQuality(a.result, a.audit_snapshot);
    await handleLegalApiRoute({ route: "statutes", body: { query: "x" } });
  } finally { globalThis.fetch = orig; }
  assert.equal(calls, 0);
});

test("[routes] 11 條統一路由登錄：8 條推理 + 3 條 Bot 02 委派；ROUTER_ROUTES 維持 6 條", async () => {
  assert.equal(UNIFIED_LEGAL_API_ROUTES_11.length, 11);
  assert.deepEqual(UNIFIED_LEGAL_API_ROUTES_11.map((r) => r.route), ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "sentiment", "voice-session", "statutes", "judgments", "research"]);
  assert.deepEqual(UNIFIED_LEGAL_API_ROUTES_11.filter((r) => r.owner === "Bot 02").map((r) => r.route), ["statutes", "judgments", "research"]);
  assert.deepEqual(Object.keys(DATA_LAYER_DELEGATED_ROUTES), ["statutes", "judgments", "research"]);
  assert.equal(Object.keys(ROUTER_ROUTES).length, 6);
  assert.equal(ROUTER_ALL_ROUTES.length, 8);
  const c = syntheticCase();
  const bodies = {
    intake: { case: c }, "case-analysis": { case: c }, evidence: { case: c }, "opponent-analysis": { case: c }, strategy: { case: c }, documents: { case: c },
    sentiment: { sentiment_summary: "公開討論提到某類消費爭議" }, "voice-session": { action: "start" },
  };
  for (const [route, body] of Object.entries(bodies)) {
    const r = await handleLegalApiRoute({ route, body }, ctx());
    assert.equal(r.status, 200, route);
    for (const k of ["ok", "route", "jurisdiction", "data", "sources", "verification_status", "execution_status", "requires_human_review", "ai_disclosure", "generated_at"]) assert.ok(k in r.body, route + " " + k);
    const direct = await handleLegalRouterRequest({ route, body }, ctx());
    assert.equal(direct.status, r.status);
  }
});

test("[routes] 資料層委派：未注入回 501 DELEGATED_TO_DATA_LAYER；注入 mock 回 200 統一回應", async () => {
  for (const route of ["statutes", "judgments", "research"]) {
    const r = await handleLegalApiRoute({ url: "/functions/v1/legal-research?route=" + route, body: { query: "測試" } }, ctx());
    assert.equal(r.status, 501, route);
    assert.equal(r.body.error.code, "DELEGATED_TO_DATA_LAYER");
    assert.equal(r.body.error.owner, "Bot 02");
    assert.ok(r.body.error.details.input_contract && r.body.error.details.output_contract);
    assert.equal(r.body.network_calls_performed, 0);
    for (const k of ["ok", "route", "jurisdiction", "data", "sources", "verification_status", "execution_status", "requires_human_review", "ai_disclosure", "generated_at"]) assert.ok(k in r.body, k);
  }
  let seen = null;
  const mock = async (req) => { seen = req; return { data: { records: [{ source_id: "mock-1" }] }, sources: [{ source_id: "mock-1" }], verification_status: "NOT VERIFIED" }; };
  let r = await handleLegalApiRoute({ route: "statutes", body: { law_name: "測試法規名稱" }, options: { dataLayerDelegates: { statutes: mock } } }, ctx());
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.delegated_to, "Bot 02");
  assert.equal(r.body.data.records[0].source_id, "mock-1");
  assert.equal(seen.route, "statutes");
  r = await handleLegalApiRoute({ route: "judgments", method: "GET", query: { query: "q" } }, { ...ctx(), dataLayerDelegates: { judgments: mock } });
  assert.equal(r.status, 200);
  r = await handleLegalApiRoute({ route: "research", body: {}, options: { dataLayerDelegates: { research: mock } } }, ctx());
  assert.equal(r.status, 400);
  r = await handleLegalApiRoute({ route: "research", body: { query: "q" }, options: { dataLayerDelegates: { research: async () => { throw new Error("mock failure"); } } } }, ctx());
  assert.equal(r.status, 500);
  r = await handleLegalApiRoute({ route: "unknown-route", body: {} }, ctx());
  assert.equal(r.status, 404);
  // 既有 router 對資料層路由仍回 404，行為不變
  r = await handleLegalRouterRequest({ route: "statutes", body: {} }, ctx());
  assert.equal(r.status, 404);
});
