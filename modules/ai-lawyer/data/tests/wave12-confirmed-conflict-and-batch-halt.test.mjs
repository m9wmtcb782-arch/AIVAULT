// AIVAULT AI LAWYER — Bot 02 Wave 12：CONFIRMED 紀錄同版本 SHA-256 衝突 + 本機分批匯入中途停機與 ingestion_run_id 清理
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runStep4LocalRehearsal } from "../ops/step4-local-rehearsal.mjs";
import { runLocalBatchIngest } from "../ingestion/batch-ingest-runner-local.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const MIG = join(HERE, "../../../../data/ai-lawyer/migrations");
const RUNNER = join(HERE, "../ingestion/batch-ingest-runner-local.mjs");
const PGHOST = "/workspace/bot02-ai-lawyer/pg";
const ENV = { ...process.env, PGHOST, PGPORT: "55432", PGUSER: "postgres", DATABASE_URL: "" };

function psql(sql, db = "postgres") {
  const r = spawnSync("psql", ["-X", "-q", "-At", "-F", "|", "-v", "ON_ERROR_STOP=1", "-d", db], { input: sql, encoding: "utf8", env: ENV });
  if (r.status !== 0) throw new Error(r.stderr);
  return (r.stdout ?? "").trim();
}
let pgOk = true;
try { pgOk = /^17\.12/.test(psql("show server_version")); } catch { pgOk = false; }

function freshDb(db) {
  psql("drop database if exists " + db);
  psql("create database " + db + " template ai_lawyer_chain");
  for (const f of ["001_ai_lawyer_schema_extension.up.sql", "002_ai_lawyer_search_indexes.up.sql", "003_ai_lawyer_case_memory.up.sql", "004_ai_lawyer_reasoning_audit_snapshots.up.sql"]) {
    const r = spawnSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, "-f", join(MIG, f)], { encoding: "utf8", env: ENV });
    if (r.status !== 0) throw new Error(r.stderr);
  }
}
function dropDb(db) { psql("drop database if exists " + db); }

test("步驟 4 預演第 5 階段：既有紀錄為 CONFIRMED 時，同版本 SHA-256 衝突仍 HALTED_VERSION_CONFLICT 且原紀錄不變", { skip: !pgOk && "本機 PG 17.12 不可用" }, async () => {
  const ev = await runStep4LocalRehearsal({ host: PGHOST, port: "55432" });
  assert.equal(ev.overall_status, "PASS");
  const s5 = ev.steps[4];
  assert.equal(s5.existing_status_before_promotion, "PENDING");
  assert.equal(s5.existing_confirmed_before_conflict, true);
  const b = s5.existing_before.split("|");
  const a = s5.existing_after.split("|");
  assert.equal(b[1], "CONFIRMED");
  assert.equal(a[1], "CONFIRMED");
  assert.equal(a[0], b[0], "record_id 不變");
  assert.equal(a[2], b[2], "content_sha256 不變");
  assert.equal(a[4], b[4], "md5(content) 不變");
  assert.equal(s5.existing_record_unchanged, true);
  assert.equal(s5.conflicts.length, 1);
  assert.match(s5.conflicts[0], /^SAME_VERSION_HASH_MISMATCH\|HALTED_VERSION_CONFLICT\|/);
  assert.equal(s5.incoming_record, "QUARANTINED|HALTED_VERSION_CONFLICT");
  assert.equal(ev.temporary_database_dropped, true);
});

test("分批匯入執行器：遠端主機與 Supabase 一律拒絕 REMOTE_DATABASE_FORBIDDEN（CLI 結束碼 3）", () => {
  for (const host of ["db.clcddygkaaqqtsbswgdf.supabase.co", "aws-0-ap-northeast-1.pooler.supabase.com", "example.com", "10.1.2.3"]) {
    const r = spawnSync(process.execPath, [RUNNER, "--database", "postgres", "--host", host], { encoding: "utf8" });
    assert.equal(r.status, 3, host);
    assert.equal(JSON.parse(r.stdout).error, "REMOTE_DATABASE_FORBIDDEN", host);
  }
  const u = spawnSync(process.execPath, [RUNNER, "--database", "postgres", "--database-url", "postgresql://u:p@db.clcddygkaaqqtsbswgdf.supabase.co:5432/postgres"], { encoding: "utf8" });
  assert.equal(u.status, 3);
  assert.equal(JSON.parse(u.stdout).error, "REMOTE_DATABASE_FORBIDDEN");
});

