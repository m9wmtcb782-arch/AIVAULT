/** AIVAULT AI Lawyer — Bot 04 Wave 4 unit tests. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as W from "../contracts/wave4-contracts.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const HTML = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
const CTRL = readFileSync(join(HERE, "..", "ui", "wave4-controller.js"), "utf8");
const APP = readFileSync(join(HERE, "..", "app.js"), "utf8");

/* 1. contract red flags */
test("10 red-flag rules match Bot 03 Wave 9 ids and titles", () => {
  assert.deepEqual(W.TW_CONTRACT_REDFLAG_RULES.map((r) => [r.rule_id, r.label]), [
    ["excessive_liquidated_damages", "過高違約金"], ["unilateral_exemption", "片面免責"], ["unfair_non_compete", "不當競業"],
    ["unilateral_arbitrary_termination", "單方任意解約"], ["unfavorable_jurisdiction_clause", "不利合意管轄"], ["blank_promissory_note_auth", "空白本票授權"],
    ["missing_essential_terms", "缺日期／簽章／金額"], ["auto_renewal_trap", "自動續約陷阱"], ["excessive_nda_pii_clause", "過度保密／個資條款"],
    ["waiver_of_statutory_defenses", "放棄法定抗辯權"],
  ]);
});

test("red-flag scan reports severity, excerpt and revision direction; results are RULE_ONLY / AI_INFERENCE / REQUIRES REVIEW", () => {
  const text = "簽約日期 2025年1月2日，金額新臺幣100,000元，立契約書人簽名。乙方逾期每日按日計付違約金百分之五。甲方概不負責。契約期滿自動續約。乙方放棄一切抗辯。";
  const r = W.reviewContractRedFlags(text, { tier: "CONFIRMED_EVIDENCE" });
  for (const id of ["excessive_liquidated_damages", "unilateral_exemption", "auto_renewal_trap", "waiver_of_statutory_defenses"]) assert.ok(r.triggered_rules.includes(id), id);
  assert.ok(!r.triggered_rules.includes("missing_essential_terms"));
  const f = r.findings.find((x) => x.rule_id === "unilateral_exemption");
  assert.equal(f.risk_level, "high");
  assert.ok(f.matched_excerpt.includes("概不負責"));
  assert.ok(f.revision_direction.length > 0);
  for (const x of [r, ...r.findings]) {
    assert.equal(x.execution_status, "RULE_ONLY");
    assert.equal(x.origin_type, "AI_INFERENCE");
    assert.equal(x.verification_status, "REQUIRES REVIEW");
  }
  assert.equal(r.downgraded, false);
});

test("unconfirmed DISPLAY_IMAGE / OCR_RESULT / manual text is downgraded with mandatory warning", () => {
  for (const tier of ["DISPLAY_IMAGE", "OCR_RESULT", null]) {
    const r = W.reviewContractRedFlags("甲方概不負責。", { tier });
    assert.equal(r.evidence_confirmed, false);
    assert.equal(r.downgraded, true);
    assert.equal(r.downgraded_reason, W.UNCONFIRMED_EVIDENCE_WARNING);
    assert.equal(r.verification_status, "REQUIRES REVIEW");
  }
  assert.ok(CTRL.includes("data-unconfirmed-downgrade"));
  assert.ok(CTRL.includes("ruleBadgesHtml()"));
  const badges = W.ruleBadgesHtml();
  assert.ok(badges.includes("RULE_ONLY") && badges.includes('data-origin="AI_INFERENCE"') && badges.includes("REQUIRES REVIEW"));
  assert.ok(!badges.includes("CONFIRMED"));
});

/* 2. timeline alerts */
test("timeline detects chronological inversion, same-day contradiction and missing dates", () => {
  const a = W.analyzeTimelineAlerts([
    { id: "a", date: "2025-03-01", title: "簽約" },
    { id: "b", date: "2025-02-01", title: "收到存證信函" },
    { id: "c", date: "2025-04-01", title: "對方付款" },
    { id: "d", date: "2025-04-01", title: "對方未付款" },
    { id: "e", date: "", title: "日期不明事件" },
  ], { jurisdiction: "TW" });
  assert.ok(a.issue_counts.chronological_inversion >= 1);
  assert.equal(a.issue_counts.same_day_factual_contradiction, 1);
  assert.equal(a.issue_counts.missing_or_invalid_date, 1);
  for (const i of a.issues) { assert.equal(i.origin_type, "AI_INFERENCE"); assert.equal(i.verification_status, "REQUIRES REVIEW"); }
});

