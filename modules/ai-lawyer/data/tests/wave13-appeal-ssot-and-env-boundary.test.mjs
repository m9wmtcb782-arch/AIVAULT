// AIVAULT AI LAWYER — Bot 02 Wave 13：抗告期間 12 條 SSOT + legal-research 環境變數邊界 + Bot 03 inspectReasoningProductionConfig（唯讀 git archive）
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyPeriodStatutesSnapshot, extractPeriodStatutesSnapshot } from "../ingest/period-statutes-snapshot.mjs";
import { loadChLawFile } from "../ingestion/batch-ingest-plan-generator.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "../../../..");
const SNAP = join(REPO, "data/ai-lawyer/verified-period-statutes-snapshot.json");
const CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const DRAFT = join(REPO, "modules/ai-lawyer/data/edge-functions-draft/legal-research");
const V29 = join(REPO, "data/ai-lawyer/edge-function-backups/legal-research-v29/index.ts");
const DENO = process.env.DENO_BIN ?? "/home/box/.deno/bin/deno";
const ALLOWED_ENV = ["SUPABASE_URL", "SUPABASE_ANON_KEY"];
const PAID_OR_PRIVILEGED = ["GROK_API_KEY", "XAI_API_KEY", "KLING_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "SUPABASE_SERVICE_ROLE_KEY"];

test("時效／程序期間 SSOT：擴充為 12 條，含民事訴訟法第 487 條與刑事訴訟法第 406 條", { skip: !existsSync(CHLAW) && "ChLaw.json 不在本機" }, () => {
  const snap = JSON.parse(fs.readFileSync(SNAP, "utf8"));
  const src = loadChLawFile(CHLAW);
  const v = verifyPeriodStatutesSnapshot(snap, src.json);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  assert.equal(v.computed_snapshot_sha256, snap.snapshot_sha256);
  assert.equal(snap.articles.length, 12);
  assert.deepEqual(snap.articles.slice(0, 10).map((a) => a.LawName + " " + a.article_key), ["民法 125", "民法 126", "民法 127", "民法 197", "民事訴訟法 440", "民事訴訟法 516", "刑事訴訟法 237", "刑事訴訟法 349", "訴願法 14", "行政訴訟法 106"]);
  const a487 = snap.articles[10];
  const a406 = snap.articles[11];
  assert.equal(a487.LawName + " " + a487.article_key, "民事訴訟法 487");
  assert.equal(a487.pcode, "B0010001");
  assert.equal(a487.LawModifiedDate, "20231129");
  assert.equal(a487.article_content, "提起抗告，應於裁定送達後十日之不變期間內為之。但送達前之抗告，亦有效力。");
  assert.equal(a487.content_sha256, "a6e672811e90223611154e4d1103ec34e54a6d065992430310ebdda22f41f050");
  assert.equal(a406.LawName + " " + a406.article_key, "刑事訴訟法 406");
  assert.equal(a406.pcode, "C0010001");
  assert.equal(a406.LawModifiedDate, "20260513");
  assert.equal(a406.article_content, "抗告期間，除有特別規定外，為十日，自送達裁定後起算。但裁定經宣示者，宣示後送達前之抗告，亦有效力。");
  assert.equal(a406.content_sha256, "eb9424e5217ad22acf4af39bb6188821bed08ae46c8fc098b26b320501deaf48");
  assert.equal(snap.verification_status, "NOT VERIFIED");
  for (const a of snap.articles) {
    assert.ok(a.article_content.trim().length > 0);
    assert.equal(a.verification_status, "NOT VERIFIED");
  }
  const again = extractPeriodStatutesSnapshot(src.json, { source_file_sha256: src.sha256 });
  assert.deepEqual(again, snap, "重新擷取結果一致");
  assert.ok(fs.statSync(SNAP).size < 20000, "精簡 SSOT");
  const tampered = JSON.parse(JSON.stringify(snap));
  tampered.articles[10].article_content += "。";
  assert.equal(verifyPeriodStatutesSnapshot(tampered, src.json).valid, false);
});

test("靜態稽核：legal-research 草稿只讀 SUPABASE_URL、SUPABASE_ANON_KEY；v29 舊版不讀任何環境變數", () => {
  const files = ["index.ts", "route-handler.mjs", "supabase-store-adapter.mjs"].map((f) => join(DRAFT, f));
  const keys = [];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    for (const m of src.matchAll(/Deno\.env\.get\(\s*["']([^"']+)["']\s*\)/g)) keys.push(m[1]);
    assert.doesNotMatch(src, /Deno\.env\.(toObject|has|set|delete)\(/, f + " 不應列舉或修改環境變數");
    assert.doesNotMatch(src, /process\.env/, f);
    for (const k of PAID_OR_PRIVILEGED) assert.ok(!src.includes(k), f + " 不應出現 " + k);
  }
  assert.deepEqual([...new Set(keys)].sort(), [...ALLOWED_ENV].sort());
  assert.equal(keys.length, 2);
  const v29 = fs.readFileSync(V29, "utf8");
  assert.equal((v29.match(/Deno\.env/g) || []).length, 0, "v29 沒有 Deno.env");
});

function denoBoot(extraEnv) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...extraEnv };
  const r = spawnSync(DENO, ["run", "--allow-env", "--allow-read", "--node-modules-dir=none", "--no-lock", join(HERE, "wave13-env-boot-harness.ts.txt"), join(DRAFT, "index.ts")], { encoding: "utf8", env, cwd: tmpdir(), timeout: 120000 });
  const line = (r.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(line, r.stderr);
  return JSON.parse(line.slice(7));
}

