/** Wave 10：模擬詰問演練、臺灣法院費用參考估算、整合前準備報告。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import {
  runHearingDrill, HEARING_DRILL_ROLES, runMasterBrain,
  estimateTwCourtFees, estimateCivilFirstInstanceFee, estimateCivilAppealFee, estimatePaymentOrderFee, estimateProvisionalAttachmentFee, estimateMediationFee,
  REFERENCE_ONLY_NOTICE, TW_FEE_PROCEDURES,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { ENGINES } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

async function noNetwork(fn) {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw new Error("blocked"); };
  try { const out = await fn(); return { out, calls }; } finally { globalThis.fetch = orig; }
}

const drillInput = {
  jurisdiction: "TW",
  case_type: "lease_deposit_repair",
  adverse_facts: [{ adverse_id: "adv-1", description: "承租人曾遲延給付租金（合成）" }],
  evidence_contradictions: [{ contradiction_id: "c-1", detail: "匯款紀錄與收據金額不一致（合成）", evidence_ids: ["e1", "e2"] }],
  burden_of_proof_matrix: { rows: [{ claim_id: "c1", statement: "請求返還押金（合成）", gaps: ["缺少押金支付紀錄"] }] },
  timeline_consistency: { issues: [{ issue_id: "tl-1", kind: "chronological_inversion", message: "付款日期早於簽約日期（合成）" }], urgent_period_warnings: [{ rule_id: "civil_appeal_20d", label: "民事上訴期間 20 日" }] },
};

function assertDrillGuards(d) {
  assert.deepEqual(d.roles_covered, ["judge", "prosecutor", "mediator", "opposing_counsel"]);
  for (const r of [...d.role_drills, d]) {
    assert.equal(r.no_deterministic_ruling_prediction, true);
    assert.equal(r.no_win_rate_prediction, true);
    assert.equal(r.requires_human_review, true);
    assert.ok(r.not_licensed_attorney_disclaimer.includes("並非由持牌律師"));
    assert.equal(r.execution_status, "RULE_ONLY");
    assert.equal(r.origin_type, "AI_INFERENCE");
    assert.equal(r.verification_status, "REQUIRES REVIEW");
  }
  for (const r of d.role_drills) {
    assert.ok(r.questions.length > 0);
    const rem = r.answer_risk_reminders;
    assert.ok(rem.perjury_prohibition_notice.includes("不得作偽證"));
    assert.ok(rem.admission_risk_warning.includes("自認"));
    assert.ok(rem.evidence_investigation_motions.directions.length > 0);
    assert.ok(rem.evidence_investigation_motions.decision_by.includes("當事人"));
  }
  const s = JSON.stringify(d);
  assert.ok(!/勝訴率\s*\d/.test(s));
  assert.ok(!/(必定|一定)勝訴/.test(s));
  assert.equal(HEARING_DRILL_ROLES.length, 4);
}

test("[drill] 四種角色都從不利事項、矛盾證據、舉證矩陣、時間軸產生問題與風險提醒", async () => {
  const { out: d, calls } = await noNetwork(async () => runHearingDrill(drillInput));
  assert.equal(calls, 0);
  assert.equal(d.input_source, "explicit_inputs");
  assertDrillGuards(d);
  for (const r of d.role_drills) {
    const kinds = new Set(r.questions.map((q) => q.source_kind));
    for (const k of ["adverse_fact", "evidence_contradiction", "burden_of_proof", "timeline", "period"]) assert.ok(kinds.has(k), r.role + " " + k);
  }
  const empty = runHearingDrill({});
  assertDrillGuards(empty);
});

test("[drill] 可直接接受 Master Brain 結果", async () => {
  const m = await runMasterBrain({ case: syntheticCase() }, ctx());
  const d = runHearingDrill(m);
  assert.equal(d.input_source, "master_brain_result");
  assert.ok(d.source_counts.adverse_facts > 0);
  assertDrillGuards(d);
  const only = runHearingDrill(m, { roles: ["judge"] });
  assert.deepEqual(only.roles_covered, ["judge"]);
});

function assertFeeLabels(x) {
  assert.equal(x.execution_status, "RULE_ONLY");
  assert.equal(x.verification_status, "REQUIRES REVIEW");
  assert.equal(x.reference_only_notice, "實際金額以司法院最新公告及法院裁定為準"); // Wave 14 依規格更新文字
  assert.equal(x.reference_only_notice, REFERENCE_ONLY_NOTICE);
  assert.equal(x.statute_text_pending_bot02, true);
  assert.equal(x.no_win_rate_prediction, true);
  assert.equal(x.requires_human_review, true);
  assert.ok(x.not_licensed_attorney_disclaimer);
}

test("[fees] 5 種程序都有透明計算過程與必要標示；可覆寫 fee_schedule", () => {
  assert.deepEqual([...TW_FEE_PROCEDURES], ["civil_first_instance", "civil_second_third_instance", "payment_order", "provisional_attachment", "mediation", "compulsory_execution"]);
  const all = estimateTwCourtFees({ claim_amount_twd: 1500000 });
  assertFeeLabels(all);
  for (const p of Object.values(all.procedures)) { assertFeeLabels(p); assert.ok(Array.isArray(p.breakdown)); }
  const first = all.procedures.civil_first_instance;
  assert.equal(first.estimated_fee_twd, 14500);
  assert.equal(first.breakdown.length, 3);
  assert.equal(first.breakdown.reduce((n, b) => n + b.subtotal, 0), 14500);
  assert.ok(first.breakdown.every((b) => b.formula));
  assert.equal(first.claim_amount_twd, 1500000);
  assert.equal(estimateCivilFirstInstanceFee({ claim_amount_twd: 50000 }).estimated_fee_twd, 1000);
  const second = estimateCivilAppealFee({ claim_amount_twd: 1500000 });
  assert.equal(second.estimated_fee_twd, 21750);
  assert.equal(second.multiplier, 1.5);
  assert.equal(estimateCivilAppealFee({ claim_amount_twd: 1500000 }, { instance: "third" }).instance, "third_instance");
  assert.equal(estimatePaymentOrderFee().estimated_fee_twd, 500);
  const pa = estimateProvisionalAttachmentFee();
  assert.equal(pa.estimated_fee_twd, 1000);
  assert.equal(pa.security_deposit_twd, null);
  assert.ok(pa.security_deposit_notice.includes("法院裁定"));
  assert.equal(estimateMediationFee({ claim_amount_twd: 300000 }).estimated_fee_twd, 1000); // Wave 14：依第 77-20 條校準
  const custom = estimateCivilFirstInstanceFee({ claim_amount_twd: 50000 }, { fee_schedule: { civil_progressive: [{ from: 0, up_to: 100000, base_fee: 1234 }] } });
  assert.equal(custom.estimated_fee_twd, 1234);
});

test("[fees] 非 TW 封鎖；金額缺漏、負數或無效時不捏造數字", () => {
  const jp = estimateTwCourtFees({ claim_amount_twd: 100000, jurisdiction: "JP" });
  assert.equal(jp.tw_fee_calculation_blocked, true);
  assert.ok(jp.cross_border_notice);
  assert.equal(jp.verification_status, "REQUIRES REVIEW");
  for (const p of Object.values(jp.procedures)) { assert.equal(p.tw_fee_calculation_blocked, true); assert.equal(p.estimated_fee_twd, null); }
  for (const fn of [estimateCivilFirstInstanceFee, estimateCivilAppealFee]) {
    assert.equal(fn({}).calculation_status, "claim_amount_missing");
    assert.equal(fn({}).estimated_fee_twd, null);
    assert.equal(fn({ claim_amount_twd: -5 }).calculation_status, "claim_amount_negative");
    assert.equal(fn({ claim_amount_twd: "很多" }).calculation_status, "claim_amount_invalid");
  }
  assert.equal(estimateMediationFee({ claim_amount_twd: -1 }).estimated_fee_twd, null);
});

test("[fees] 引擎 10 附 procedural_cost_reference：有金額、缺金額、非 TW", async () => {
  const e10 = ENGINES["10-settlement-negotiation"];
  let r = await e10.run(syntheticCase({ claim_amount_twd: 300000 }), ctx());
  assert.ok(!r.error);
  const p = r.output.procedural_cost_reference;
  assert.equal(p.procedures.civil_first_instance.estimated_fee_twd, 3000);
  assert.equal(p.guaranteed_settlement_amount, null);
  assert.equal(p.no_win_rate_prediction, true);
  assert.ok(!/勝訴率\s*\d|\d+\s*%\s*勝訴/.test(JSON.stringify(p)));
  r = await e10.run(syntheticCase(), ctx());
  assert.equal(r.output.procedural_cost_reference.claim_amount_missing, true);
  assert.equal(r.output.procedural_cost_reference.procedures.civil_first_instance.estimated_fee_twd, null);
  r = await e10.run(syntheticCase({ jurisdiction: "JP", claim_amount_twd: 300000 }), ctx());
  assert.equal(r.output.procedural_cost_reference.tw_fee_calculation_blocked, true);
});

test("[report] REASONING_READINESS_REPORT.md 存在且包含必要章節", () => {
  const path = new URL("../../modules/ai-lawyer/reasoning/docs/REASONING_READINESS_REPORT.md", import.meta.url);
  assert.ok(existsSync(path));
  const s = readFileSync(path, "utf8");
  for (const h of ["模組清單", "匯出 API", "Bot 02", "Bot 04", "測試結果", "15 項驗收"]) assert.ok(s.includes(h), h);
  for (const st of s.match(/\| *(CONFIRMED|NOT VERIFIED|REQUIRES TEST|BLOCKED|REQUIRES REVIEW|PENDING) *\|/g) || []) assert.ok(st);
});
