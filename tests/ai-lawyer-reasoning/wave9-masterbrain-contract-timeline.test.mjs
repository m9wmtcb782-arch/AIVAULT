/** Wave 9：Master Brain 爭點分類與提示包、契約高風險條款掃描、時間軸一致性與期間警示。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runMasterBrain, runMasterBrainWithAudit, validateModelRawResponse,
  reviewContractRedFlags, TW_CONTRACT_REDFLAG_RULES, TW_CONTRACT_REDFLAG_RULE_IDS,
  analyzeTimelineConsistency, timelineIssuesToAdverseFacts,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

const leaseCase = (over = {}) => ({
  case_id: "w9-lease", jurisdiction: "TW", client_role: "plaintiff",
  case_summary: "房東不退押金，房屋漏水未修繕（合成）",
  facts: [
    { id: "f1", statement: "雙方簽約（合成）", date: "2025-03-01" },
    { id: "f2", statement: "對方付款（合成）", date: "2025-02-01" },
    { id: "f3", statement: "押金未返還（合成）" },
    { id: "f5", statement: "當日支付押金（合成）", date: "2025-04-01", amount: 100 },
  ],
  document_records: [{ id: "d1", statement: "當日支付押金（合成）", date: "2025/04/01", amount: 200 }],
  evidence: [{ id: "e1", description: "租賃契約及附件（合成）" }],
  claims: [{ id: "c1", statement: "返還押金（合成）" }],
  statutory_periods: [{ rule_id: "civil_appeal_20d", service_date: "2026-12-01" }],
  ...over,
});

async function noNetwork(fn) {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw new Error("blocked"); };
  try { const out = await fn(); return { out, calls }; } finally { globalThis.fetch = orig; }
}

test("[master] 自動比對爭點分類並注入引擎 03、04 與辯論第 2 輪；輸出 issue_taxonomy_match", async () => {
  const { out: m, calls } = await noNetwork(() => runMasterBrain({ case: leaseCase(), options: { as_of_date: "2026-12-19" } }, ctx()));
  assert.equal(calls, 0);
  assert.equal(m.ok, true);
  assert.equal(m.issue_taxonomy_match.best_match.case_type_id, "lease_deposit_repair");
  const e3 = m.engine_results.find((e) => e.engine_id === "03-fact-investigation");
  const e4 = m.engine_results.find((e) => e.engine_id === "04-evidence-analysis");
  assert.equal(e3.output.issue_taxonomy.case_type_id, "lease_deposit_repair");
  assert.ok(e3.output.issue_taxonomy.issue_tree.length > 0);
  assert.ok(e3.output.issue_taxonomy.follow_up_prompts.length > 0);
  assert.equal(e4.output.issue_taxonomy_evidence_check.case_type_id, "lease_deposit_repair");
  assert.ok(e4.output.issue_taxonomy_evidence_check.checklist.find((x) => x.label === "租賃契約及附件").found_in_submitted_evidence);
  assert.ok(e4.output.issue_taxonomy_evidence_check.missing_checklist_items.includes("押金支付紀錄"));
  const r2 = m.debate.rounds.find((r) => r.round === 2);
  const e7 = r2.engine_results.find((e) => e.engine_id === "07-opponent-advocacy");
  assert.ok(e7.output.common_opponent_defenses.length > 0);
  assert.equal(m.prompt_bundle, undefined, "預設不附提示包");
});

test("[master] 非 TW 法域不注入臺灣分類，輸出跨境警語", async () => {
  const m = await runMasterBrain({ case: leaseCase({ jurisdiction: "JP" }) }, ctx());
  assert.equal(m.issue_taxonomy_match.tw_taxonomy_applicable, false);
  assert.ok(m.issue_taxonomy_match.cross_border_jurisdiction_warning);
  const e3 = m.engine_results.find((e) => e.engine_id === "03-fact-investigation");
  assert.equal(e3.output.issue_taxonomy, undefined);
  assert.equal(m.timeline_consistency.period_check.tw_period_check_blocked, true);
});

test("[master] include_prompt_bundle: true 產生 12 引擎 + 6 輪提示包，驗證器可用，0 次外部呼叫", async () => {
  const { out: m, calls } = await noNetwork(() => runMasterBrain({ case: leaseCase(), options: { include_prompt_bundle: true } }, ctx()));
  assert.equal(calls, 0);
  const b = m.prompt_bundle;
  assert.equal(b.engine_prompt_count, 12);
  assert.equal(b.debate_prompt_count, 6);
  assert.equal(b.validator_ready, true);
  assert.equal(b.external_calls, 0);
  assert.ok(["STRUCTURAL_OFFLINE", "RULE_ONLY"].includes(b.execution_status));
  for (const p of [...Object.values(b.engine_prompts), ...Object.values(b.debate_prompts)]) {
    assert.equal(p.ok, true);
    assert.equal(p.guardrails.length, 6);
    assert.ok(p.system_prompt.includes("no_fabricated_law"));
  }
  assert.equal(validateModelRawResponse("03-fact-investigation", "{bad").valid, false);
});

test("[contract] 10 類高風險條款都能偵測，旗標一致，未確認輸入降級", () => {
  assert.equal(TW_CONTRACT_REDFLAG_RULES.length, 10);
  const samples = {
    excessive_liquidated_damages: "乙方如違約，應按日給付違約金千分之五。",
    unilateral_exemption: "甲方概不負責任何損害。",
    unfair_non_compete: "乙方離職後三年不得從事同類業務。",
    unilateral_arbitrary_termination: "甲方得隨時終止本契約，不需理由。",
    unfavorable_jurisdiction_clause: "雙方合意以某地方法院為第一審管轄法院。",
    blank_promissory_note_auth: "乙方簽發空白本票並授權填載金額。",
    missing_essential_terms: "雙方約定如下。",
    auto_renewal_trap: "本契約到期自動續約。",
    excessive_nda_pii_clause: "乙方負永久保密義務。",
    waiver_of_statutory_defenses: "乙方放棄一切抗辯。",
  };
  for (const id of TW_CONTRACT_REDFLAG_RULE_IDS) {
    const r = reviewContractRedFlags(samples[id]);
    assert.ok(r.triggered_rules.includes(id), id + " " + r.triggered_rules);
    const f = r.findings.find((x) => x.rule_id === id);
    for (const k of ["risk_level", "risk_explanation", "revision_direction", "not_licensed_attorney_disclaimer"]) assert.ok(f[k], id + " " + k);
    assert.ok("matched_excerpt" in f);
    if (id === "missing_essential_terms") assert.ok(f.missing_element_explanation);
    assert.equal(f.execution_status, "RULE_ONLY");
    assert.equal(f.origin_type, "AI_INFERENCE");
    assert.equal(f.verification_status, "REQUIRES REVIEW");
    assert.equal(f.requires_human_review, true);
    assert.equal(f.statute_text_pending_bot02, true);
  }
  const raw = reviewContractRedFlags(Object.values(samples).join(""));
  assert.equal(raw.triggered_rules.length, 10);
  assert.equal(raw.evidence_confirmed, false);
  assert.ok(raw.downgraded_reason.includes("不能當作已查證的契約證據"));
  assert.equal(raw.verification_status, "REQUIRES REVIEW");
  assert.equal(raw.execution_status, "RULE_ONLY");
  assert.equal(raw.origin_type, "AI_INFERENCE");
  const confirmed = reviewContractRedFlags({ text: Object.values(samples).join(""), stage: "CONFIRMED_EVIDENCE", confirmed_by_user: true });
  assert.equal(confirmed.evidence_confirmed, true);
  assert.equal(confirmed.downgraded_reason, null);
  assert.equal(reviewContractRedFlags({ text: "x", stage: "CONFIRMED_EVIDENCE" }).evidence_confirmed, false);
  assert.equal(reviewContractRedFlags({ text: "x", stage: "OCR_RESULT", confirmed_by_user: true }).evidence_confirmed, false);
  assert.ok(!/第\s*[一二三四五六七八九十百千\d]+\s*條/.test(JSON.stringify(TW_CONTRACT_REDFLAG_RULES.source ?? TW_CONTRACT_REDFLAG_RULES.map((r) => ({ ...r, patterns: undefined })))));
});

test("[timeline] 時間倒置、日期缺漏／無效、同日跨來源矛盾，且來源分開保存", () => {
  const r = analyzeTimelineConsistency(leaseCase(), { as_of_date: "2026-12-19" });
  assert.equal(r.issue_counts.chronological_inversion, 1);
  assert.equal(r.issue_counts.missing_or_invalid_date, 1);
  assert.equal(r.issue_counts.same_day_factual_contradiction, 1);
  const same = r.issues.find((i) => i.kind === "same_day_factual_contradiction");
  assert.equal(same.cross_source, true);
  assert.deepEqual([...same.source_origin_types].sort(), ["CLIENT_STATEMENT", "DOCUMENT_RECORD"]);
  assert.ok(r.events_by_origin.CLIENT_STATEMENT.every((e) => e.origin_type === "CLIENT_STATEMENT"));
  assert.ok(r.events_by_origin.DOCUMENT_RECORD.every((e) => e.origin_type === "DOCUMENT_RECORD"));
  assert.equal(r.events_by_origin.DOCUMENT_RECORD.length, 1);
  const invalid = analyzeTimelineConsistency({ facts: [{ id: "a", statement: "x", date: "2025-02-30" }, { id: "b", statement: "y", date: "昨天" }] });
  assert.equal(invalid.issue_counts.missing_or_invalid_date, 2);
  const seq = analyzeTimelineConsistency({ facts: [{ id: "a", statement: "事件甲", date: "2025-05-01" }, { id: "b", statement: "事件乙", date: "2025-04-01", sequence_after: ["a"] }] });
  assert.equal(seq.issue_counts.chronological_inversion, 1);
  assert.ok(timelineIssuesToAdverseFacts(r).length >= 3);
});

test("[timeline] TW 緊急期間警示（注入 as_of_date，決定性）；非 TW 跨境攔截", () => {
  const r = analyzeTimelineConsistency(leaseCase(), { as_of_date: "2026-12-19" });
  assert.equal(r.period_check.tw_period_check_blocked, false);
  assert.equal(r.urgent_period_warnings.length, 1);
  const w = r.urgent_period_warnings[0];
  assert.equal(w.candidate_end_date, "2026-12-21");
  assert.equal(w.remaining_days, 2);
  assert.equal(w.urgency, "approaching");
  assert.equal(w.execution_status, "RULE_ONLY");
  const over = analyzeTimelineConsistency(leaseCase(), { as_of_date: "2027-01-10" });
  assert.equal(over.urgent_period_warnings[0].urgency, "overdue");
  const far = analyzeTimelineConsistency(leaseCase(), { as_of_date: "2026-01-01" });
  assert.equal(far.urgent_period_warnings.length, 0);
  const noAsOf = analyzeTimelineConsistency(leaseCase(), {});
  assert.equal(noAsOf.urgent_period_warnings.length, 0);
  assert.equal(noAsOf.period_check.as_of_date_provided, false);
  const jp = analyzeTimelineConsistency(leaseCase({ jurisdiction: "JP" }), { as_of_date: "2026-12-19" });
  assert.equal(jp.period_check.tw_period_check_blocked, true);
  assert.equal(jp.period_check.calculations.length, 0);
  assert.equal(jp.urgent_period_warnings.length, 0);
  assert.ok(jp.period_check.cross_border_notice);
});

test("[master] 時間軸問題與緊急期間警示自動注入 adverse_facts，辯論第 4 輪可取得", async () => {
  const m = await runMasterBrain({ case: leaseCase(), options: { as_of_date: "2026-12-19" } }, ctx());
  const tl = m.adverse_facts.filter((a) => a.adverse_id.startsWith("adv-timeline-"));
  assert.ok(tl.some((a) => a.adverse_id.includes("chronological_inversion")));
  assert.ok(tl.some((a) => a.adverse_id.includes("missing_or_invalid_date")));
  assert.ok(tl.some((a) => a.adverse_id.includes("same_day_factual_contradiction")));
  assert.ok(tl.some((a) => a.adverse_id.includes("urgent")));
  const r4 = m.debate.rounds.find((r) => r.round === 4);
  const inR4 = r4.adverse_facts.filter((a) => a.basis === "timeline_consistency");
  assert.ok(inR4.length >= 4, JSON.stringify(r4.adverse_facts.map((a) => a.adverse_id)));
  assert.ok(inR4.every((a) => !a.description.startsWith("當事人／使用者提示")));
});

test("[determinism] Master Brain 連續 3 次執行，稽核快照 SHA-256 完全相同", async () => {
  const hashes = [];
  for (let i = 0; i < 3; i += 1) {
    const a = await runMasterBrainWithAudit({ case: leaseCase(), options: { as_of_date: "2026-12-19", include_prompt_bundle: i === 2 } }, ctx(), { maskPii: true, generatedAt: "2026-12-19T00:00:00Z" });
    hashes.push(a.audit_snapshot.snapshot_sha256);
  }
  assert.equal(hashes[0], hashes[1]);
  const s = await runMasterBrainWithAudit({ case: syntheticCase() }, ctx(), { generatedAt: "2026-12-19T00:00:00Z" });
  const s2 = await runMasterBrainWithAudit({ case: syntheticCase() }, ctx(), { generatedAt: "2026-12-19T00:00:00Z" });
  assert.equal(s.audit_snapshot.snapshot_sha256, s2.audit_snapshot.snapshot_sha256);
});
