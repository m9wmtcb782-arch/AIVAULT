/** Wave 20：啟動檢查的付費／高權限金鑰隔離，與 Bot 02 Wave 13 十二條期間快照核驗（Node 與瀏覽器版）。金鑰皆為合成測試值。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import {
  inspectReasoningProductionConfig, KNOWN_PAID_OR_NON_FREE_ENV_KEYS, createAiLawyerReasoningRuntime,
  PERIOD_TARGET_STATUTE_ARTICLES, BOT02_WAVE13_AUDITED_COMMIT, resolvePeriodRuleStatuteVerification,
  calculateTwStatutoryPeriod, TW_STATUTORY_PERIOD_RULE_IDS,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { createBrowserOfflineRuleEngine } from "../../modules/ai-lawyer/reasoning/browser-safe/offline-rule-bundle.mjs";
import * as browserVerifier from "../../modules/ai-lawyer/reasoning/browser-safe/browser-statute-snapshot-verifier.mjs";
import * as browserPeriods from "../../modules/ai-lawyer/reasoning/browser-safe/browser-statutory-periods.mjs";

const J = (x) => JSON.stringify(x);
const here = path.dirname(fileURLToPath(import.meta.url));
const reasoningDir = path.resolve(here, "../../modules/ai-lawyer/reasoning");

const SIX = ["GROK_API_KEY", "KLING_API_KEY", "SUPABASE_SERVICE_ROLE_KEY", "XAI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"];
const SECRETS = Object.fromEntries([...SIX, "GROQ_API_KEY", "GEMINI_API_KEY"].map((k, i) => [k, "synthetic-wave20-placeholder-" + (i + 1) + "-" + k.length]));
function noLeak(r) {
  const s = J(r);
  for (const v of Object.values(SECRETS)) {
    assert.equal(s.includes(v), false);
    assert.equal(s.includes(v.slice(5, 25)), false);
  }
  assert.equal(r.contains_raw_secrets, false);
}
function baseInvariants(r) {
  assert.equal(r.paid_fallback_allowed, false);
  assert.equal(r.zero_cost_enforced, true);
  assert.equal(r.external_calls, 0);
  assert.equal(r.execution_status, "RULE_ONLY");
  noLeak(r);
}

test("[guard] 6 個付費／高權限金鑰單獨與合併都列為 IGNORED_PAID_KEY_NEVER_CALLED，且不外洩", async () => {
  const orig = globalThis.fetch; let calls = 0;
  globalThis.fetch = () => { calls++; throw new Error("blocked"); };
  try {
    for (const k of SIX) assert.ok(KNOWN_PAID_OR_NON_FREE_ENV_KEYS.includes(k), k);
    const rt = createAiLawyerReasoningRuntime({});
    for (const k of SIX) {
      const r = inspectReasoningProductionConfig({ [k]: SECRETS[k] });
      assert.equal(r.startup_mode, "STRUCTURAL_OFFLINE", k);
      assert.deepEqual(r.ignored_paid_keys, [{ env_name: k, status: "IGNORED_PAID_KEY_NEVER_CALLED", external_calls_allowed: false }], k);
      baseInvariants(r);
      assert.equal(J(rt.inspectProductionConfig({ [k]: SECRETS[k] })), J(r));
    }
    const six = Object.fromEntries(SIX.map((k) => [k, SECRETS[k]]));
    const all = inspectReasoningProductionConfig(six);
    assert.equal(all.startup_mode, "STRUCTURAL_OFFLINE");
    assert.equal(all.fallback_execution_status, "STRUCTURAL_OFFLINE");
    assert.deepEqual(all.ignored_paid_keys.map((k) => k.env_name).sort(), [...SIX].sort());
    assert.ok(all.ignored_paid_keys.every((k) => k.status === "IGNORED_PAID_KEY_NEVER_CALLED" && k.external_calls_allowed === false));
    baseInvariants(all);
    const mixed = inspectReasoningProductionConfig({ ...six, GROQ_API_KEY: SECRETS.GROQ_API_KEY, GEMINI_API_KEY: SECRETS.GEMINI_API_KEY });
    assert.equal(mixed.startup_mode, "FREE_TIER_READY");
    assert.deepEqual(mixed.available_free_providers, ["groq_free", "gemini_free"]);
    assert.deepEqual(mixed.ignored_paid_keys.map((k) => k.env_name).sort(), [...SIX].sort());
    baseInvariants(mixed);
    // 變形名稱也由樣式攔截。
    const variants = inspectReasoningProductionConfig({ GROK_VIDEO_KEY: "synthetic-wave20-placeholder-v1", KLING_SECRET_KEY: "synthetic-wave20-placeholder-v2", MY_SERVICE_ROLE_KEY: "synthetic-wave20-placeholder-v3" });
    assert.equal(variants.ignored_paid_keys.length, 3);
    // 空白值不算存在。
    assert.equal(inspectReasoningProductionConfig({ GROK_API_KEY: "  " }).ignored_paid_keys.length, 0);
  } finally { globalThis.fetch = orig; }
  assert.equal(calls, 0);
});

function canon(v) { return Array.isArray(v) ? "[" + v.map(canon).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}" : JSON.stringify(v); }
function synthetic12() {
  const s = {
    snapshot_version: "verified-period-statutes-snapshot-v1",
    articles: PERIOD_TARGET_STATUTE_ARTICLES.map((t) => {
      const c = "合成條文 " + t.pcode + " " + t.article_no;
      const url = "https://example.invalid/LawAll.aspx?pcode=" + t.pcode;
      return { pcode: t.pcode, LawURL: url, source_url: url, article_no: t.article_no, article_key: t.article_no, article_content: c, content_sha256: createHash("sha256").update(c, "utf8").digest("hex") };
    }),
  };
  s.snapshot_sha256 = createHash("sha256").update(canon(s), "utf8").digest("hex");
  return s;
}
const DATES = { start_date: "2025-01-10", knowledge_date: "2025-02-01", act_date: "2025-01-15", service_date: "2026-01-05" };

test("[period12] 12 條目標條文含民訴 487 與刑訴 406；8 個期間規則含抗告全部核驗；Node 與瀏覽器一致", () => {
  assert.equal(BOT02_WAVE13_AUDITED_COMMIT, "7b5d6076");
  assert.equal(browserVerifier.BOT02_WAVE13_AUDITED_COMMIT, "7b5d6076");
  assert.equal(browserPeriods.BOT02_WAVE13_AUDITED_COMMIT, "7b5d6076");
  assert.equal(PERIOD_TARGET_STATUTE_ARTICLES.length, 12);
  assert.ok(PERIOD_TARGET_STATUTE_ARTICLES.some((a) => a.pcode === "B0010001" && a.article_no === "487"));
  assert.ok(PERIOD_TARGET_STATUTE_ARTICLES.some((a) => a.pcode === "C0010001" && a.article_no === "406"));
  assert.equal(TW_STATUTORY_PERIOD_RULE_IDS.length, 8);
  const snap = synthetic12();
  const e = createBrowserOfflineRuleEngine();
  assert.equal(J(browserVerifier.verifyStatuteSnapshotBundle(snap)), J(resolveBundleNode(snap)));
  for (const t of PERIOD_TARGET_STATUTE_ARTICLES) {
    const id = t.pcode + ":" + t.article_no;
    const n = resolvePeriodRuleStatuteVerification(id, snap);
    assert.equal(n.statute_text_pending_bot02, false, id);
    assert.equal(J(browserVerifier.resolvePeriodRuleStatuteVerification(id, snap)), J(n), id);
  }
  for (const rule of TW_STATUTORY_PERIOD_RULE_IDS) {
    const n = calculateTwStatutoryPeriod(rule, DATES, { verified_period_snapshot: snap });
    const b = e.calculateStatutoryPeriod(rule, DATES, { verified_period_snapshot: snap });
    assert.equal(n.statute_text_pending_bot02, false, rule);
    assert.equal(n.statute_snapshot_verified, true, rule);
    assert.equal(J(n), J(b), "parity " + rule);
    assert.equal(n.execution_status, "RULE_ONLY");
    assert.equal(n.verification_status, "REQUIRES REVIEW");
    assert.equal(n.is_final_legal_deadline, false);
  }
  const inter = calculateTwStatutoryPeriod("interlocutory_appeal_10d", DATES, { verified_period_snapshot: snap });
  assert.deepEqual(inter.verified_statute_source.map((s) => s.pcode + ":" + s.article_no), ["B0010001:487", "C0010001:406"]);
  for (const key of ["487", "406"]) {
    const t = structuredClone(snap);
    const i = t.articles.findIndex((a) => a.article_key === key);
    t.articles[i].article_content = "X" + t.articles[i].article_content.slice(1);
    const n = calculateTwStatutoryPeriod("interlocutory_appeal_10d", DATES, { verified_period_snapshot: t });
    assert.equal(n.statute_text_pending_bot02, true, key);
    assert.equal(n.verification_failure_reason, "SHA256_MISMATCH", key);
    assert.equal(n.verification_status, "REQUIRES REVIEW");
    assert.equal(J(e.calculateStatutoryPeriod("interlocutory_appeal_10d", DATES, { verified_period_snapshot: t })), J(n));
    for (const rule of TW_STATUTORY_PERIOD_RULE_IDS) assert.equal(calculateTwStatutoryPeriod(rule, DATES, { verified_period_snapshot: t }).statute_text_pending_bot02, true, rule);
  }
  // 舊 10 條快照：抗告仍維持待核驗。
  const old10 = synthetic12();
  old10.articles = old10.articles.filter((a) => !["487", "406"].includes(a.article_key));
  delete old10.snapshot_sha256;
  assert.equal(calculateTwStatutoryPeriod("interlocutory_appeal_10d", DATES, { verified_period_snapshot: old10 }).statute_text_pending_bot02, true);
  assert.equal(calculateTwStatutoryPeriod("civil_appeal_20d", DATES, { verified_period_snapshot: old10 }).statute_text_pending_bot02, false);
});

import { verifyStatuteSnapshotBundle as resolveBundleNode } from "../../modules/ai-lawyer/reasoning/rules/statute-snapshot-verifier.mjs";

test("[browser] browser-safe 相依樹 0 個 node:* 匯入", () => {
  const seen = new Set(); const stack = [path.join(reasoningDir, "browser-safe/offline-rule-bundle.mjs")]; const bad = [];
  while (stack.length) {
    const f = stack.pop(); if (seen.has(f)) continue; seen.add(f);
    const src = fs.readFileSync(f, "utf8");
    const re = /(?:^|[\s;}])(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
    let m;
    while ((m = re.exec(src))) {
      const s = m[1] || m[2];
      if (s.startsWith("./" ) || s.startsWith("../")) stack.push(path.resolve(path.dirname(f), s)); else bad.push(s);
    }
  }
  assert.deepEqual(bad, []);
  assert.equal(seen.size, 16);
});
