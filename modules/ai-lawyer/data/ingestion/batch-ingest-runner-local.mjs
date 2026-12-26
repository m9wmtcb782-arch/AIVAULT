#!/usr/bin/env node
/**
 * AIVAULT AI LAWYER — Bot 02（Wave 12）
 * 本機專用分批匯入執行器：逐部寫入、遇到同版本 SHA-256 衝突立即停止後續寫入，
 * 並以 ingestion_run_id 清理本次失敗批次新寫入的資料（只連本機 PostgreSQL 17.12）。
 *
 * 清理原則（誠實遵守 001 的 trigger，不停用任何 trigger 或 RLS）：
 *   - ai_lawyer_legal_records 有 append-only 刪除 trigger（AI_LAWYER_APPEND_ONLY），實體刪除會被拒絕。
 *     執行器先在 savepoint 內嘗試刪除並記錄被拒絕的結果，再依 trigger 訊息的建議，
 *     把「本次 run 新寫入且為 ACTIVE」的紀錄改為 record_status='RETRACTED'（搜尋檢視會排除 RETRACTED）。
 *   - 隔離保存的衝突副本（QUARANTINED）與 ai_lawyer_version_conflicts 稽核列保留不動。
 *   - 條文、版本、法規主檔沒有刪除 trigger：只刪除 metadata.ingestion_run_id 等於本次 run 的列。
 *   - 先前 run 或既有 CONFIRMED 紀錄一律不修改。
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertLocalOnlyTarget, RemoteDatabaseForbiddenError, MIGRATIONS_DIR } from "../ops/step4-local-rehearsal.mjs";
import { loadChLaw, buildLawSql } from "../ingest/dry-run-moj.mjs";
import { parseMojLaw, findMojLaws } from "../ingest/moj-statute-parser.mjs";
import { toStandardRecord, deterministicUuid, MOJ_SOURCE_KEY } from "../ingest/standardize-moj.mjs";
import { canonicalizeContent, contentSha256 } from "../core/versioning-core.mjs";
import { generateMojBatchIngestPlan } from "./batch-ingest-plan-generator.mjs";

const DEFAULT_CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const q = (v) => (v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'");
const jq = (v) => q(JSON.stringify(v)) + "::jsonb";

export { assertLocalOnlyTarget, RemoteDatabaseForbiddenError };

export function makeLocalPsql(target) {
  const env = { ...process.env, PGHOST: target.host || "/var/run/postgresql", PGPORT: target.port, PGUSER: target.user || "postgres", DATABASE_URL: "", PG_URL: "" };
  delete env.PGHOSTADDR;
  return function psql(sql, db, { allowError = false } = {}) {
    const r = spawnSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, "-At", "-F", "|"], { input: sql, encoding: "utf8", env, maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) {
      const msg = String(r.stderr || r.error?.message || "").trim();
      if (allowError) return { error: msg };
      throw new Error("PSQL_FAILED(" + db + "): " + msg);
    }
    return String(r.stdout ?? "").trim();
  };
}

function tagRun(psql, db, runId, pcode, recordId) {
  const tag = " || " + jq({ ingestion_run_id: runId });
  psql([
    "update public.ai_lawyer_statutes set metadata = metadata" + tag + " where statute_code = " + q(pcode) + " and not (metadata ? 'ingestion_run_id');",
    "update public.ai_lawyer_statute_versions v set metadata = v.metadata" + tag + " from public.ai_lawyer_statutes s where s.id = v.statute_id and s.statute_code = " + q(pcode) + " and not (v.metadata ? 'ingestion_run_id');",
    "update public.ai_lawyer_statute_articles a set metadata = a.metadata" + tag + " from public.ai_lawyer_statutes s where s.id = a.statute_id and s.statute_code = " + q(pcode) + " and not (a.metadata ? 'ingestion_run_id');",
    "update public.ai_lawyer_legal_records set metadata = metadata" + tag + " where record_id = " + q(recordId) + " and not (metadata ? 'ingestion_run_id');",
  ].join("\n"), db);
}

/** 只清理屬於 ingestion_run_id 的本次新寫入資料；保留衝突稽核與隔離副本。 */
export function cleanupByIngestionRunId(psql, db, runId) {
  const rid = q(runId);
  const conflictsBefore = Number(psql("select count(*) from public.ai_lawyer_version_conflicts", db));
  const quarantinedBefore = Number(psql("select count(*) from public.ai_lawyer_legal_records where record_status = 'QUARANTINED'", db));
  const ownActive = "metadata->>'ingestion_run_id' = " + rid + " and record_status = 'ACTIVE'";
  const ownActiveCount = Number(psql("select count(*) from public.ai_lawyer_legal_records where " + ownActive, db));

  // 1) 誠實嘗試實體刪除：append-only trigger 會拒絕
  const del = psql("begin; delete from public.ai_lawyer_legal_records where metadata->>'ingestion_run_id' = " + rid + " and record_status <> 'QUARANTINED'; rollback;", db, { allowError: true });
  const deleteAttempt = del && del.error
    ? { attempted: true, blocked_by_trigger: /AI_LAWYER_APPEND_ONLY/.test(del.error), error: (del.error.match(/AI_LAWYER_APPEND_ONLY[^\n]*/) || [del.error])[0] }
    : { attempted: true, blocked_by_trigger: false };

  // 2) 依 trigger 建議改以 record_status 記錄撤銷
  const retracted = psql("update public.ai_lawyer_legal_records set record_status = 'RETRACTED', metadata = metadata || " + jq({ retracted_by_cleanup_run_id: runId }) + " where " + ownActive + " returning record_id;", db).split("\n").filter(Boolean);

  // 3) 條文層：只刪本次 run 建立的列
  const articlesDeleted = psql("delete from public.ai_lawyer_statute_articles where metadata->>'ingestion_run_id' = " + rid + " returning id;", db).split("\n").filter(Boolean).length;
  const versionsDeleted = psql("delete from public.ai_lawyer_statute_versions where metadata->>'ingestion_run_id' = " + rid + " returning id;", db).split("\n").filter(Boolean).length;
  const statutesDeleted = psql("delete from public.ai_lawyer_statutes s where s.metadata->>'ingestion_run_id' = " + rid + " and not exists (select 1 from public.ai_lawyer_statute_versions v where v.statute_id = s.id) returning id;", db).split("\n").filter(Boolean).length;
  psql("update public.ai_lawyer_import_batches set status = 'cancelled', error_message = 'STOPPED_ON_CONFLICT：已依 ingestion_run_id 清理', completed_at = now() where cursor_state->>'ingestion_run_id' = " + rid + " and status <> 'completed';", db);

  const conflictsAfter = Number(psql("select count(*) from public.ai_lawyer_version_conflicts", db));
  const quarantinedAfter = Number(psql("select count(*) from public.ai_lawyer_legal_records where record_status = 'QUARANTINED'", db));
  return {
    ingestion_run_id: runId,
    own_active_records_before: ownActiveCount,
    legal_records_physical_delete: deleteAttempt,
    legal_records_cleanup_method: "RETRACTED（append-only trigger 禁止 DELETE，未停用 trigger）",
    legal_records_retracted: retracted.length,
    statute_articles_deleted: articlesDeleted,
    statute_versions_deleted: versionsDeleted,
    statutes_deleted: statutesDeleted,
    remaining_own_active_records: Number(psql("select count(*) from public.ai_lawyer_legal_records where " + ownActive, db)),
    remaining_own_statute_articles: Number(psql("select count(*) from public.ai_lawyer_statute_articles where metadata->>'ingestion_run_id' = " + rid, db)),
    conflict_audit_rows_before: conflictsBefore,
    conflict_audit_rows_after: conflictsAfter,
    quarantined_rows_before: quarantinedBefore,
    quarantined_rows_after: quarantinedAfter,
    conflict_audit_preserved: conflictsBefore === conflictsAfter && quarantinedBefore === quarantinedAfter,
  };
}

