/** AIVAULT AI Lawyer — Bot 04 Wave 8 unit tests. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import * as W7 from "../contracts/wave7-contracts.js";
import * as F from "../contracts/wave4-contracts.js";
import * as O from "../contracts/wave6-contracts.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FE = join(HERE, "..");
const ROOT = join(FE, "..", "..", "..");
const BOUNDARIES = [4999, 5000, 5001, 5050, 5100, 100001, 1000000];

function gitShow(ref) {
  try { return execFileSync("git", ["show", ref], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 50 * 1024 * 1024 }); }
  catch (_) { return null; }
}

/** Extract Bot 03 reasoning module tree from origin (read-only) so its estimator can be imported. */
async function loadBot03() {
  const ref = "origin/feat/ai-lawyer-bot03-reasoning";
  let files;
  try { files = execFileSync("git", ["ls-tree", "-r", "--name-only", ref, "modules/ai-lawyer/reasoning"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").filter((f) => f.endsWith(".mjs")); }
  catch (_) { return null; }
  if (!files.length) return null;
  const dir = mkdtempSync(join(tmpdir(), "bot04-w8-b03-"));
  for (const f of files) { const p = join(dir, f); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, gitShow(ref + ":" + f)); }
  return import(pathToFileURL(join(dir, "modules/ai-lawyer/reasoning/rules/tw-court-fee-estimator.mjs")).href);
}

test("Wave 8 execution fee: 強制執行法 28-2 ceil-to-100 x 0.7 boundaries, exempt < 5000, rounding_basis, REQUIRES REVIEW", () => {
  const expected = { 4999: 0, 5000: 35, 5001: 35.7, 5050: 35.7, 5100: 35.7, 100001: 700.7, 1000000: 7000 };
  for (const a of BOUNDARIES) {
    const r = O.estimateCompulsoryExecutionFee(a);
    const c = F.calculateCourtFee("compulsory_execution", a);
    assert.equal(r.estimated_fee_twd, expected[a], "exec " + a);
    assert.equal(c.fee, expected[a], "card exec " + a);
    assert.equal(r.exempt, a < 5000);
    assert.equal(r.rounding_basis.rounding_method, "ceil_to_100");
    assert.equal(r.rounding_basis.applied, a >= 5000);
    assert.equal(r.rounding_basis.units_of_100, a < 5000 ? 0 : Math.ceil(a / 100));
    assert.equal(c.rounding_basis.formula, r.rounding_basis.formula);
    assert.equal(c.verification_status, "REQUIRES REVIEW");
    assert.equal(c.execution_status, "RULE_ONLY");
  }
  assert.equal(O.estimateCompulsoryExecutionFee(5001).rounding_basis.formula, "ceil(5001 / 100) × 0.7 = 51 × 0.7 = 35.7");
  assert.equal(O.estimateCompulsoryExecutionFee(null, { non_monetary_execution: true }).estimated_fee_twd, 3000);
});

test("Wave 8 civil fee: 民事訴訟法 77-13 / 77-16 萬元進位 boundaries and rounding_basis", () => {
  const first = { 4999: 1000, 5000: 1000, 5001: 1000, 5050: 1000, 5100: 1000, 100001: 1100, 1000000: 10000 };
  for (const a of BOUNDARIES) {
    const c1 = F.calculateCourtFee("civil_first_property", a);
    const c2 = F.calculateCourtFee("appeal_property", a);
    assert.equal(c1.fee, first[a], "first " + a);
    assert.equal(c2.fee, Math.round(first[a] * 1.5), "appeal " + a);
    assert.equal(c1.rounding_basis.rounding_unit_twd, 10000);
    assert.equal(c1.rounding_basis.rounding_method, "ceil_per_10000_within_each_bracket");
    assert.match(c2.rounding_basis.appeal_rule, /第 77-16 條/);
  }
  assert.deepEqual(F.calculateCourtFee("civil_first_property", 100001).rounding_basis.units_by_tier, [{ tier: 2, portion: 1, units_of_10000: 1 }]);
});

test("Wave 8 fee parity with Bot 03 Wave 19 estimator (fee and rounding_basis verbatim)", async (t) => {
  const B = await loadBot03();
  if (!B) { t.skip("origin/feat/ai-lawyer-bot03-reasoning not available locally"); return; }
  for (const a of [...BOUNDARIES, 1, 99999, 100000, 1000001, 1005000, 1234567, 10000001, 123456789]) {
    const be = B.estimateCompulsoryExecutionFee({ execution_amount_twd: a });
    const fe = O.estimateCompulsoryExecutionFee(a);
    assert.equal(fe.estimated_fee_twd, be.estimated_fee_twd, "exec fee " + a);
    assert.deepEqual(fe.rounding_basis, be.rounding_basis, "exec rounding_basis " + a);
    assert.equal(F.calculateCourtFee("compulsory_execution", a).fee, be.estimated_fee_twd);
    const b1 = B.estimateCivilFirstInstanceFee({ claim_amount_twd: a });
    const f1 = F.calculateCourtFee("civil_first_property", a);
    assert.equal(f1.fee, b1.estimated_fee_twd, "first fee " + a);
    assert.deepEqual(f1.rounding_basis, b1.rounding_basis, "first rounding_basis " + a);
    const b2 = B.estimateCivilAppealFee({ claim_amount_twd: a });
    const f2 = F.calculateCourtFee("appeal_property", a);
    assert.equal(f2.fee, b2.estimated_fee_twd, "appeal fee " + a);
    assert.deepEqual(f2.rounding_basis, b2.rounding_basis, "appeal rounding_basis " + a);
  }
});

test("Wave 8 period provenance: 12/12 articles from Bot 02 Wave 13 snapshot, 抗告 NOT VERIFIED (not PENDING)", () => {
  assert.equal(W7.CORE_PERIOD_STATUTE_KEYS.length, 12);
  assert.equal(W7.PERIOD_STATUTES_SNAPSHOT.snapshot_sha256, "e4f197d8c5241a39d0f958e65541774e3c0618009b2c07516b1a912a00d01ef2");
  const p = W7.periodStatuteProvenance("interlocutory_appeal_10d", "TW");
  assert.equal(p.snapshot_status, "IN_SNAPSHOT");
  assert.equal(p.verification_marker, "NOT VERIFIED（待公報人工複核）");
  assert.ok(!JSON.stringify(p).includes("PENDING"));
  const raw = gitShow("7b5d6076:data/ai-lawyer/verified-period-statutes-snapshot.json");
  if (raw) {
    const snap = JSON.parse(raw);
    assert.equal(snap.snapshot_sha256, W7.PERIOD_STATUTES_SNAPSHOT.snapshot_sha256);
    assert.equal(snap.articles.length, 12);
    for (const a of snap.articles) {
      const k = a.pcode + ":" + a.article_key;
      assert.equal(W7.PERIOD_STATUTES_SNAPSHOT.articles[k].content_sha256, a.content_sha256, k);
      assert.equal(createHash("sha256").update(a.article_content, "utf8").digest("hex"), a.content_sha256, k + " recomputed");
    }
  }
  const covered = new Set(Object.values(W7.PERIOD_RULE_STATUTES).flat());
  assert.equal(covered.size, 12);
  for (const rule of Object.keys(W7.PERIOD_RULE_STATUTES)) {
    const q = W7.periodStatuteProvenance(rule, "TW");
    assert.ok(q.articles.length >= 1 && q.articles.every((a) => /^[a-f0-9]{64}$/.test(a.content_sha256) && a.snapshot_status === "IN_SNAPSHOT"), rule);
  }
  const ctrl = readFileSync(join(FE, "ui/wave7-controller.js"), "utf8");
  assert.ok(ctrl.includes("Bot 02 Wave 13 期間法條快照"));
});

test("Wave 8 demo cases: dates shift relative to browser today, urgent alerts evergreen, fictional labels kept", () => {
  assert.equal(W7.DEMO_DATE_ANCHOR, "2026-12-26");
  const baseline = {};
  for (const d of W7.DEMO_CASES) {
    const c0 = W7.getDemoCase(d.demo_id, "2026-12-26");
    baseline[d.demo_id] = F.analyzeTimelineAlerts(c0.timeline, { jurisdiction: "TW", as_of_date: "2026-12-26", period: c0.limitation }).urgent_period_warnings.map((u) => u.remaining_days);
    assert.ok(baseline[d.demo_id].length >= 1 && baseline[d.demo_id].every((r) => r <= 30));
  }
  for (const today of ["2026-12-26", "2027-01-15", "2027-03-01", "2028-02-29", "2030-06-30", "2031-12-31"]) {
    for (const d of W7.DEMO_CASES) {
      const c = W7.getDemoCase(d.demo_id, today);
      assert.equal(c.demo_reference_date, today);
      const a = F.analyzeTimelineAlerts(c.timeline, { jurisdiction: "TW", as_of_date: today, period: c.limitation });
      const rem = a.urgent_period_warnings.map((u) => u.remaining_days);
      if (["criminal_negligent_injury", "civil_tort_damages"].includes(d.demo_id)) {
        // Month/year periods (刑訴 237 六個月、民法 197 二年): day-shifting keeps the alert urgent, but month lengths make remaining days vary by a few days.
        assert.ok(rem.length >= 1 && rem.every((r) => r >= 0 && r <= 30), d.demo_id + " @ " + today + " urgent");
        assert.ok(rem.every((r, i) => Math.abs(r - baseline[d.demo_id][i]) <= 3), d.demo_id + " @ " + today + " drift");
      } else {
        assert.deepEqual(rem, baseline[d.demo_id], d.demo_id + " @ " + today);
      }
      assert.ok(a.issues.length >= 1, d.demo_id + " timeline issue kept");
      assert.ok(c.case_summary.includes(W7.DEMO_LABEL));
      assert.equal(W7.containsConfirmedStatus(c), false);
      assert.deepEqual(W7.findPiiLike(c), []);
      // every date equals the anchor-day fixture date plus the shift
      const shift = W7.demoDateShiftDays(today);
      assert.equal(c.demo_date_shift_days, shift);
      for (let i = 0; i < c.timeline.length; i += 1) assert.equal(c.timeline[i].date, W7.shiftDemoDatesInText(d.timeline[i].date, shift));
      assert.deepEqual(c.limitation.dates, Object.fromEntries(Object.entries(d.limitation.dates).map(([k, v]) => [k, W7.shiftDemoDatesInText(v, shift)])));
    }
  }
  const shifted = W7.getDemoCase("labor_unpaid_wages", "2027-03-01");
  assert.equal(shifted.limitation.dates.service_date, "2027-02-15");
  assert.ok(shifted.opponent_brief.text.includes("2027年2月4日"));
  // default argument uses the current local date
  assert.equal(W7.getDemoCase("lease_deposit").demo_reference_date, W7.localTodayIso());
});

test("Wave 8 transport: *.github.io without ?transport= defaults to offline; explicit transports unchanged", () => {
  for (const h of ["m9wmtcb782-arch.github.io", "example.github.io", "M9WMTCB782-ARCH.GITHUB.IO"]) {
    assert.deepEqual(F.resolvePreviewTransport("", h), { transport: "offline", offline: true, reason: "github_pages_static_default_offline" });
    assert.equal(F.resolvePreviewTransport("?foo=1", h).offline, true);
  }
  assert.equal(F.resolvePreviewTransport("?transport=offline", "m9wmtcb782-arch.github.io").offline, true);
  assert.deepEqual(F.resolvePreviewTransport("?transport=multiplexer", "m9wmtcb782-arch.github.io"), { transport: "multiplexer", offline: false, reason: "explicit_multiplexer" });
  assert.deepEqual(F.resolvePreviewTransport("?transport=direct", "m9wmtcb782-arch.github.io"), { transport: "direct", offline: false, reason: "explicit_direct" });
  assert.equal(F.resolvePreviewTransport("", "example.com").transport, "multiplexer");
  assert.equal(F.resolvePreviewTransport("", "github.io.example.com").transport, "multiplexer");
  assert.equal(F.resolvePreviewTransport("", "127.0.0.1").offline, true);
});

test("Wave 8 modules: no network calls or secrets", () => {
  for (const f of ["contracts/wave4-contracts.js", "contracts/wave6-contracts.js", "contracts/wave7-contracts.js", "ui/wave7-controller.js"]) {
    const s = readFileSync(join(FE, f), "utf8");
    assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(s), f);
    assert.ok(!/(api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}/i.test(s), f);
  }
});
