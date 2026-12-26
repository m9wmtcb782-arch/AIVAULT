// AIVAULT AI LAWYER — Bot 02 Wave 6：本機限定增量同步 dry-run CLI 端對端測試
// 修正版本與竄改內容為明確標記的合成測試 fixture。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeSnapshot } from "../ingest/incremental-sync-planner.mjs";

const CHLAW = process.env.MOJ_CHLAW_PATH ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const HAVE_MOJ = existsSync(CHLAW);
const PGHOST = "/workspace/bot02-ai-lawyer/pg";
const DB = "ai_lawyer_w6_cli";
const CLI = new URL("../ingest/apply-incremental-dry-run.mjs", import.meta.url).pathname;
const MIG = new URL("../../../../data/ai-lawyer/migrations/", import.meta.url).pathname;

function psql(sql, db = DB) {
  const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db], { input: sql, encoding: "utf8", env: { ...process.env, PGHOST, PGPORT: "55432", PGUSER: "postgres", DATABASE_URL: "" } });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: r.stderr ?? "" };
}
function cli(args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { ...process.env, DATABASE_URL: "", PGHOSTADDR: "", ...env } });
}

function fixtures() {
  const j = JSON.parse(readFileSync(CHLAW, "utf8").replace(/^\uFEFF/, ""));
  const pick = (c) => j.Laws.find((l) => (l.LawURL ?? "").includes("pcode=" + c));
  const civil = pick("B0000001"), labor = pick("N0030001"), criminal = pick("C0000001");
  const baseline = { snapshot_label: "MOJ 真實資料子集", Laws: [civil, labor] };
  const arts = labor.LawArticles.map((a) => ({ ...a }));
  const idx = arts.findIndex((a) => a.ArticleType !== "C" && /第\s*38\s*條/.test(a.ArticleNo ?? ""));
  arts[idx] = { ...arts[idx], ArticleContent: arts[idx].ArticleContent + "\n（合成測試修正文字）" };
  const bn = normalizeSnapshot(baseline);
  const laborNorm = bn.statutes.find((s) => s.statute_code === "N0030001");
  const civilNorm = bn.statutes.find((s) => s.statute_code === "B0000001");
  const amended = normalizeSnapshot({ Laws: [{ ...labor, LawArticles: arts }] }).statutes[0];
  const incoming = {
    snapshot_label: "合成測試修正快照", is_test_fixture: true, fixture_note: "合成測試 fixture",
    statutes: [
      { ...amended, version_label: "合成測試修正版本（fixture）", effective_from: "2024-01-01", effective_to: null },
      { statute_code: laborNorm.statute_code, title: laborNorm.title, version_label: laborNorm.version_label, articles: laborNorm.articles, content_sha256: laborNorm.content_sha256 },
      { statute_code: "B0000001", title: civilNorm.title, version_label: civilNorm.version_label, articles: civilNorm.articles.map((a, i) => (i === 0 ? { ...a, content: a.content + "（合成測試竄改）" } : a)) },
      normalizeSnapshot({ Laws: [criminal] }).statutes[0],
    ],
  };
  const dir = mkdtempSync(join(tmpdir(), "w6-cli-"));
  const b = join(dir, "baseline.json"), i = join(dir, "incoming.json");
  writeFileSync(b, JSON.stringify(baseline));
  writeFileSync(i, JSON.stringify(incoming));
  return { dir, b, i };
}

test("CLI：拒絕 Supabase 主機、TCP 主機、遠端 DATABASE_URL", { skip: !HAVE_MOJ && "本機無 ChLaw.json" }, () => {
  const f = fixtures();
  for (const env of [
    { PGHOST: "db.clcddygkaaqqtsbswgdf.supabase.co" },
    { PGHOST: "127.0.0.1" },
    { PGHOST: "aws-0-ap-northeast-1.pooler.supabase.com" },
    { PGHOST, DATABASE_URL: "postgresql://user@db.clcddygkaaqqtsbswgdf.supabase.co:5432/postgres" },
    { PGHOST, PGHOSTADDR: "10.0.0.1" },
  ]) {
    const r = cli(["--baseline", f.b, "--incoming", f.i, "--pg"], env);
    assert.equal(r.status, 3, JSON.stringify(env) + " " + r.stderr);
    assert.match(r.stderr, /REFUSED_NON_LOCAL_DB/);
  }
});

