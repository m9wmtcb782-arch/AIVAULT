/** AIVAULT AI Lawyer — criminal & civil demo cases + demo bar contrast (Bot 04). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as W from "../contracts/wave7-contracts.js";
import * as W3 from "../contracts/wave3-contracts.js";
import * as F from "../contracts/wave4-contracts.js";
import * as O from "../contracts/wave6-contracts.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FE = join(HERE, "..");
const ROOT = join(FE, "..", "..", "..");
const NEW = { criminal_negligent_injury: "criminal_complaint_6m", civil_tort_damages: "civil_tort_2y_10y" };

test("5 demo cases total, criminal and civil demos present and labelled 去識別化虛構範例", () => {
  assert.equal(W.DEMO_CASES.length, 5);
  const html = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
  for (const id of Object.keys(NEW)) {
    assert.ok(html.includes('data-demo-case="' + id + '"'), id);
    const c = W.getDemoCase(id, "2026-12-26");
    assert.ok(c.case_summary.includes("【去識別化虛構範例】"));
    assert.ok(c.case_summary.includes(W.DEMO_LABEL));
    assert.ok(c.evidence_checklist.length >= 4);
    assert.equal(c.limitation.rule_id, NEW[id]);
    assert.ok(c.limitation.rule_id in W3.TW_STATUTORY_PERIOD_RULES);
    assert.ok(O.getIssueTaxonomy(c.issue_category), c.issue_category);
    assert.deepEqual(W.findPiiLike(c), []);
    assert.equal(W.containsConfirmedStatus(c), false);
    assert.ok(c.facts.every((f) => f.verification_status === "NOT VERIFIED"));
  }
  assert.ok(html.includes("刑法｜過失傷害告訴") && html.includes("民法｜侵權損害賠償"));
  assert.ok(html.includes('id="ailDemoReset"'));
  assert.ok(!html.includes("林明遠"));
  assert.ok(html.includes("AIVAULT AI 法律顧問"));
});

test("criminal demo: 刑法 284 / 刑訴 237, urgent 18 days, opponent denial, timeline issue", () => {
  const c = W.getDemoCase("criminal_negligent_injury", "2026-12-26");
  assert.ok(c.case_summary.includes("刑法第 284 條") && c.case_summary.includes("刑事訴訟法第 237 條"));
  const a = F.analyzeTimelineAlerts(c.timeline, { jurisdiction: "TW", as_of_date: "2026-12-26", period: c.limitation });
  assert.deepEqual(a.urgent_period_warnings.map((u) => u.remaining_days), [18]);
  assert.ok(a.issues.length >= 1);
  assert.ok(c.opponent_brief.text.includes("否認超速") && c.opponent_brief.text.includes("否認闖紅燈"));
  const p = W.periodStatuteProvenance("criminal_complaint_6m", "TW");
  assert.equal(p.articles[0].citation, "刑事訴訟法第 237 條");
  assert.equal(p.verification_status, "NOT VERIFIED");
});

test("civil demo: 民法 184 / 197, 民訴 77-13 fee, urgent, opponent reply", () => {
  const c = W.getDemoCase("civil_tort_damages", "2026-12-26");
  assert.ok(c.case_summary.includes("民法第 184 條") && c.case_summary.includes("民法第 197 條") && c.case_summary.includes("民事訴訟法第 77-13 條"));
  assert.equal(c.fee.type, "civil_first_property");
  assert.equal(c.fee.amount, "360000");
  const a = F.analyzeTimelineAlerts(c.timeline, { jurisdiction: "TW", as_of_date: "2026-12-26", period: c.limitation });
  assert.ok(a.urgent_period_warnings.length >= 1 && a.urgent_period_warnings.every((u) => u.remaining_days <= 30));
  assert.ok(a.issues.length >= 1);
  const ob = O.analyzeOpponentBrief({ opponent_brief: { brief_text: c.opponent_brief.text, brief_type: "answer", source: "pasted" }, our_timeline: c.timeline, our_facts: c.facts });
  assert.ok(ob.opponent_claims.length >= 1 && ob.conflicts_with_our_case.length >= 1);
  assert.equal(W.periodStatuteProvenance("civil_tort_2y_10y", "TW").articles[0].citation, "民法第 197 條");
});

test("new demos: relative dates follow browser today; red flags downgraded; evidence checklist rendered; reset wired", () => {
  for (const id of Object.keys(NEW)) {
    const raw = W.DEMO_CASES.find((d) => d.demo_id === id);
    const c = W.getDemoCase(id, "2027-06-15");
    const shift = W.demoDateShiftDays("2027-06-15");
    assert.equal(c.demo_reference_date, "2027-06-15");
    assert.equal(c.limitation.dates.knowledge_date, W.shiftDemoDatesInText(raw.limitation.dates.knowledge_date, shift));
    const rf = F.reviewContractRedFlags(c.contract_text, { tier: null });
    assert.ok(rf.finding_count >= 1 && rf.downgraded === true);
  }
  const ctrl = readFileSync(join(FE, "ui/wave7-controller.js"), "utf8");
  assert.ok(ctrl.includes("data-demo-evidence"));
  assert.ok(ctrl.includes("function resetDemo"));
});

function lum(hex) { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }
function ratio(a, b) { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }

test("demo bar uses dark theme with WCAG AA contrast", () => {
  const css = readFileSync(join(FE, "styles/ai-lawyer.css"), "utf8");
  assert.ok(!css.includes("background: #faf5ff"));
  assert.ok(css.includes("background: #182034; color: #eef2ff;"));
  assert.ok(ratio("#eef2ff", "#182034") >= 7);
  assert.ok(ratio("#cbd5e1", "#182034") >= 7);
  assert.ok(ratio("#eef2ff", "#1f2a44") >= 7);
  assert.ok(ratio("#fecaca", "#1f2a44") >= 4.5);
  assert.ok(ratio("#ffffff", "#6d28d9") >= 4.5);
});
