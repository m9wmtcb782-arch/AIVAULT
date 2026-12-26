/** Wave 17：法定期間條文 SHA-256 快照核驗與正式環境啟動安全檢查。快照與金鑰皆為合成測試資料。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createAiLawyerReasoningRuntime, computeStatuteTextSha256,
  resolvePeriodRuleStatuteVerification, PERIOD_STATUTE_ARTICLES, PERIOD_TARGET_STATUTE_ARTICLES, BOT02_WAVE11_AUDITED_COMMIT,
  calculateTwStatutoryPeriod, calculateTwStatutoryPeriods, calculateStatutoryPeriod, calculateStatutoryPeriods,
  inspectReasoningProductionConfig,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { TW_STATUTORY_PERIOD_RULE_IDS } from "../../modules/ai-lawyer/reasoning/rules/tw-statutory-periods.mjs";

async function blocked(fn) { const o = globalThis.fetch; let n = 0; globalThis.fetch = () => { n++; throw new Error("blocked"); }; try { const r = await fn(); return { r, n }; } finally { globalThis.fetch = o; } }
const J = (x) => JSON.stringify(x);

function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
  return JSON.stringify(value);
}
// Bot 02 格式的合成快照（條文內容為合成字串，不是真實條文）。
function bot02Snapshot(targets = PERIOD_TARGET_STATUTE_ARTICLES) {
  const snap = {
    snapshot_version: "verified-period-statutes-snapshot-v1",
    source: { dataset: "synthetic" },
    verification_status: "NOT VERIFIED",
    articles: targets.map((t) => {
      const content = "合成條文 " + t.pcode + " " + t.article_no;
      const url = "https://example.invalid/LawAll.aspx?pcode=" + t.pcode;
      return { pcode: t.pcode, LawName: "合成法規", LawURL: url, source_url: url, article_no: t.article_no, article_no_raw: "第 " + t.article_no + " 條", article_key: t.article_no, article_content: content, content_sha256: computeStatuteTextSha256(content) };
    }),
  };
  snap.snapshot_sha256 = createHash("sha256").update(canonicalJson(snap), "utf8").digest("hex");
  return snap;
}
const DATES = { start_date: "2025-01-10", knowledge_date: "2025-02-01", act_date: "2025-01-15", service_date: "2026-01-05" };
const RULE_ARTICLE = { civil_general_15y: "125", civil_tort_2y_10y: "197", criminal_complaint_6m: "237", civil_appeal_20d: "440", criminal_appeal_20d: "349", admin_appeal_30d: "14", admin_litigation_2m: "106" };

test("[period] 有效快照：10 條目標條文與對應期間規則轉為 pending=false，並附正確雜湊與來源", async () => {
  const { n } = await blocked(async () => {
    assert.equal(BOT02_WAVE11_AUDITED_COMMIT, "b97856e8");
    assert.equal(PERIOD_TARGET_STATUTE_ARTICLES.length, 10);
    const snap = bot02Snapshot();
    const generic = { statutes: snap.articles.map((a) => ({ pcode: a.pcode, article_no: a.article_no, text: a.article_content, content_sha256: a.content_sha256, source_url: a.source_url })) };
    for (const wrapper of [snap, snap.articles, generic, { records: generic.statutes }, { items: generic.statutes }]) {
      for (const t of PERIOD_TARGET_STATUTE_ARTICLES) {
        const r = resolvePeriodRuleStatuteVerification(t.pcode + ":" + t.article_no, wrapper);
        assert.equal(r.statute_text_pending_bot02, false, t.pcode + ":" + t.article_no);
        assert.equal(r.statute_snapshot_verified, true);
        assert.equal(r.verified_statute_source.content_sha256, computeStatuteTextSha256("合成條文 " + t.pcode + " " + t.article_no));
        assert.equal(r.verified_statute_source.source_url, "https://example.invalid/LawAll.aspx?pcode=" + t.pcode);
        assert.equal(r.verified_statute_source.verified_by_sha256, true);
      }
      for (const [rule, art] of Object.entries(RULE_ARTICLE)) {
        const out = calculateTwStatutoryPeriod(rule, DATES, { verified_period_snapshot: wrapper });
        assert.equal(out.statute_text_pending_bot02, false, rule);
        assert.equal(out.verified_statute_source.article_no, art, rule);
        assert.equal(out.execution_status, "RULE_ONLY");
        assert.equal(out.verification_status, "REQUIRES REVIEW");
        assert.equal(out.is_final_legal_deadline, false);
        assert.ok(out.pending_verification_conditions.includes("末日遇例假日／國定假日順延"));
        assert.ok(out.pending_verification_conditions.includes("時效中斷事由"));
        const base = calculateStatutoryPeriod(rule, DATES);
        assert.equal(out.candidate_end_date, base.candidate_end_date);
      }
    }
    // 抗告期間依據的條文不在 10 條內，維持待核驗。
    const inter = calculateTwStatutoryPeriod("interlocutory_appeal_10d", DATES, { verified_period_snapshot: snap });
    assert.equal(inter.statute_text_pending_bot02, true);
    assert.equal(inter.verification_failure_reason, "ARTICLE_NOT_IN_SNAPSHOT");
    const batch = calculateTwStatutoryPeriods(TW_STATUTORY_PERIOD_RULE_IDS.map((rule_id) => ({ rule_id, dates: DATES })), { verified_period_snapshot: snap });
    assert.equal(batch.filter((b) => b.statute_text_pending_bot02 === false).length, 7);
  });
  assert.equal(n, 0);
});

test("[period] 未提供快照時輸出完全不變；非 TW 仍封鎖", () => {
  for (const rule of TW_STATUTORY_PERIOD_RULE_IDS) {
    assert.equal(J(calculateTwStatutoryPeriod(rule, DATES)), J(calculateStatutoryPeriod(rule, DATES)), rule);
    assert.equal(J(calculateTwStatutoryPeriod(rule, DATES, {})), J(calculateStatutoryPeriod(rule, DATES, {})), rule);
  }
  const reqs = TW_STATUTORY_PERIOD_RULE_IDS.map((rule_id) => ({ rule_id, dates: DATES }));
  assert.equal(J(calculateTwStatutoryPeriods(reqs)), J(calculateStatutoryPeriods(reqs)));
  const us = calculateTwStatutoryPeriod("civil_appeal_20d", DATES, { jurisdiction: "US", verified_period_snapshot: bot02Snapshot() });
  assert.equal(us.tw_formula_blocked, true);
  assert.equal(us.calculation_status, "BLOCKED_NON_TW_JURISDICTION");
  assert.equal("statute_snapshot_verified" in us, false);
  assert.equal(calculateTwStatutoryPeriods(reqs, { jurisdiction: "JP", verified_period_snapshot: bot02Snapshot() }).every((x) => x.tw_formula_blocked === true), true);
});

test("[period] 竄改、缺快照、缺 source_url、部分快照、整包雜湊不符皆不默默通過", () => {
  const snap = bot02Snapshot();
  const tampered = structuredClone(snap);
  const i440 = tampered.articles.findIndex((a) => a.article_key === "440");
  tampered.articles[i440].article_content = "X" + tampered.articles[i440].article_content.slice(1);
  const t = calculateTwStatutoryPeriod("civil_appeal_20d", DATES, { verified_period_snapshot: tampered });
  assert.equal(t.statute_text_pending_bot02, true);
  assert.equal(t.statute_snapshot_verified, false);
  assert.equal(t.verification_failure_reason, "SHA256_MISMATCH");
  assert.equal(t.verification_status, "REQUIRES REVIEW");
  for (const rule of Object.keys(RULE_ARTICLE)) assert.equal(calculateTwStatutoryPeriod(rule, DATES, { verified_period_snapshot: tampered }).statute_text_pending_bot02, true, rule);

  const hashTampered = structuredClone(snap);
  const i14 = hashTampered.articles.findIndex((a) => a.article_key === "14");
  hashTampered.articles[i14].content_sha256 = hashTampered.articles[i14].content_sha256.replace(/^./, (c) => (c === "0" ? "1" : "0"));
  assert.equal(resolvePeriodRuleStatuteVerification("admin_appeal_30d", hashTampered).statute_text_pending_bot02, true);

  const metaTampered = structuredClone(snap);
  metaTampered.source.dataset = "changed";
  const m = resolvePeriodRuleStatuteVerification("civil_general_15y", metaTampered);
  assert.equal(m.statute_text_pending_bot02, true);
  assert.equal(m.verification_failure_reason, "SNAPSHOT_SHA256_MISMATCH");

  for (const rule of Object.keys(RULE_ARTICLE)) {
    const none = resolvePeriodRuleStatuteVerification(rule, undefined);
    assert.equal(none.statute_text_pending_bot02, true);
    assert.equal(none.verification_failure_reason, "NO_SNAPSHOT");
    assert.equal(none.verification_status, "REQUIRES REVIEW");
  }
  const noUrl = structuredClone(snap);
  const i237 = noUrl.articles.findIndex((a) => a.article_key === "237");
  delete noUrl.articles[i237].source_url; delete noUrl.articles[i237].LawURL;
  delete noUrl.snapshot_sha256;
  assert.equal(resolvePeriodRuleStatuteVerification("criminal_complaint_6m", noUrl).verification_failure_reason, "MISSING_REQUIRED_FIELDS");
  assert.equal(resolvePeriodRuleStatuteVerification("criminal_appeal_20d", noUrl).statute_text_pending_bot02, false);

  const partial = bot02Snapshot(PERIOD_TARGET_STATUTE_ARTICLES.filter((a) => ["125", "440"].includes(a.article_no)));
  assert.equal(calculateTwStatutoryPeriod("civil_general_15y", DATES, { verified_period_snapshot: partial }).statute_text_pending_bot02, false);
  assert.equal(calculateTwStatutoryPeriod("civil_appeal_20d", DATES, { verified_period_snapshot: partial }).statute_text_pending_bot02, false);
  for (const rule of ["civil_tort_2y_10y", "criminal_complaint_6m", "criminal_appeal_20d", "admin_appeal_30d", "admin_litigation_2m"]) {
    const r = calculateTwStatutoryPeriod(rule, DATES, { verified_period_snapshot: partial });
    assert.equal(r.statute_text_pending_bot02, true, rule);
    assert.equal(r.verification_failure_reason, "ARTICLE_NOT_IN_SNAPSHOT", rule);
  }
  const wrongPcode = structuredClone(snap);
  delete wrongPcode.snapshot_sha256;
  wrongPcode.articles.find((a) => a.article_key === "106").pcode = "B0000001";
  assert.equal(resolvePeriodRuleStatuteVerification("admin_litigation_2m", wrongPcode).verification_failure_reason, "PCODE_MISMATCH");
  assert.equal(resolvePeriodRuleStatuteVerification("no_such_rule", snap).verification_failure_reason, "UNKNOWN_PERIOD_RULE");
  assert.ok(PERIOD_STATUTE_ARTICLES.civil_general_15y);
});

const SECRETS = {
  OPENAI_API_KEY: "sk-test-openai-SECRETVALUE-0001",
  ANTHROPIC_API_KEY: "sk-ant-test-SECRETVALUE-0002",
  XAI_API_KEY: "xai-test-SECRETVALUE-0003",
  ELEVENLABS_API_KEY: "el-test-SECRETVALUE-0004",
  MY_PAID_MODEL_KEY: "paid-test-SECRETVALUE-0005",
  GROQ_API_KEY: "gsk-test-SECRETVALUE-0006",
  GEMINI_API_KEY: "gem-test-SECRETVALUE-0007",
};
function noLeak(result) {
  const s = J(result);
  for (const v of Object.values(SECRETS)) {
    assert.equal(s.includes(v), false);
    assert.equal(s.includes(v.slice(4, 16)), false);
  }
  assert.equal(result.contains_raw_secrets, false);
}

test("[guard] 空值、null、undefined、非物件都安全降級為 RULE_ONLY / STRUCTURAL_OFFLINE", () => {
  for (const env of [{}, null, undefined, "x", 42, [], () => {}]) {
    const r = inspectReasoningProductionConfig(env);
    assert.equal(r.startup_mode, "STRUCTURAL_OFFLINE");
    assert.equal(r.execution_status, "RULE_ONLY");
    assert.equal(r.fallback_execution_status, "STRUCTURAL_OFFLINE");
    assert.deepEqual(r.available_free_providers, []);
    assert.equal(r.crash_safe, true);
    assert.equal(r.ready_for_offline_reasoning, true);
    assert.equal(r.paid_fallback_allowed, false);
    assert.equal(r.zero_cost_enforced, true);
  }
  assert.equal(inspectReasoningProductionConfig().startup_mode, "STRUCTURAL_OFFLINE");
  assert.equal(inspectReasoningProductionConfig({ GROQ_API_KEY: "   ", GEMINI_API_KEY: "" }).startup_mode, "STRUCTURAL_OFFLINE");
  const throwing = {};
  Object.defineProperty(throwing, "OPENAI_API_KEY", { enumerable: true, get() { throw new Error("boom"); } });
  assert.equal(inspectReasoningProductionConfig(throwing).startup_mode, "STRUCTURAL_OFFLINE");
});

test("[guard] 付費金鑰全部列為 IGNORED_PAID_KEY_NEVER_CALLED；免費金鑰回 FREE_TIER_READY；不外洩任何金鑰值", async () => {
  const { n } = await blocked(async () => {
    const paidOnly = { OPENAI_API_KEY: SECRETS.OPENAI_API_KEY, ANTHROPIC_API_KEY: SECRETS.ANTHROPIC_API_KEY, XAI_API_KEY: SECRETS.XAI_API_KEY, ELEVENLABS_API_KEY: SECRETS.ELEVENLABS_API_KEY, MY_PAID_MODEL_KEY: SECRETS.MY_PAID_MODEL_KEY, CLAUDE_API_KEY: "c", DEEPSEEK_API_KEY: "d", COHERE_API_KEY: "e", MISTRAL_API_KEY: "f", AZURE_OPENAI_API_KEY: "g", FISH_API_KEY: "h", PERPLEXITY_API_KEY: "i", TOGETHER_API_KEY: "j", OPENROUTER_API_KEY: "k" };
    const p = inspectReasoningProductionConfig(paidOnly);
    assert.equal(p.startup_mode, "STRUCTURAL_OFFLINE");
    assert.deepEqual(p.ignored_paid_keys.map((k) => k.env_name).sort(), Object.keys(paidOnly).sort());
    assert.ok(p.ignored_paid_keys.every((k) => k.status === "IGNORED_PAID_KEY_NEVER_CALLED" && k.external_calls_allowed === false));
    assert.equal(p.paid_fallback_allowed, false);
    assert.equal(p.zero_cost_enforced, true);
    noLeak(p);

    const g = inspectReasoningProductionConfig({ GROQ_API_KEY: SECRETS.GROQ_API_KEY });
    assert.equal(g.startup_mode, "FREE_TIER_READY");
    assert.deepEqual(g.available_free_providers, ["groq_free"]);
    const m = inspectReasoningProductionConfig({ GEMINI_API_KEY: SECRETS.GEMINI_API_KEY });
    assert.deepEqual(m.available_free_providers, ["gemini_free"]);
    const mixed = inspectReasoningProductionConfig({ ...paidOnly, GROQ_API_KEY: SECRETS.GROQ_API_KEY, GEMINI_API_KEY: SECRETS.GEMINI_API_KEY, SUPABASE_ACCESS_TOKEN: "not-ai" });
    assert.equal(mixed.startup_mode, "FREE_TIER_READY");
    assert.deepEqual(mixed.available_free_providers, ["groq_free", "gemini_free"]);
    assert.equal(mixed.execution_status, "RULE_ONLY");
    assert.equal(mixed.ignored_paid_keys.length, Object.keys(paidOnly).length);
    assert.equal(mixed.ignored_paid_keys.some((k) => k.env_name === "GROQ_API_KEY" || k.env_name === "GEMINI_API_KEY" || k.env_name === "SUPABASE_ACCESS_TOKEN"), false);
    assert.equal(mixed.paid_fallback_allowed, false);
    assert.equal(mixed.zero_cost_enforced, true);
    for (const r of [g, m, mixed]) noLeak(r);

    const rt = createAiLawyerReasoningRuntime({});
    assert.equal(J(rt.inspectProductionConfig(mixed && { GROQ_API_KEY: SECRETS.GROQ_API_KEY, OPENAI_API_KEY: SECRETS.OPENAI_API_KEY })), J(inspectReasoningProductionConfig({ GROQ_API_KEY: SECRETS.GROQ_API_KEY, OPENAI_API_KEY: SECRETS.OPENAI_API_KEY })));
    assert.equal(rt.inspectProductionConfig().startup_mode, "STRUCTURAL_OFFLINE");
    assert.equal(rt.verifyStatuteSnapshot(bot02Snapshot()).all_valid, true);
  });
  assert.equal(n, 0);
});