test("≤30-day urgent statutory period warning only for TW and only with as_of_date", () => {
  const period = { rule_id: "civil_appeal_20d", dates: { service_date: "2026-12-10" } }; // candidate end 2026-12-30
  const tw = W.analyzeTimelineAlerts([], { jurisdiction: "TW", as_of_date: "2026-12-19", period });
  assert.equal(tw.urgent_period_warnings.length, 1);
  assert.equal(tw.urgent_period_warnings[0].remaining_days, 11);
  assert.equal(tw.urgent_period_warnings[0].is_final_legal_deadline, false);
  const far = W.analyzeTimelineAlerts([], { jurisdiction: "TW", as_of_date: "2026-01-01", period });
  assert.equal(far.urgent_period_warnings.length, 0);
  const us = W.analyzeTimelineAlerts([], { jurisdiction: "US", as_of_date: "2026-12-19", period });
  assert.equal(us.urgent_period_warnings.length, 0);
  assert.equal(us.period_check.tw_period_check_blocked, true);
});

test("alert bar sits at top of Case Timeline and offers jump to Round 4", () => {
  const i = HTML.indexOf("<h3>案件時間軸</h3>");
  const j = HTML.indexOf('id="ailTimelineAlerts"');
  const k = HTML.indexOf('id="ailTimelineForm"');
  assert.ok(i > 0 && j > i && k > j);
  assert.ok(CTRL.includes("前往第 4 輪：證據重新檢查"));
  assert.ok(CTRL.includes('details.ail-round[data-round="4"]'));
  assert.ok(CTRL.includes("round.open = true"));
});

/* 3. drill */
test("4 drill roles with perjury and admission-risk warnings", () => {
  assert.deepEqual(W.DRILL_ROLES.map((r) => r.label), ["法官", "檢察官", "調解委員", "對造律師"]);
  for (const r of W.DRILL_ROLES) {
    const d = W.getDrill(r.id);
    assert.ok(d.questions.length >= 1);
    assert.equal(d.execution_status, "RULE_ONLY");
    assert.equal(d.perjury_warning, "回答演練問題時只能陳述自己真實經歷與有依據的內容；不得作偽證、不得教唆他人偽證，也不得捏造或修改陳述以迎合問題。");
    assert.equal(d.admission_risk_warning, W.ADMISSION_RISK_WARNING);
    assert.ok(d.questions.length >= 1);
  }
  assert.ok(HTML.includes("data-perjury-warning") && HTML.includes("data-admission-warning"));
  const withMaterial = W.getDrill("opposing_counsel", { adverse_facts: [{ adverse_id: "a1", description: "曾同意延期" }] });
  assert.equal(withMaterial.questions[0].question, "你剛才提到的內容，和「曾同意延期」是否矛盾？請具體回答是或不是，並說明依據。");
  assert.equal(W.getDrill("judge").questions[0].source_kind, "general");
  const ans = W.recordDrillAnswer("judge", "jg-1", "回答");
  assert.equal(ans.origin_type, "CLIENT_STATEMENT");
  assert.equal(ans.verification_status, "NOT VERIFIED");
});