test("CLI：本機 PG 17.12 dry-run（預設 ROLLBACK）與 --commit", { skip: !HAVE_MOJ && "本機無 ChLaw.json" }, () => {
  psql("drop database if exists " + DB, "postgres");
  assert.ok(psql("create database " + DB + " template ai_lawyer_chain", "postgres").ok);
  for (const f of ["001_ai_lawyer_schema_extension.up.sql", "002_ai_lawyer_search_indexes.up.sql", "003_ai_lawyer_case_memory.up.sql", "004_ai_lawyer_reasoning_audit_snapshots.up.sql"]) assert.ok(psql("\\i " + MIG + f).ok, f);
  const f = fixtures();
  const jsonOut = join(f.dir, "plan.json"), mdOut = join(f.dir, "plan.md");
  const env = { PGHOST, PGPORT: "55432", PGUSER: "postgres", PGDATABASE: DB };

  const dry = cli(["--baseline", f.b, "--incoming", f.i, "--pg", "--baseline-from", "2020-01-01", "--json-out", jsonOut, "--md-out", mdOut], env);
  assert.equal(dry.status, 0, dry.stderr);
  const plan = JSON.parse(readFileSync(jsonOut, "utf8"));
  assert.deepEqual({ n: plan.summary.new_statutes, a: plan.summary.amended_statutes, s: plan.summary.skipped_duplicate, h: plan.summary.halted_version_conflict }, { n: 1, a: 1, s: 1, h: 1 });
  assert.equal(plan.db_apply.committed, false);
  assert.ok(plan.db_apply.records.length >= 4, JSON.stringify(plan.db_apply.records));
  assert.ok(plan.db_apply.records.some((r) => r.record_status === "QUARANTINED" && r.ingestion_status === "HALTED_VERSION_CONFLICT"));
  assert.ok(plan.db_apply.events.some((e) => e.ingestion_status === "SKIPPED_DUPLICATE"));
  assert.match(readFileSync(mdOut, "utf8"), /已 ROLLBACK，dry-run/);
  assert.equal(psql("select count(*) from ai_lawyer_legal_records").out, "0", "dry-run 不保留資料");

  const commit = cli(["--baseline", f.b, "--incoming", f.i, "--pg", "--baseline-from", "2020-01-01", "--commit", "--json-out", jsonOut], env);
  assert.equal(commit.status, 0, commit.stderr);
  assert.equal(psql("select count(*) from ai_lawyer_legal_records where citation='N0030001'").out, "2");
  assert.equal(psql("select effective_from || '|' || coalesce(effective_to::text,'open') from ai_lawyer_legal_records where citation='N0030001' and version_label like '現行版本%'").out, "2020-01-01|2024-01-01");
  assert.equal(psql("select version_label from ai_lawyer_legal_record_at('TW_MOJ_LAW_OPENAPI_CH_LAW:N0030001', '2023-12-31', 'N0030001')").out, psql("select version_label from ai_lawyer_legal_records where citation='N0030001' and version_label like '現行版本%'").out);
  assert.equal(psql("select version_label from ai_lawyer_legal_record_at('TW_MOJ_LAW_OPENAPI_CH_LAW:N0030001', '2024-01-01', 'N0030001')").out, "合成測試修正版本（fixture）");
  assert.equal(psql("select count(*) from ai_lawyer_legal_records where citation='B0000001' and record_status='QUARANTINED'").out, "1");
  assert.equal(psql("select count(*) from ai_lawyer_legal_records where citation='C0000001'").out, "1");

  // 不接資料庫時只輸出報告
  const report = cli(["--baseline", f.b, "--incoming", f.i]);
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stdout, /增量同步稽核報告/);
});