function snapshotRecord(psql, db, recordId) {
  return psql("select record_id || '|' || verification_status || '|' || content_sha256 || '|' || record_status || '|' || md5(coalesce(content_text,'')) from public.ai_lawyer_legal_records where record_id = " + q(recordId), db);
}

/**
 * @param options
 *  - host, port, databaseUrl：本機限定
 *  - database：已套用 001–004 的本機資料庫
 *  - ingestion_run_id
 *  - laws：法規名稱陣列；或 batch：計畫中的 batch 物件（取其 sub_batches 的 laws）
 *  - chlawPath / fixture
 *  - injectConflict：{ after: N, target_law: 名稱 } 在寫入 N 部後注入一筆同版本不同雜湊的紀錄
 *  - cleanup：衝突後是否清理（預設 true）
 */
export async function runLocalBatchIngest(options = {}) {
  const host = options.host ?? process.env.PGHOST ?? "/workspace/bot02-ai-lawyer/pg";
  const port = options.port ?? process.env.PGPORT ?? "55432";
  const target = assertLocalOnlyTarget({ host, port, databaseUrl: options.databaseUrl ?? "" });
  target.user = options.user ?? "postgres";
  const db = options.database;
  if (!db) throw new Error("DATABASE_REQUIRED");
  const psql = makeLocalPsql(target);
  const version = psql("show server_version", db);
  if (!/^17\.12/.test(version)) throw new Error("LOCAL_PG_VERSION_UNEXPECTED: " + version);
  const runId = options.ingestion_run_id ?? randomUUID();
  const chlawPath = options.chlawPath ?? DEFAULT_CHLAW;
  const { json, sha256 } = options.fixture ? { json: options.fixture, sha256: contentSha256(JSON.stringify(options.fixture)) } : loadChLaw(chlawPath);

  let lawNames = options.laws;
  if (!lawNames && options.batch) lawNames = (options.batch.sub_batches ?? []).flatMap((s) => s.laws.map((l) => l.law_name));
  if (!lawNames && options.batch_id) {
    const plan = generateMojBatchIngestPlan({ laws: json.Laws, source_sha256: sha256 });
    const b = plan.batches.find((x) => x.batch_id === options.batch_id);
    if (!b) throw new Error("BATCH_NOT_FOUND: " + options.batch_id);
    lawNames = b.sub_batches.flatMap((s) => s.laws.map((l) => l.law_name));
  }
  if (!Array.isArray(lawNames) || !lawNames.length) throw new Error("LAWS_REQUIRED");

  const retrieved_at = options.retrievedAt ?? new Date(fs.statSync(chlawPath).mtime).toISOString();
  const prepared = findMojLaws(json, lawNames).map((law) => {
    const parsed = parseMojLaw(law);
    const { record, validation } = toStandardRecord(parsed, { retrieved_at });
    if (!validation.ok) throw new Error("STANDARD_RECORD_INVALID " + law.LawName);
    return { parsed, record };
  });
  const batchTag = "bot02-run-" + runId;
  psql("insert into public.ai_lawyer_import_batches (data_source_id, batch_kind, status, source_file_name, source_sha256, source_update_label, cursor_state, items_total, started_at) select id, 'statute_current', 'processing', " + q(path.basename(chlawPath)) + ", " + q(sha256) + ", " + q(batchTag) + ", " + jq({ ingestion_run_id: runId }) + ", " + prepared.length + ", now() from public.ai_lawyer_data_sources where source_key = " + q(MOJ_SOURCE_KEY) + ";", db);

  const result = {
    runner: "batch-ingest-runner-local-v1",
    server_version: version,
    ingestion_run_id: runId,
    batch_id: options.batch_id ?? options.batch?.batch_id ?? null,
    planned_items: prepared.map((p) => p.parsed.statute.title),
    items: [],
    status: null,
  };
  const inject = options.injectConflict ?? null;
  let processed = 0;
  const dupBefore = new Map();
  let conflict = null;
  let conflictAtIndex = null;

  const detectConflict = (recordId) => {
    const row = psql("select record_status || '|' || ingestion_status from public.ai_lawyer_legal_records where record_id = " + q(recordId), db);
    const c = psql("select id || '|' || conflict_type || '|' || ingestion_status || '|' || existing_record_id || '|' || existing_sha256 || '|' || incoming_sha256 from public.ai_lawyer_version_conflicts where incoming_record_id = " + q(recordId) + " and conflict_type <> 'DUPLICATE_SAME_HASH' order by created_at desc limit 1", db);
    return { row, conflict: c || null };
  };

  for (let i = 0; i < prepared.length; i++) {
    if (inject && processed === inject.after && !conflict) {
      const t = prepared.find((p) => p.parsed.statute.title === inject.target_law) ?? prepared[0];
      const existingId = psql("select record_id from public.ai_lawyer_legal_records where source_id = " + q(t.record.source_id) + " and version_label = " + q(t.record.version_label) + " and record_status <> 'QUARANTINED'", db);
      const existingBefore = snapshotRecord(psql, db, existingId);
      const text = canonicalizeContent(t.parsed.version.full_text + "\n（模擬竄改：本行僅存在於本機批次測試）");
      const tamper = { content_sha256: contentSha256(text), record_id: deterministicUuid("w12-conflict|" + runId + "|" + t.record.record_id), full_text: text };
      psql("begin;\n" + buildLawSql(t.parsed, t.record, { batchTag, tamper }) + "\ncommit;", db);
      const d = detectConflict(tamper.record_id);
      const existingAfter = snapshotRecord(psql, db, existingId);
      conflict = {
        injected: true,
        target_law: t.parsed.statute.title,
        incoming_record_id: tamper.record_id,
        incoming_row: d.row || null,
        conflict_audit: d.conflict,
        existing_record_id: existingId,
        existing_before: existingBefore,
        existing_after: existingAfter,
        existing_unchanged: existingBefore === existingAfter,
        existing_verification_status: existingBefore.split("|")[1] ?? null,
      };
      conflictAtIndex = i;
      break;
    }
    const { parsed, record } = prepared[i];
    const pcode = parsed.statute.statute_code;
    dupBefore.set(record.record_id, psql("select count(*) from public.ai_lawyer_version_conflicts where incoming_record_id = " + q(record.record_id) + " and conflict_type = 'DUPLICATE_SAME_HASH'", db));
    const existedBefore = psql("select count(*) from public.ai_lawyer_statutes where statute_code = " + q(pcode), db) !== "0";
    psql("begin;\n" + buildLawSql(parsed, record, { batchTag }) + "\ncommit;", db);
    const d = detectConflict(record.record_id);
    const dup = Number(psql("select count(*) from public.ai_lawyer_version_conflicts where incoming_record_id = " + q(record.record_id) + " and conflict_type = 'DUPLICATE_SAME_HASH'", db)) > Number(dupBefore.get(record.record_id) ?? 0);
    if (dup) d.row = "";
    if (d.conflict || /^QUARANTINED/.test(d.row)) {
      conflict = { injected: false, target_law: parsed.statute.title, incoming_record_id: record.record_id, incoming_row: d.row, conflict_audit: d.conflict };
      conflictAtIndex = i + 1;
      processed++;
      break;
    }
    const inserted = d.row ? "WRITTEN" : "SKIPPED_DUPLICATE";
    if (inserted === "WRITTEN" && !existedBefore) tagRun(psql, db, runId, pcode, record.record_id);
    else if (inserted === "WRITTEN") psql("update public.ai_lawyer_legal_records set metadata = metadata || " + jq({ ingestion_run_id: runId }) + " where record_id = " + q(record.record_id) + " and not (metadata ? 'ingestion_run_id');", db);
    result.items.push({ law: parsed.statute.title, pcode, outcome: inserted, preexisting_statute: existedBefore });
    processed++;
  }

  if (conflict) {
    result.status = "STOPPED_ON_CONFLICT";
    result.processed_before_conflict = processed;
    result.skipped_after_conflict = prepared.length - (conflictAtIndex ?? processed);
    result.skipped_laws = prepared.slice(conflictAtIndex ?? processed).map((p) => p.parsed.statute.title);
    result.conflict_record = conflict;
    const skippedWritten = result.skipped_laws.length
      ? Number(psql("select count(*) from public.ai_lawyer_statutes where title in (" + result.skipped_laws.map(q).join(",") + ") and metadata->>'ingestion_run_id' = " + q(runId), db))
      : 0;
    result.skipped_items_written = skippedWritten;
    psql("update public.ai_lawyer_import_batches set status = 'failed', error_message = 'STOPPED_ON_CONFLICT', items_inserted = " + result.items.filter((x) => x.outcome === "WRITTEN").length + " where source_update_label = " + q(batchTag) + ";", db);
    if (options.cleanup !== false) result.cleanup = cleanupByIngestionRunId(psql, db, runId);
    result.conflict_audit_rows_final = Number(psql("select count(*) from public.ai_lawyer_version_conflicts where conflict_type <> 'DUPLICATE_SAME_HASH'", db));
  } else {
    result.status = "COMPLETED";
    result.processed = processed;
    result.written = result.items.filter((x) => x.outcome === "WRITTEN").length;
    psql("update public.ai_lawyer_import_batches set status = 'completed', completed_at = now(), items_inserted = " + result.written + " where source_update_label = " + q(batchTag) + ";", db);
  }
  result.row_counts = Object.fromEntries(psql("select 'ai_lawyer_statutes', count(*) from public.ai_lawyer_statutes union all select 'ai_lawyer_statute_versions', count(*) from public.ai_lawyer_statute_versions union all select 'ai_lawyer_statute_articles', count(*) from public.ai_lawyer_statute_articles union all select 'legal_records_active', count(*) from public.ai_lawyer_legal_records where record_status = 'ACTIVE' union all select 'legal_records_retracted', count(*) from public.ai_lawyer_legal_records where record_status = 'RETRACTED' union all select 'legal_records_quarantined', count(*) from public.ai_lawyer_legal_records where record_status = 'QUARANTINED' union all select 'version_conflicts', count(*) from public.ai_lawyer_version_conflicts", db).split("\n").map((l) => l.split("|")).map(([k, v]) => [k, Number(v)]));
  return result;
}

function args(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith("--")) { const key = k.slice(2); if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) a[key] = argv[++i]; else a[key] = true; }
  }
  return a;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = args(process.argv.slice(2));
  try {
    const out = await runLocalBatchIngest({
      host: a.host, port: a.port, databaseUrl: a["database-url"], database: a.database,
      ingestion_run_id: a["run-id"], batch_id: a.batch ?? "batch_1", laws: a.laws ? String(a.laws).split(",") : undefined,
      chlawPath: a.input,
      injectConflict: a["inject-after"] !== undefined ? { after: Number(a["inject-after"]), target_law: a["inject-target"] ?? "民法" } : null,
    });
    process.stdout.write(JSON.stringify(out, null, 2) + "\n");
    process.exit(out.status === "COMPLETED" ? 0 : 5);
  } catch (e) {
    const code = e.code === "REMOTE_DATABASE_FORBIDDEN" ? 3 : 2;
    process.stdout.write(JSON.stringify({ status: "REFUSED", error: e.code ?? "RUNNER_ERROR", message: String(e.message ?? e) }, null, 2) + "\n");
    process.exit(code);
  }
}