test("Batch 1 中途衝突：STOPPED_ON_CONFLICT、後續 0 寫入、衝突稽核保留、ingestion_run_id 清理不影響先前 CONFIRMED 紀錄", { skip: !pgOk && "本機 PG 17.12 不可用" }, async () => {
  const db = "ai_lawyer_w12_conflict";
  freshDb(db);
  try {
    const priorRun = "11111111-1111-4111-8111-111111111111";
    const prior = await runLocalBatchIngest({ host: PGHOST, port: "55432", database: db, laws: ["民法"], ingestion_run_id: priorRun });
    assert.equal(prior.status, "COMPLETED");
    psql("update ai_lawyer_legal_records set verification_status = 'CONFIRMED', verified_at = now(), verified_by = 'local-reviewer' where citation = 'B0000001' and record_status = 'ACTIVE'", db);
    const priorSnap = () => psql("select record_id || '|' || verification_status || '|' || content_sha256 || '|' || record_status || '|' || md5(content_text) || '|' || coalesce(metadata->>'ingestion_run_id','') from ai_lawyer_legal_records where citation = 'B0000001' and record_status <> 'QUARANTINED'", db);
    const before = priorSnap();
    assert.match(before, /\|CONFIRMED\|/);

    const runId = "22222222-2222-4222-8222-222222222222";
    const r = await runLocalBatchIngest({ host: PGHOST, port: "55432", database: db, batch_id: "batch_1", ingestion_run_id: runId, injectConflict: { after: 3, target_law: "民法" } });
    assert.equal(r.status, "STOPPED_ON_CONFLICT");
    assert.equal(r.planned_items.length, 13);
    assert.equal(r.processed_before_conflict, 3);
    assert.equal(r.skipped_after_conflict, 10);
    assert.equal(r.skipped_items_written, 0);
    assert.deepEqual(r.items.map((i) => i.outcome), ["SKIPPED_DUPLICATE", "WRITTEN", "WRITTEN"]);
    assert.match(r.conflict_record.conflict_audit, /\|SAME_VERSION_HASH_MISMATCH\|HALTED_VERSION_CONFLICT\|/);
    assert.equal(r.conflict_record.incoming_row, "QUARANTINED|HALTED_VERSION_CONFLICT");
    assert.equal(r.conflict_record.existing_verification_status, "CONFIRMED");
    assert.equal(r.conflict_record.existing_unchanged, true);
    assert.equal(priorSnap(), before, "先前 run 的 CONFIRMED 紀錄完全不變");

    const c = r.cleanup;
    assert.equal(c.legal_records_physical_delete.blocked_by_trigger, true, "append-only trigger 拒絕實體刪除");
    assert.match(c.legal_records_physical_delete.error, /AI_LAWYER_APPEND_ONLY/);
    assert.equal(c.legal_records_retracted, 2);
    assert.equal(c.remaining_own_active_records, 0);
    assert.equal(c.remaining_own_statute_articles, 0);
    assert.equal(c.statutes_deleted, 2);
    assert.equal(c.conflict_audit_preserved, true);
    assert.equal(psql("select count(*) from ai_lawyer_version_conflicts where conflict_type = 'SAME_VERSION_HASH_MISMATCH'", db), "1");
    assert.equal(psql("select count(*) from ai_lawyer_legal_records where record_status = 'QUARANTINED'", db), "1");
    assert.equal(psql("select count(*) from ai_lawyer_statutes", db), "1", "只剩先前 run 的民法");
    assert.equal(psql("select count(*) from ai_lawyer_legal_records where metadata->>'ingestion_run_id' = '" + runId + "' and record_status = 'RETRACTED'", db), "2");
    assert.equal(psql("select status from ai_lawyer_import_batches where cursor_state->>'ingestion_run_id' = '" + runId + "'", db), "cancelled");
    assert.equal(psql("select count(*) from pg_trigger where tgname = 'ai_lawyer_legal_records_append_only_bd' and tgenabled = 'O'", db), "1", "trigger 仍啟用");
  } finally { dropDb(db); }
});

test("正常 Batch 1：本機 PG 17.12 全部寫入，status COMPLETED", { skip: !pgOk && "本機 PG 17.12 不可用" }, async () => {
  const db = "ai_lawyer_w12_clean";
  freshDb(db);
  try {
    const r = await runLocalBatchIngest({ host: PGHOST, port: "55432", database: db, batch_id: "batch_1" });
    assert.equal(r.status, "COMPLETED");
    assert.equal(r.planned_items.length, 13);
    assert.equal(r.written, 13);
    assert.equal(r.row_counts.ai_lawyer_statutes, 13);
    assert.equal(r.row_counts.legal_records_active, 13);
    assert.equal(r.row_counts.version_conflicts, 0);
    assert.ok(r.row_counts.ai_lawyer_statute_articles > 5000);
  } finally { dropDb(db); }
});