test("Deno 零金鑰安全啟動：無環境變數、空值、只有 SUPABASE_URL+ANON、或存在付費金鑰時皆正常啟動且不讀付費金鑰", { skip: !existsSync(DENO) && "Deno 不可用" }, () => {
  const scenarios = {
    none: {},
    empty: { SUPABASE_URL: "", SUPABASE_ANON_KEY: "" },
    supabase_only: { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "anon-placeholder" },
    paid_present: { GROK_API_KEY: "dummy-grok", XAI_API_KEY: "dummy-xai", KLING_API_KEY: "dummy-kling", OPENAI_API_KEY: "dummy-openai", ANTHROPIC_API_KEY: "dummy-anthropic", SUPABASE_SERVICE_ROLE_KEY: "dummy-service" },
  };
  for (const [name, env] of Object.entries(scenarios)) {
    const o = denoBoot(env);
    assert.equal(o.bootError, null, name);
    assert.equal(o.handlerRegistered, true, name);
    const appReads = [...new Set(o.envReads)].filter((k) => k !== "NODE_OPTIONS").sort();
    assert.deepEqual(appReads, [...ALLOWED_ENV].sort(), name + " 讀取：" + o.envReads.join(","));
    for (const k of PAID_OR_PRIVILEGED) assert.ok(!o.envReads.includes(k), name + " 讀取了 " + k);
    const all = JSON.stringify(o.responses);
    for (const v of Object.values(env)) if (v && v.startsWith("dummy-")) assert.ok(!all.includes(v), name + " 回應洩漏金鑰值");
    assert.ok(!all.includes("anon-placeholder"), name + " 回應洩漏 anon key");
    const by = Object.fromEntries(o.responses.map((r) => [r.name, r]));
    assert.equal(by.options.status, 204, name);
    assert.ok(!by.route_statutes.thrown && !by.legacy_no_route.thrown, name);
    if (name !== "supabase_only") assert.equal(by.route_statutes.status, 503, name + " 無資料庫設定時安全回 503");
    assert.equal(by.route_intake_unauth.status === 401 || by.route_intake_unauth.status === 503, true, name);
  }
});

test("Bot 03 inspectReasoningProductionConfig（git archive 唯讀）：零金鑰、免費層與付費金鑰檢查", { skip: false }, async () => {
  const ref = spawnSync("git", ["-C", REPO, "rev-parse", "--verify", "origin/feat/ai-lawyer-bot03-reasoning"], { encoding: "utf8" });
  if (ref.status !== 0) return;
  const sha = ref.stdout.trim();
  assert.match(sha, /^[0-9a-f]{40}$/);
  const dir = mkdtempSync(join(tmpdir(), "bot03-wave17-check-"));
  try {
    const ar = spawnSync("bash", ["-c", "git -C " + JSON.stringify(REPO) + " archive origin/feat/ai-lawyer-bot03-reasoning modules/ai-lawyer | tar -x -C " + JSON.stringify(dir)], { encoding: "utf8" });
    assert.equal(ar.status, 0, ar.stderr);
    const mod = await import(pathToFileURL(join(dir, "modules/ai-lawyer/reasoning/runtime/production-readiness-guard.mjs")).href);
    const f = mod.inspectReasoningProductionConfig;
    assert.equal(typeof f, "function");
    const empty = f({});
    assert.equal(empty.startup_mode, "STRUCTURAL_OFFLINE");
    assert.equal(empty.external_calls, 0);
    assert.equal(empty.contains_raw_secrets, false);
    const sb = f({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "anon-placeholder" });
    assert.equal(sb.startup_mode, "STRUCTURAL_OFFLINE");
    assert.deepEqual(sb.ignored_paid_keys, []);
    const free = f({ GROQ_API_KEY: "dummy-groq", GEMINI_API_KEY: "dummy-gemini" });
    assert.equal(free.startup_mode, "FREE_TIER_READY");
    assert.deepEqual(free.available_free_providers, ["groq_free", "gemini_free"]);
    const paid = f({ GROK_API_KEY: "dummy-grok", XAI_API_KEY: "dummy-xai", KLING_API_KEY: "dummy-kling", OPENAI_API_KEY: "dummy-openai", ANTHROPIC_API_KEY: "dummy-anthropic", SUPABASE_SERVICE_ROLE_KEY: "dummy-service" });
    assert.equal(paid.paid_fallback_allowed, false);
    assert.equal(paid.zero_cost_enforced, true);
    assert.equal(paid.external_calls, 0);
    const ignored = paid.ignored_paid_keys.map((k) => k.env_name).sort();
    assert.deepEqual(ignored, ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "XAI_API_KEY"]);
    assert.ok(paid.ignored_paid_keys.every((k) => k.status === "IGNORED_PAID_KEY_NEVER_CALLED" && k.external_calls_allowed === false));
    const text = JSON.stringify([empty, sb, free, paid]);
    for (const v of ["dummy-grok", "dummy-xai", "dummy-kling", "dummy-openai", "dummy-anthropic", "dummy-service", "dummy-groq", "dummy-gemini", "anon-placeholder"]) assert.ok(!text.includes(v), "不回傳金鑰內容 " + v);
    console.log("BOT03_SHA " + sha + " ignored=" + ignored.join(",") + " not_classified=" + ["GROK_API_KEY", "KLING_API_KEY", "SUPABASE_SERVICE_ROLE_KEY"].filter((k) => !ignored.includes(k)).join(","));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(existsSync(dir), false, "暫存目錄已刪除");
});
