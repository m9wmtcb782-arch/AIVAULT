/** AIVAULT AI Lawyer — Bot 04 Wave 7 unit tests. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as W from "../contracts/wave7-contracts.js";
import * as W3 from "../contracts/wave3-contracts.js";
import * as F from "../contracts/wave4-contracts.js";
import * as O from "../contracts/wave6-contracts.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FE = join(HERE, "..");
const ROOT = join(FE, "..", "..", "..");
const SNAP = "/workspace/wave8-inspect/b02-periods-w13.json"; // Bot 02 Wave 13 (7b5d6076), extracted via git show

const EXPECTED = {
  "B0000001:125": "c7861e08ff8c6854bb95281afaa6b5438698d15db5e70fb194ccda925c3f650a",
  "B0000001:126": "8aff67f8eaeda9514f47486c17190b76dbc3aa12985bd2a50700d73d4e895139",
  "B0000001:127": "e09c0077e777bbd019341b1792da3a14ef3f8946e3f562fc029055a85e370736",
  "B0000001:197": "8aeb25a52919b20a6b6c629f496e113f96d780a26b58ee46655dcf7516974d93",
  "B0010001:440": "a3fde28f8ab71f82603cbfcb8175c3d4c093eac78eecbdfbf157acf0219808a6",
  "B0010001:516": "e94a78987b69bec9c0363fc15a3e8fe6f6dd7a0b14a0360838bbdf9a80d3fbcf",
  "C0010001:237": "3c97d78ed8c73163f8863b0302f88ac3c1eda63d7411f2687826d646d1055687",
  "C0010001:349": "53440837a28817cf7d6572458e08524c5b32cf23829a894b69969dd4070f9cb5",
  "A0030020:14": "d01e2d577115f3d70e78eff03525226bf7d2501235186898e2e053e61e2dfa0b",
  "A0030154:106": "4089587ea2124ef00c79f87f0b05695e2764c13c90f96e451465347f8498a233",
  "B0010001:487": "a6e672811e90223611154e4d1103ec34e54a6d065992430310ebdda22f41f050",
  "C0010001:406": "eb9424e5217ad22acf4af39bb6188821bed08ae46c8fc098b26b320501deaf48",
};

test("all 10 core period statutes map to rules with verbatim Bot 02 Wave 11 SHA-256 and NOT VERIFIED markers", () => {
  assert.equal(W.CORE_PERIOD_STATUTE_KEYS.length, 12); // Wave 8: Bot 02 Wave 13 snapshot
  const covered = new Set();
  for (const [rule, keys] of Object.entries(W.PERIOD_RULE_STATUTES)) {
    assert.ok(rule in W3.TW_STATUTORY_PERIOD_RULES, rule);
    for (const k of keys) {
      covered.add(k);
      const p = W.periodStatuteProvenance(rule, "TW");
      const a = p.articles.find((x) => x.key === k);
      assert.equal(a.content_sha256, EXPECTED[k], k);
      assert.equal(a.content_sha256.length, 64);
      assert.equal(p.execution_status, "RULE_ONLY");
      assert.equal(p.verification_marker, "NOT VERIFIED（待公報人工複核）");
    }
  }
  assert.deepEqual([...covered].sort(), Object.keys(EXPECTED).sort());
  assert.equal(W.PERIOD_STATUTES_SNAPSHOT.snapshot_sha256, "e4f197d8c5241a39d0f958e65541774e3c0618009b2c07516b1a912a00d01ef2");
  if (existsSync(SNAP)) {
    const snap = JSON.parse(readFileSync(SNAP, "utf8"));
    assert.equal(snap.articles.length, 12);
    for (const a of snap.articles) {
      assert.equal(W.PERIOD_STATUTES_SNAPSHOT.articles[a.pcode + ":" + a.article_key].content_sha256, a.content_sha256);
      assert.equal(createHash("sha256").update(a.article_content, "utf8").digest("hex"), a.content_sha256);
    }
    assert.equal(snap.snapshot_sha256, W.PERIOD_STATUTES_SNAPSHOT.snapshot_sha256);
  }
});

test("interlocutory appeal 10-day is in the Bot 02 Wave 13 snapshot (12/12) and stays NOT VERIFIED", () => {
  const p = W.periodStatuteProvenance("interlocutory_appeal_10d", "TW");
  assert.equal(p.snapshot_status, "IN_SNAPSHOT");
  assert.equal(p.verification_status, "NOT VERIFIED");
  assert.deepEqual(p.articles.map((a) => a.citation), ["民事訴訟法第 487 條", "刑事訴訟法第 406 條"]);
  assert.deepEqual(p.articles.map((a) => a.content_sha256), ["a6e672811e90223611154e4d1103ec34e54a6d065992430310ebdda22f41f050", "eb9424e5217ad22acf4af39bb6188821bed08ae46c8fc098b26b320501deaf48"]);
});

test("period provenance respects non-TW jurisdiction lock", () => {
  for (const j of ["US", "JP", "EU", "SG"]) {
    const p = W.periodStatuteProvenance("civil_general_15y", j);
    assert.equal(p.locked, true);
    assert.deepEqual(p.articles, []);
  }
  const html = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
  assert.ok(html.includes('id="ailTwPeriodProvenance"'));
});

test("3 demo cases are labelled fictional, contain no PII, and never CONFIRMED", () => {
  assert.deepEqual(W.DEMO_CASES.map((c) => c.button_label), ["勞資欠薪", "租賃押金", "商事契約違約", "刑法｜過失傷害告訴", "民法｜侵權損害賠償"]);
  assert.equal(W.DEMO_LABEL, "範例資料（虛構，非真實判例）");
  for (const d of W.DEMO_CASES) {
    const c = W.getDemoCase(d.demo_id);
    assert.ok(c.case_summary.includes(W.DEMO_LABEL));
    assert.equal(c.attribution.origin_type, "CLIENT_STATEMENT");
    assert.equal(c.attribution.verification_status, "NOT VERIFIED");
    assert.ok(c.facts.every((f) => f.origin_type === "CLIENT_STATEMENT" && f.verification_status === "NOT VERIFIED" && f.demo_label === W.DEMO_LABEL));
    assert.ok(c.timeline.every((e) => e.status === "待確認" && e.verification_status === "NOT VERIFIED"));
    assert.deepEqual(W.findPiiLike(c), []);
    assert.equal(W.containsConfirmedStatus(c), false);
  }
  const html = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
  assert.ok(html.includes('id="ailDemoBar"'));
  assert.ok(html.includes("範例資料（虛構，非真實判例）"));
  assert.equal((html.match(/data-demo-case="/g) || []).length, 5);
  assert.ok(html.includes('id="ailDemoReset"'));
});

test("demo cases populate timeline alerts, red flags (downgraded), opponent analysis, category, fee and limitation", () => {
  for (const d of W.DEMO_CASES) {
    const c = W.getDemoCase(d.demo_id);
    const alerts = F.analyzeTimelineAlerts(c.timeline, { jurisdiction: "TW", as_of_date: "2026-12-26", period: c.limitation });
    assert.ok(alerts.issues.length >= 1, d.demo_id + " timeline issue");
    assert.ok(alerts.urgent_period_warnings.length >= 1, d.demo_id + " urgent");
    const rf = F.reviewContractRedFlags(c.contract_text, { tier: null });
    assert.ok(rf.finding_count >= 1, d.demo_id + " red flags");
    assert.equal(rf.downgraded, true);
    const ob = O.analyzeOpponentBrief({ opponent_brief: { brief_text: c.opponent_brief.text, brief_type: c.opponent_brief.brief_type, source: "pasted" }, our_timeline: c.timeline, our_facts: c.facts });
    assert.ok(ob.opponent_claims.length >= 1);
    assert.ok(ob.opponent_cited_authorities.length >= 1);
    assert.ok(ob.opponent_cited_authorities.every((a) => a.verification_status === "NOT VERIFIED"));
    assert.ok(ob.conflicts_with_our_case.length >= 1);
    assert.ok(ob.rebuttal_angles.length >= 1);
    assert.equal(ob.no_win_rate_prediction, true);
    assert.ok(O.getIssueTaxonomy(c.issue_category), c.issue_category);
    assert.ok(c.limitation.rule_id in W3.TW_STATUTORY_PERIOD_RULES);
    assert.ok(F.COURT_FEE_TYPES.some((t) => t.id === c.fee.type));
    assert.ok(Number(c.fee.amount) > 0);
  }
  assert.equal(W.getDemoCase("commercial_contract_breach").issue_category, "commercial_contract_breach");
});

test("reset wiring and no network/secrets in Wave 7 modules", () => {
  const ctrl = readFileSync(join(FE, "ui/wave7-controller.js"), "utf8");
  assert.ok(ctrl.includes("function resetDemo"));
  assert.ok(ctrl.includes("wave2.clearTimeline"));
  for (const f of ["contracts/wave7-contracts.js", "ui/wave7-controller.js"]) {
    const s = readFileSync(join(FE, f), "utf8");
    assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(s), f);
    assert.ok(!/(api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}/i.test(s), f);
  }
});
