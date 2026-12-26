// Wave 4 測試：法域登錄表與跨境防護、引擎 04 舉證責任矩陣、引擎 10 協商情境、推理稽核快照。
// 所有資料皆為合成測試資料，不是真實案件、法條或判決。
import test from "node:test";
import assert from "node:assert/strict";
import {
  runMasterBrain,
  runMasterBrainWithAudit,
  ENGINES,
  JURISDICTION_REGISTRY,
  checkTwFormulaApplicability,
  calculateStatutoryPeriod,
  calculateStatutoryPeriodForJurisdiction,
  createReasoningAuditSnapshot,
  verifyReasoningAuditSnapshot,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { NOW } from "./helpers.mjs";

const baseCase = (extra = {}) => ({
  case_id: "wave4-synthetic-001",
  jurisdiction: "TW",
  client_role: "plaintiff",
  case_summary: "【結構測試用合成資料，非真實案件】承攬契約爭議。",
  facts: [
    { id: "f1", statement: "雙方簽有承攬契約（合成）", favors: "client" },
    { id: "f2", statement: "當事人曾逾期付款（合成）", favors: "opponent", disputed: true },
  ],
  claims: [{ id: "c1", statement: "請求損害賠償（合成）" }],
  evidence: [{ id: "e1", description: "契約影本（合成）", supports: "client", supports_claims: ["c1"] }],
  statutory_period_requests: [{ rule_id: "civil_appeal_20d", service_date: "2025-03-10" }, { rule_id: "civil_tort_2y_10y", knowledge_date: "2024-01-01", act_date: "2023-01-01" }],
  procedural_deadlines: [{ id: "d1", start_date: "2025-03-10", period_days: 20 }],
  ...extra,
});

const DATE_RE = /\b20\d{2}-\d{2}-\d{2}\b/;

test("[contract] 法域登錄表：TW 為 PHASE1_ACTIVE；US/JP/EU/SG 為 SKELETON_ONLY 骨架", () => {
  const tw = JURISDICTION_REGISTRY.TW;
  assert.equal(tw.phase_status, "PHASE1_ACTIVE");
  assert.equal(tw.statutory_period_rules_available, true);
  assert.match(tw.statutory_period_rules_module, /tw-statutory-periods\.mjs$/);
  assert.equal(tw.supported_templates.length, 5);
  for (const c of ["US", "JP", "EU", "SG"]) {
    const j = JURISDICTION_REGISTRY[c];
    assert.equal(j.phase_status, "SKELETON_ONLY", c);
    assert.equal(j.statutory_period_rules_available, false, c);
    assert.ok(j.legal_system && j.primary_languages.length, c);
    assert.deepEqual([...j.supported_templates], []);
    assert.ok(j.pending_data_sources.length >= 1, c);
  }
  assert.equal(checkTwFormulaApplicability(undefined).tw_formula_allowed, true, "未提供法域時沿用 Phase 1 預設 TW");
  assert.equal(checkTwFormulaApplicability("tw").tw_formula_allowed, true);
  for (const j of ["US", "JP", "EU", "SG", "XX", "TW,US", ["TW", "JP"]]) assert.equal(checkTwFormulaApplicability(j).tw_formula_blocked, true, JSON.stringify(j));
  assert.equal(checkTwFormulaApplicability("XX").reason, "UNKNOWN_JURISDICTION");
  assert.equal(checkTwFormulaApplicability("TW,US").reason, "MULTI_JURISDICTION");
});

test("[contract] 跨境防護：非 TW 法域時期間計算器拒絕套用臺灣公式，不產生任何日期", () => {
  for (const j of ["US", "JP", "EU", "SG", "XX", "TW/JP"]) {
    for (const fn of [calculateStatutoryPeriod, calculateStatutoryPeriodForJurisdiction]) {
      const r = fn("civil_appeal_20d", { service_date: "2025-03-10" }, { jurisdiction: j });
      assert.equal(r.tw_formula_blocked, true, j);
      assert.equal(r.calculation_status, "BLOCKED_NON_TW_JURISDICTION");
      assert.equal(r.candidate_end_date, null);
      assert.deepEqual(r.candidate_periods, []);
      assert.ok(["REQUIRES REVIEW", "NOT VERIFIED"].includes(r.verification_status));
      assert.match(r.cross_border_jurisdiction_warning, /跨境管轄權/);
      assert.match(r.governing_law_notice, /準據法/);
      assert.equal(DATE_RE.test(JSON.stringify(r.calculation_basis)), false, "不得出現計算日期");
    }
  }
  assert.equal(calculateStatutoryPeriod("civil_appeal_20d", { service_date: "2025-03-10" }, { jurisdiction: "TW" }).candidate_end_date, "2025-03-30");
});

for (const j of ["US", "JP", "EU", "SG", "XX", "TW,US"]) {
  test("[contract] 跨境防護：法域 " + j + " 時引擎 09 與 Master Brain 拒絕臺灣公式並附跨境與準據法提示", async () => {
    const c = baseCase({ jurisdiction: j });
    const e09 = await ENGINES["09-procedure-limitation-risk"].run(c, { now: NOW });
    assert.equal(e09.error, undefined, JSON.stringify(e09.error));
    assert.equal(e09.output.tw_formula_blocked, true);
    assert.equal(e09.output.statutory_period_status, "BLOCKED_NON_TW_JURISDICTION");
    assert.deepEqual(e09.output.available_statutory_period_rules, []);
    for (const s of e09.output.statutory_period_calculations) {
      assert.equal(s.tw_formula_blocked, true);
      assert.equal(s.candidate_end_date, null);
      assert.deepEqual(s.candidate_periods, []);
    }
    for (const d of e09.output.deadline_calculations) {
      assert.equal(d.computed_end_date, null);
      assert.equal(d.calculation_status, "BLOCKED_NON_TW_JURISDICTION");
    }
    assert.match(e09.output.cross_border_jurisdiction_warning, /跨境管轄權/);
    assert.match(e09.output.governing_law_notice, /準據法/);

    const m = await runMasterBrain({ case: c }, { now: NOW });
    assert.equal(m.ok, true, JSON.stringify(m.error));
    assert.equal(m.jurisdiction_guard.tw_formula_blocked, true);
    assert.equal(m.jurisdiction_guard.engine_09_tw_formula_blocked, true);
    assert.equal(m.verification_status, "REQUIRES REVIEW");
    assert.match(m.cross_border_jurisdiction_warning, /跨境管轄權/);
    assert.match(m.governing_law_notice, /準據法/);
    const me09 = m.engine_results.find((r) => r.engine_id === "09-procedure-limitation-risk");
    assert.equal(JSON.stringify(me09.output.statutory_period_calculations).includes("2025-03-30"), false);
    const r5 = m.debate.rounds.find((r) => r.round === 5);
    assert.equal(JSON.stringify(r5).includes("2025-03-30"), false, "辯論第 5 輪也不得套用臺灣公式");
  });
}

test("[contract] 法域 TW：臺灣公式照常計算，且不產生跨境警告", async () => {
  const m = await runMasterBrain({ case: baseCase() }, { now: NOW });
  assert.equal(m.jurisdiction_guard.tw_formula_blocked, false);
  assert.equal(m.cross_border_jurisdiction_warning, undefined);
  const e09 = m.engine_results.find((r) => r.engine_id === "09-procedure-limitation-risk");
  assert.equal(e09.output.statutory_period_calculations[0].candidate_end_date, "2025-03-30");
});

test("[contract] 引擎 04：burden_of_proof_matrix 結構完整、指出舉證缺口，並保留真實性規則與矛盾偵測", async () => {
  const c = baseCase({
    claims: [{ id: "c1", statement: "請求損害賠償（合成）" }, { id: "c2", statement: "請求違約金（合成）" }],
    legal_issues: ["是否已完成工作（合成）"],
    evidence: [
      { id: "e1", description: "契約影本（合成）", supports: "client", supports_claims: ["c1"], asserted_facts: [{ key: "完工日", value: "2025-01-01" }] },
      { id: "e2", description: "對方照片（合成）", supports: "opponent", asserted_facts: [{ key: "完工日", value: "2025-02-01" }] },
    ],
  });
  const r = await ENGINES["04-evidence-analysis"].run(c, { now: NOW });
  assert.equal(r.error, undefined, JSON.stringify(r.error));
  const mx = r.output.burden_of_proof_matrix;
  assert.ok(Array.isArray(mx) && mx.length >= 4);
  for (const row of mx) {
    for (const k of ["issue_id", "issue_summary", "asserting_party", "burden_bearer", "existing_evidence_ids", "evidentiary_gaps", "corroboration_directions", "verification_status"]) assert.ok(k in row, "缺少 " + k);
    assert.ok(["NOT VERIFIED", "REQUIRES REVIEW"].includes(row.verification_status));
    assert.equal(row.burden_allocation_final, false);
  }
  const c1 = mx.find((x) => x.issue_id === "c1");
  assert.deepEqual(c1.existing_evidence_ids, ["e1"]);
  assert.ok(c1.evidentiary_gaps.some((g) => g.includes("矛盾")));
  const c2 = mx.find((x) => x.issue_id === "c2");
  assert.ok(c2.evidentiary_gaps.some((g) => g.includes("沒有可用的支持證據")));
  assert.ok(c2.corroboration_directions.length >= 1);
  assert.ok(mx.some((x) => x.issue_id === "issue-1"));
  assert.ok(mx.some((x) => x.issue_id === "fact-f2" && x.asserting_party.includes("對方")));
  assert.equal(r.output.document_existence_does_not_prove_authenticity, true);
  assert.equal(r.output.evidence_contradictions.length, 1);
});

test("[contract] 引擎 10：negotiation_scenarios 結構完整；輸入未提供金額時不捏造勝訴率或金額", async () => {
  const r = await ENGINES["10-settlement-negotiation"].run(baseCase({ goals: ["以和解解決（合成）"] }), { now: NOW });
  assert.equal(r.error, undefined, JSON.stringify(r.error));
  const ns = r.output.negotiation_scenarios;
  for (const k of ["target_option", "concession_range_structure", "batna", "performance_security_clauses", "procedural_risk_notices"]) assert.ok(k in ns, "缺少 " + k);
  assert.equal(ns.fabricated_win_rate_prohibited, true);
  assert.equal(ns.fabricated_amount_prohibited, true);
  assert.ok(["NOT VERIFIED", "REQUIRES REVIEW"].includes(ns.verification_status));
  assert.deepEqual(ns.batna.alternatives.map((a) => a.alternative), ["訴訟", "仲裁", "調解"]);
  assert.equal(ns.batna.win_rate, null);
  assert.ok(ns.batna.adverse_facts_considered.length >= 1);
  assert.ok(ns.batna.uncertainties.length >= 1);
  for (const a of ns.concession_range_structure.anchors) {
    assert.equal(a.value_source, "NOT_SUPPLIED");
    assert.match(a.value, /待填/);
  }
  assert.equal(ns.concession_range_structure.verification_status, "NOT VERIFIED");
  const clauses = ns.performance_security_clauses.map((c) => c.clause).join("；");
  for (const k of ["分期給付加速條款", "強制執行公證", "連帶保證／擔保物", "違約金條款"]) assert.ok(clauses.includes(k), k);
  assert.ok(ns.performance_security_clauses.every((c) => c.requires_human_review === true));
  const risks = ns.procedural_risk_notices.map((c) => c.risk);
  for (const k of ["訴訟期間", "舉證風險", "執行風險", "時效風險"]) assert.ok(risks.includes(k), k);
  const text = JSON.stringify(ns);
  assert.equal(/\d+(\.\d+)?\s*[%％]/.test(text), false, "不得出現勝訴率百分比");
  assert.equal(/(勝訴率|勝率)\s*[:：]?\s*\d/.test(text), false);
  assert.equal(/\d[\d,]*\s*(元|萬元|TWD|NT\$)/.test(text), false, "不得出現捏造金額");

  const supplied = await ENGINES["10-settlement-negotiation"].run(baseCase({ negotiation_input: { concession_anchors: { opening: 300, currency: "TWD" } } }), { now: NOW });
  const anchors = supplied.output.negotiation_scenarios.concession_range_structure.anchors;
  assert.equal(anchors.find((a) => a.anchor === "opening").value, 300, "輸入明確提供的金額可以引用");
  assert.equal(anchors.find((a) => a.anchor === "opening").value_source, "INPUT_SUPPLIED");
  assert.match(anchors.find((a) => a.anchor === "target").value, /待填/);
});

test("[contract] 稽核快照：內容完整、深度凍結、雜湊具決定性", async () => {
  const m = await runMasterBrain({ case: baseCase() }, { now: NOW });
  const s = createReasoningAuditSnapshot(m, { generatedAt: NOW });
  for (const k of ["snapshot_version", "case_id", "jurisdiction", "execution_status", "verification_status", "ai_reasoning_performed", "three_layer_dispatch_summary", "engines_summary", "six_round_debate_summary", "adverse_facts_retention_check", "citations_20_fields_and_hashes", "pii_masked", "snapshot_sha256"]) assert.ok(k in s, "缺少 " + k);
  assert.equal(s.engines_summary.length, 12);
  assert.equal(s.six_round_debate_summary.round_count, 6);
  for (const r of s.six_round_debate_summary.rounds) for (const k of ["input", "output", "data_citations", "revision_reason"]) assert.ok(k in r, "輪次缺少 " + k);
  assert.equal(s.adverse_facts_retention_check.all_retained, true);
  assert.equal(s.three_layer_dispatch_summary.fixed_knowledge_base.status, "PENDING");
  for (const c of s.citations_20_fields_and_hashes) assert.equal(Object.keys(c.fields_20).length, 20);
  assert.match(s.snapshot_sha256, /^[a-f0-9]{64}$/);
  assert.equal(s.pii_masked, false);
  const frozenDeep = (o) => !o || typeof o !== "object" || (Object.isFrozen(o) && Object.values(o).every(frozenDeep));
  assert.equal(Object.isFrozen(s), true);
  assert.equal(frozenDeep(s), true);
  assert.throws(() => { s.execution_status = "MODEL_AVAILABLE"; }, TypeError);
  const again = createReasoningAuditSnapshot(await runMasterBrain({ case: baseCase() }, { now: NOW }), { generatedAt: NOW });
  assert.equal(again.snapshot_sha256, s.snapshot_sha256);
  const reverseKeys = (o) => Array.isArray(o) ? o.map(reverseKeys) : o && typeof o === "object" ? Object.fromEntries(Object.keys(o).sort().reverse().map((k) => [k, reverseKeys(o[k])])) : o;
  const reordered = reverseKeys(JSON.parse(JSON.stringify(s)));
  assert.equal(verifyReasoningAuditSnapshot(reordered).valid, true, "鍵順序不影響標準序列化");
});

test("[contract] 稽核快照：verifyReasoningAuditSnapshot 對原始快照通過，對竄改複本失敗", async () => {
  const { result, audit_snapshot } = await runMasterBrainWithAudit({ case: baseCase() }, { now: NOW }, { generatedAt: NOW });
  assert.equal(result.ok, true);
  assert.equal(audit_snapshot.case_id, "wave4-synthetic-001");
  const ok = verifyReasoningAuditSnapshot(audit_snapshot);
  assert.equal(ok.valid, true);
  assert.equal(ok.expected_sha256, ok.actual_sha256);
  const t1 = JSON.parse(JSON.stringify(audit_snapshot));
  t1.ai_reasoning_performed = true;
  assert.equal(verifyReasoningAuditSnapshot(t1).valid, false);
  assert.equal(verifyReasoningAuditSnapshot(t1).reason, "SHA256_MISMATCH_TAMPERED");
  const t2 = JSON.parse(JSON.stringify(audit_snapshot));
  t2.engines_summary[3].adverse_fact_ids = [];
  assert.equal(verifyReasoningAuditSnapshot(t2).valid, false);
  const t3 = JSON.parse(JSON.stringify(audit_snapshot));
  t3.six_round_debate_summary.rounds[2].revision_reason = "竄改";
  assert.equal(verifyReasoningAuditSnapshot(t3).valid, false);
  const t4 = JSON.parse(JSON.stringify(audit_snapshot));
  delete t4.snapshot_sha256;
  assert.equal(verifyReasoningAuditSnapshot(t4).reason, "MISSING_SNAPSHOT_SHA256");
  assert.equal(verifyReasoningAuditSnapshot(null).valid, false);
});

test("[contract] 稽核快照：maskPii 遮蔽身分證、電話、email、帳號、案號與當事人姓名，且遮蔽後雜湊仍可驗證", async () => {
  const pii = { id: "A123456789", phone: "0912-345-678", email: "client@example.com", bank: "012-345-678901", caseNo: "113年度訴字第1234號", name: "王大明" };
  const c = baseCase({
    case_summary: "合成案件：當事人" + pii.name + " 身分證 " + pii.id + "，電話 " + pii.phone + "，email " + pii.email + "，帳號 " + pii.bank + "，" + pii.caseNo,
    facts: [{ id: "f1", statement: pii.name + " 已付款（合成）", favors: "client" }, { id: "f2", statement: "不利事實（合成）", favors: "opponent" }],
    privacy_context: { party_names: [pii.name] },
  });
  const m = await runMasterBrain({ case: c }, { now: NOW });
  const plain = createReasoningAuditSnapshot(m, { generatedAt: NOW });
  assert.equal(JSON.stringify(plain).includes(pii.id), true, "未遮蔽快照保留原始內容供案件範圍封存");
  const masked = createReasoningAuditSnapshot(m, { generatedAt: NOW, maskPii: true, caseContext: { party_names: [pii.name] } });
  const text = JSON.stringify(masked);
  for (const [k, v] of Object.entries(pii)) assert.equal(text.includes(v), false, "遮蔽後仍含 " + k);
  assert.equal(masked.pii_masked, true);
  for (const t of ["national_id", "phone", "email", "bank_account", "case_number", "party_name"]) assert.ok(masked.pii_masking_summary.masked_types.includes(t), "應遮蔽 " + t);
  assert.equal(verifyReasoningAuditSnapshot(masked).valid, true);
  assert.notEqual(masked.snapshot_sha256, plain.snapshot_sha256);
  assert.equal(Object.isFrozen(masked.engines_summary), true);
});