/* 4. court fees */
test("Taiwan court fee brackets follow 民事訴訟法 第 77-13/77-14/77-16/77-20 條", () => {
  assert.equal(W.calculateCourtFee("civil_first_property", 100000).fee, 1000);
  assert.equal(W.calculateCourtFee("civil_first_property", 100001).fee, 1100);
  assert.equal(W.calculateCourtFee("civil_first_property", 150000).fee, 1500);
  assert.equal(W.calculateCourtFee("civil_first_property", 1000000).fee, 10000);
  assert.equal(W.calculateCourtFee("civil_first_property", 1500000).fee, 14500);
  assert.equal(W.calculateCourtFee("civil_first_property", 20000000).fee, 171000);
  assert.equal(W.calculateCourtFee("civil_first_non_property", null).fee, 3000);
  assert.equal(W.calculateCourtFee("appeal_property", 150000).fee, 2250);
  assert.equal(W.calculateCourtFee("appeal_non_property", null).fee, 4500);
  // Bot 03 Wave 10 legacy schedule (explicit option)
  assert.equal(W.calculateCourtFee("mediation_property", 99999, { schedule: "bot03_wave10_reference" }).fee, 1000);
  assert.equal(W.calculateCourtFee("mediation_property", 100000, { schedule: "bot03_wave10_reference" }).fee, 1000);
  assert.equal(W.calculateCourtFee("mediation_property", 100001, { schedule: "bot03_wave10_reference" }).fee, 2000);
  assert.equal(W.calculateCourtFee("mediation_property", 500001, { schedule: "bot03_wave10_reference" }).fee, 3000);
  assert.equal(W.calculateCourtFee("mediation_property", 1000001, { schedule: "bot03_wave10_reference" }).fee, 5000);
  assert.equal(W.calculateCourtFee("payment_order", null).fee, 500);
  assert.equal(W.calculateCourtFee("provisional_attachment", null).fee, 1000);
  // statute text schedule = Bot 03 Wave 14 calibrated default
  assert.equal(W.DEFAULT_FEE_SCHEDULE, "statute_77_20");
  assert.equal(W.calculateCourtFee("mediation_property", 99999).fee, 0);
  assert.equal(W.calculateCourtFee("mediation_property", 100000).fee, 1000);
  assert.equal(W.calculateCourtFee("mediation_property", 1000000).fee, 2000);
  assert.equal(W.calculateCourtFee("mediation_property", 5000000).fee, 3000);
  assert.equal(W.calculateCourtFee("mediation_property", 10000000).fee, 5000);
  const st = { schedule: "statute_77_20" };
  assert.equal(W.calculateCourtFee("mediation_property", 99999, st).fee, 0);
  assert.equal(W.calculateCourtFee("mediation_property", 100000, st).fee, 1000);
  assert.equal(W.calculateCourtFee("mediation_property", 1000000, st).fee, 2000);
  assert.equal(W.calculateCourtFee("mediation_property", 5000000, st).fee, 3000);
  assert.equal(W.calculateCourtFee("mediation_property", 10000000, st).fee, 5000);
  assert.equal(W.calculateCourtFee("mediation_non_property", null).fee, 0);
  assert.equal(W.calculateCourtFee("civil_first_property", "").calculation_status, "NOT_COMPUTED_MISSING_AMOUNT");
});

test("court fee locks outside TW and always carries the Judicial Yuan disclaimer", () => {
  for (const j of ["US", "JP", "EU", "SG"]) {
    const r = W.calculateCourtFee("civil_first_property", 150000, { jurisdiction: j });
    assert.equal(r.locked, true);
    assert.equal(r.fee, null);
    assert.ok(r.lock_notice.includes("非臺灣法域"));
    assert.equal(r.disclaimer, "僅供參考，實際金額以司法院最新標準與法院裁定為準");
  }
  const tw = W.calculateCourtFee("civil_first_property", 150000, { jurisdiction: "TW" });
  assert.equal(tw.locked, false);
  assert.equal(tw.disclaimer, "僅供參考，實際金額以司法院最新標準與法院裁定為準");
  assert.equal(tw.execution_status, "RULE_ONLY");
  assert.ok(CTRL.includes('$("ailFeeType").disabled = locked'));
});

/* 5. offline preview transport */
test("offline preview skips health probe; multiplexer and direct stay unchanged", () => {
  assert.equal(W.resolvePreviewTransport("?transport=offline", "example.github.io").offline, true);
  assert.equal(W.resolvePreviewTransport("", "127.0.0.1").offline, true);
  assert.equal(W.resolvePreviewTransport("", "localhost").offline, true);
  assert.deepEqual(W.resolvePreviewTransport("?transport=multiplexer", "127.0.0.1"), { transport: "multiplexer", offline: false, reason: "explicit_multiplexer" });
  assert.deepEqual(W.resolvePreviewTransport("?transport=direct", "127.0.0.1"), { transport: "direct", offline: false, reason: "explicit_direct" });
  assert.equal(W.resolvePreviewTransport("", "example.github.io").transport, "offline"); // Wave 8: *.github.io defaults to offline
  assert.ok(APP.includes("if (previewTransport.offline)"));
  assert.ok(APP.includes("api.health({ timeoutMs: 8000 })"));
});

test("Wave 4 adds no secrets and no network calls in logic modules", () => {
  const src = readFileSync(join(HERE, "..", "contracts", "wave4-contracts.js"), "utf8") + CTRL;
  assert.ok(!/(api[_-]?key|secret|password|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}/i.test(src));
  assert.ok(!/\bfetch\s*\(/.test(src));
});
