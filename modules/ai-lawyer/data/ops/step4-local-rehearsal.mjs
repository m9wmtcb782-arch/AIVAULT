#!/usr/bin/env node
/**
 * AIVAULT AI LAWYER — Bot 02（Wave 11）
 * 步驟 4 本機全流程自動預演（只連本機 PostgreSQL；嚴禁連線正式 Supabase）。
 *
 * 流程（在臨時本機資料庫中執行，結束後刪除，不留殘留）：
 *   1. 000 唯讀健康檢查 → CLEAN_BEFORE_001
 *   2. 001 → 004 up → 21 張啟用 RLS 的 ai_lawyer_* 資料表、3 個 view、8 個函式
 *   3. 從真實 ChLaw.json 抽樣匯入六法
 *   4. 查詢條文 + 雙使用者 RLS 隔離（authenticated + request.jwt.claim.sub）
 *   5. 模擬 SHA-256 衝突 → 寫入 ai_lawyer_version_conflicts、HALT_ON_SHA256_CONFLICT、既有紀錄不變
 *   6. 004 → 001 down 回退
 *   7. 000 複查 → CLEAN_BEFORE_001
 *
 * 用法：node step4-local-rehearsal.mjs [--host DIR|localhost|127.0.0.1] [--port 55432] [--out evidence.json]
 * 遠端主機一律拒絕：結束碼 3，錯誤 REMOTE_DATABASE_FORBIDDEN。
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadChLaw, buildLawSql } from "../ingest/dry-run-moj.mjs";
import { parseMojLaw, findMojLaws } from "../ingest/moj-statute-parser.mjs";
import { toStandardRecord, deterministicUuid, MOJ_SOURCE_KEY } from "../ingest/standardize-moj.mjs";
import { canonicalizeContent, contentSha256 } from "../core/versioning-core.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.resolve(HERE, "../../../../data/ai-lawyer/migrations");
export const SIX_CODES = Object.freeze(["民法", "中華民國刑法", "民事訴訟法", "刑事訴訟法", "行政程序法", "勞動基準法"]);
const DEFAULT_CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const REMOTE_MARKERS = /(supabase\.(co|com)|pooler\.supabase|clcddygkaaqqtsbswgdf|amazonaws|neon\.tech)/i;

export class RemoteDatabaseForbiddenError extends Error {
  constructor(detail) {
    super("REMOTE_DATABASE_FORBIDDEN: " + detail);
    this.code = "REMOTE_DATABASE_FORBIDDEN";
    this.exitCode = 3;
  }
}

/** 只允許本機 Unix socket 目錄、空 host、localhost、127.0.0.1、::1；其餘一律拒絕。 */
export function assertLocalOnlyTarget({ host = "", port = "", databaseUrl = "" } = {}) {
  const h = String(host ?? "").trim();
  const url = String(databaseUrl ?? "").trim();
  for (const [label, v] of [["host", h], ["databaseUrl", url], ["PGHOSTADDR", process.env.PGHOSTADDR ?? ""]]) {
    if (v && REMOTE_MARKERS.test(v)) throw new RemoteDatabaseForbiddenError(label + " 指向遠端／Supabase");
  }
  if (url) {
    let u;
    try { u = new URL(url); } catch { throw new RemoteDatabaseForbiddenError("連線字串無法解析"); }
    const uh = decodeURIComponent(u.hostname || "");
    if (REMOTE_MARKERS.test(u.href)) throw new RemoteDatabaseForbiddenError("連線字串指向遠端／Supabase");
    if (!(uh === "" || uh.startsWith("/") || ["localhost", "127.0.0.1", "::1", "[::1]"].includes(uh))) {
      throw new RemoteDatabaseForbiddenError("連線字串主機不是本機：" + uh);
    }
  }
  if (process.env.PGHOSTADDR) throw new RemoteDatabaseForbiddenError("不允許 PGHOSTADDR");
  const local = h === "" || h.startsWith("/") || ["localhost", "127.0.0.1", "::1"].includes(h);
  if (!local) throw new RemoteDatabaseForbiddenError("主機不是本機：" + h);
  if (port && !/^\d+$/.test(String(port))) throw new RemoteDatabaseForbiddenError("連接埠格式不正確");
  return { host: h, port: String(port || "5432") };
}

const q = (v) => (v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'");

function makeRunner(target) {
  const env = { ...process.env, PGHOST: target.host || "/var/run/postgresql", PGPORT: target.port, PGUSER: target.user || "postgres", DATABASE_URL: "", PG_URL: "" };
  delete env.PGHOSTADDR;
  return function psql(sql, db, { tuplesOnly = true } = {}) {
    const args = ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db];
    if (tuplesOnly) args.push("-At", "-F", "|");
    const r = spawnSync("psql", args, { input: sql, encoding: "utf8", env, maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) throw new Error("PSQL_FAILED(" + db + "): " + String(r.stderr || r.error?.message || "").trim());
    return String(r.stdout ?? "").trim();
  };
}

const OBJECT_COUNTS_SQL = `select
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p') and c.relname like 'ai\\_lawyer\\_%'),
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p') and c.relname like 'ai\\_lawyer\\_%' and c.relrowsecurity),
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('v','m') and c.relname like 'ai\\_lawyer\\_%'),
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'ai\\_lawyer\\_%')`;

function objectCounts(psql, db) {
  const [tables, rls, views, functions] = psql(OBJECT_COUNTS_SQL, db).split("|").map(Number);
  return { ai_lawyer_tables: tables, ai_lawyer_tables_with_rls: rls, ai_lawyer_views: views, ai_lawyer_functions: functions };
}

function preflightStatus(psql, db) {
  const out = psql("\\i " + path.join(MIGRATIONS_DIR, "000_preflight_readonly_check.sql"), db, { tuplesOnly: false });
  const m = out.match(/ai_lawyer_conflicts\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\w+)/);
  const cap = out.match(/\|\s*(OK|STOP_4_5GB_REACHED|STOP_5GB_REACHED)\s*$/m);
  return {
    conflict_status: m ? m[5] : "UNKNOWN",
    preflight_counts: m ? { tables: Number(m[1]), views: Number(m[2]), functions: Number(m[3]), tables_without_rls: Number(m[4]) } : null,
    capacity_status: cap ? cap[1] : "UNKNOWN",
    statements_executed: (out.match(/check_name/g) || []).length,
  };
}

function asUser(psql, db, userId, sql) {
  const out = psql(["begin;", "set local role authenticated;", "select set_config('request.jwt.claim.sub', " + q(userId) + ", true);", sql, "commit;"].join("\n"), db);
  const lines = out.split("\n");
  return lines.slice(1).join("\n").trim();
}

export async function runStep4LocalRehearsal(options = {}) {
  const host = options.host ?? process.env.PGHOST ?? "/workspace/bot02-ai-lawyer/pg";
  const port = options.port ?? process.env.PGPORT ?? "55432";
  const target = assertLocalOnlyTarget({ host, port, databaseUrl: options.databaseUrl ?? "" });
  target.user = options.user ?? process.env.PGUSER ?? "postgres";
  const adminDb = options.adminDatabase ?? "postgres";
  const templateDb = options.templateDatabase ?? "ai_lawyer_chain";
  const chlawPath = options.chlawPath ?? DEFAULT_CHLAW;
  const laws = options.laws ?? SIX_CODES;
  const psql = makeRunner(target);
  const started = Date.now();
  const db = "ai_lawyer_w11_rehearsal_" + process.pid + "_" + Date.now().toString(36);
  const steps = [];
  const evidence = {
    rehearsal: "step4-local-rehearsal-v2",
    started_at: new Date().toISOString(),
    target: { host: target.host, port: target.port, local_only_guard: "PASS", temporary_database: db, template_database: templateDb },
    steps,
    overall_status: "FAIL",
  };
  const step = (no, name, fn) => {
    const t0 = Date.now();
    const rec = { step: no, name, status: "FAIL" };
    try {
      const detail = fn();
      Object.assign(rec, detail);
      if (rec.status !== "FAIL_SET") rec.status = rec.passed ? "PASS" : "FAIL";
    } catch (e) {
      rec.status = "FAIL";
      rec.error = String(e.message ?? e).slice(0, 800);
    }
    rec.duration_ms = Date.now() - t0;
    steps.push(rec);
    return rec;
  };

  const version = psql("show server_version", adminDb);
  evidence.server_version = version;
  if (!/^17\.12/.test(version)) throw new Error("LOCAL_PG_VERSION_UNEXPECTED: " + version);

  let created = false;
  try {
    psql("drop database if exists " + db, adminDb);
    const hasTemplate = psql("select count(*) from pg_database where datname = " + q(templateDb), adminDb) === "1";
    psql("create database " + db + (hasTemplate ? " template " + templateDb : ""), adminDb);
    created = true;
    evidence.target.template_used = hasTemplate;

    step(1, "000 唯讀健康檢查（套用前）", () => {
      const p = preflightStatus(psql, db);
      const c = objectCounts(psql, db);
      return { ...p, ...c, passed: p.conflict_status === "CLEAN_BEFORE_001" && c.ai_lawyer_tables === 0 && c.ai_lawyer_views === 0 && c.ai_lawyer_functions === 0 };
    });

    step(2, "001 → 004 up", () => {
      const applied = [];
      for (const f of ["001_ai_lawyer_schema_extension.up.sql", "002_ai_lawyer_search_indexes.up.sql", "003_ai_lawyer_case_memory.up.sql", "004_ai_lawyer_reasoning_audit_snapshots.up.sql"]) {
        psql("\\i " + path.join(MIGRATIONS_DIR, f), db);
        applied.push(f);
      }
      const c = objectCounts(psql, db);
      const policies = Number(psql("select count(*) from pg_policies where tablename like 'ai\\_lawyer\\_%'", db));
      return { applied, ...c, rls_policies: policies, passed: c.ai_lawyer_tables === 21 && c.ai_lawyer_tables_with_rls === 21 && c.ai_lawyer_views === 3 && c.ai_lawyer_functions === 8 };
    });

    let prepared = [];
    let batchTag = null;
    step(3, "抽樣匯入六法（真實 ChLaw.json）", () => {
      let json, sha256, source;
      if (options.fixture) { json = options.fixture; sha256 = contentSha256(JSON.stringify(options.fixture)); source = "injected_fixture"; }
      else { ({ json, sha256 } = loadChLaw(chlawPath)); source = chlawPath; }
      const retrieved_at = options.retrievedAt ?? new Date(fs.statSync(chlawPath).mtime).toISOString();
      batchTag = "bot02-step4-rehearsal-" + sha256.slice(0, 12);
      prepared = findMojLaws(json, laws).map((law) => {
        const parsed = parseMojLaw(law);
        const { record, validation } = toStandardRecord(parsed, { retrieved_at });
        if (!validation.ok) throw new Error("STANDARD_RECORD_INVALID " + law.LawName);
        return { parsed, record };
      });
      const sql = ["begin;",
        "insert into public.ai_lawyer_import_batches (data_source_id, batch_kind, status, source_file_name, source_sha256, source_update_label, started_at) select id, 'statute_current', 'processing', " + q(path.basename(chlawPath)) + ", " + q(sha256) + ", " + q(batchTag) + ", now() from public.ai_lawyer_data_sources where source_key = " + q(MOJ_SOURCE_KEY) + ";",
        ...prepared.map(({ parsed, record }) => buildLawSql(parsed, record, { batchTag })),
        "update public.ai_lawyer_import_batches set status = 'completed', completed_at = now() where source_update_label = " + q(batchTag) + ";",
        "commit;"].join("\n");
      psql(sql, db);
      const counts = psql("select (select count(*) from public.ai_lawyer_data_sources where source_key = " + q(MOJ_SOURCE_KEY) + "), (select count(*) from public.ai_lawyer_statutes), (select count(*) from public.ai_lawyer_statute_versions), (select count(*) from public.ai_lawyer_statute_articles), (select count(*) from public.ai_lawyer_legal_records), (select count(*) from public.ai_lawyer_version_conflicts)", db).split("|").map(Number);
      const [data_sources, statutes, versions, articles, legal_records, conflicts] = counts;
      return {
        source, source_file_sha256: sha256,
        laws: prepared.map(({ parsed }) => ({ title: parsed.statute.title, pcode: parsed.statute.statute_code, entries: parsed.entries.length, content_sha256: parsed.version.content_sha256 })),
        row_counts: { ai_lawyer_data_sources_moj: data_sources, ai_lawyer_statutes: statutes, ai_lawyer_statute_versions: versions, ai_lawyer_statute_articles: articles, ai_lawyer_legal_records: legal_records, ai_lawyer_version_conflicts: conflicts },
        passed: statutes === laws.length && versions === laws.length && legal_records === laws.length && articles > 0 && conflicts === 0,
      };
    });

    step(4, "查詢條文與雙使用者 RLS 隔離", () => {
      const UA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const UB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      const sample = psql("select st.title || '|' || a.article_key || '|' || a.content_sha256 from public.ai_lawyer_statute_articles a join public.ai_lawyer_statutes st on st.id = a.statute_id where st.statute_code = 'B0000001' and a.article_key = '125'", db);
      const viewCount = Number(psql("select count(*) from public.ai_lawyer_current_articles_v", db));
      const caseA = asUser(psql, db, UA, "insert into public.ai_lawyer_cases (user_id, title, case_type) values (" + q(UA) + ", '預演案件 A', 'civil') returning id;").split("\n")[0];
      const caseB = asUser(psql, db, UB, "insert into public.ai_lawyer_cases (user_id, title, case_type) values (" + q(UB) + ", '預演案件 B', 'civil') returning id;").split("\n")[0];
      const factA = "預演：A 的案件事實";
      const factB = "預演：B 的案件事實";
      asUser(psql, db, UA, "insert into public.ai_lawyer_case_facts (case_id, user_id, fact_text, content_sha256) values (" + q(caseA) + ", " + q(UA) + ", " + q(factA) + ", " + q(contentSha256(factA)) + ");");
      asUser(psql, db, UB, "insert into public.ai_lawyer_case_facts (case_id, user_id, fact_text, content_sha256) values (" + q(caseB) + ", " + q(UB) + ", " + q(factB) + ", " + q(contentSha256(factB)) + ");");
      const cnt = (u, sql) => Number(asUser(psql, db, u, sql).split("\n").pop());
      const rls = {
        userA_own_cases: cnt(UA, "select count(*) from public.ai_lawyer_cases where id = " + q(caseA) + ";"),
        userA_visible_cases_total: cnt(UA, "select count(*) from public.ai_lawyer_cases;"),
        userB_sees_userA_case: cnt(UB, "select count(*) from public.ai_lawyer_cases where id = " + q(caseA) + ";"),
        userB_sees_userA_facts: cnt(UB, "select count(*) from public.ai_lawyer_case_facts where case_id = " + q(caseA) + ";"),
        userA_sees_userB_case: cnt(UA, "select count(*) from public.ai_lawyer_cases where id = " + q(caseB) + ";"),
        userA_sees_userB_facts: cnt(UA, "select count(*) from public.ai_lawyer_case_facts where case_id = " + q(caseB) + ";"),
        userB_own_cases: cnt(UB, "select count(*) from public.ai_lawyer_cases where id = " + q(caseB) + ";"),
        userA_own_facts: cnt(UA, "select count(*) from public.ai_lawyer_case_facts where case_id = " + q(caseA) + ";"),
      };
      let crossInsertBlocked = false;
      try { asUser(psql, db, UB, "insert into public.ai_lawyer_case_facts (case_id, user_id, fact_text, content_sha256) values (" + q(caseA) + ", " + q(UB) + ", 'B 注入', " + q(contentSha256("B 注入")) + ");"); } catch { crossInsertBlocked = true; }
      rls.userB_insert_into_userA_case_blocked = crossInsertBlocked;
      const role = asUser(psql, db, UA, "select current_user;").split("\n").pop();
      return {
        query_sample: sample, current_articles_view_rows: viewCount, executed_as_role: role, case_ids: { userA: caseA, userB: caseB }, rls,
        passed: Boolean(sample) && viewCount > 0 && role === "authenticated" && rls.userA_own_cases === 1 && rls.userA_visible_cases_total === 1 && rls.userB_sees_userA_case === 0 && rls.userB_sees_userA_facts === 0 && rls.userA_sees_userB_case === 0 && rls.userA_sees_userB_facts === 0 && rls.userB_own_cases === 1 && rls.userA_own_facts === 1 && crossInsertBlocked,
      };
    });

    step(5, "模擬 SHA-256 衝突自動停機", () => {
      const first = prepared[0];
      if (!first) throw new Error("NO_INGESTED_RECORD");
      // Wave 12：先把既有紀錄提升為 CONFIRMED（只改 verification_status / verified_at / verified_by，這些欄位不在不可變清單內；不停用任何 trigger）
      const statusBeforePromotion = psql("select verification_status from public.ai_lawyer_legal_records where source_id = " + q(first.record.source_id) + " and record_status <> 'QUARANTINED'", db);
      psql("update public.ai_lawyer_legal_records set verification_status = 'CONFIRMED', verified_at = now(), verified_by = 'local-rehearsal-reviewer（本機預演標記，非正式審核）' where source_id = " + q(first.record.source_id) + " and record_status = 'ACTIVE';", db);
      const snap = "select record_id || '|' || verification_status || '|' || content_sha256 || '|' || record_status || '|' || md5(coalesce(content_text,'')) || '|' || coalesce(verified_by,'') from public.ai_lawyer_legal_records where source_id = " + q(first.record.source_id) + " and record_status <> 'QUARANTINED'";
      const before = psql(snap, db);
      const confirmedBefore = before.split("|")[1] === "CONFIRMED";
      const tamperedText = canonicalizeContent(first.parsed.version.full_text + "\n（模擬竄改：本行僅存在於本機預演）");
      const tamper = { content_sha256: contentSha256(tamperedText), record_id: deterministicUuid("w11-tamper|" + first.record.record_id), full_text: tamperedText };
      psql("begin;\n" + buildLawSql(first.parsed, first.record, { batchTag, tamper }) + "\ncommit;", db);
      const conflicts = psql("select conflict_type || '|' || ingestion_status || '|' || verification_status || '|' || existing_sha256 || '|' || incoming_sha256 from public.ai_lawyer_version_conflicts", db).split("\n").filter(Boolean);
      const incoming = psql("select record_status || '|' || ingestion_status from public.ai_lawyer_legal_records where record_id = " + q(tamper.record_id), db);
      const after = psql(snap, db);
      const openConflicts = Number(psql("select count(*) from public.ai_lawyer_version_conflicts where conflict_type <> 'DUPLICATE_SAME_HASH' and resolved_at is null", db));
      // 停機規則：只要有未解決的版本衝突，後續批次一律不再匯入
      const decision = openConflicts > 0 ? "HALT_ON_SHA256_CONFLICT" : "CONTINUE";
      const remaining = prepared.slice(1).map((p) => p.parsed.statute.title);
      const haltedLaws = decision === "HALT_ON_SHA256_CONFLICT" ? remaining : [];
      return {
        target_law: first.parsed.statute.title,
        existing_status_before_promotion: statusBeforePromotion,
        existing_confirmed_before_conflict: confirmedBefore,
        promotion_method: "UPDATE verification_status='CONFIRMED' + verified_at + verified_by（trigger 保持啟用）",
        existing_before: before, existing_after: after,
        existing_record_unchanged: before === after,
        incoming_sha256: tamper.content_sha256,
        conflicts, incoming_record: incoming || null,
        open_conflicts: openConflicts,
        ingestion_decision: decision,
        halted_remaining_laws: haltedLaws,
        passed: conflicts.length === 1 && /HASH_MISMATCH\|HALTED_VERSION_CONFLICT/.test(conflicts[0]) && before === after && decision === "HALT_ON_SHA256_CONFLICT" && /^QUARANTINED\|HALTED_VERSION_CONFLICT$/.test(incoming) && confirmedBefore && after.split("|")[1] === "CONFIRMED",
      };
    });

    step(6, "004 → 001 down 回退", () => {
      const applied = [];
      for (const f of ["004_ai_lawyer_reasoning_audit_snapshots.down.sql", "003_ai_lawyer_case_memory.down.sql", "002_ai_lawyer_search_indexes.down.sql", "001_ai_lawyer_schema_extension.down.sql"]) {
        psql("\\i " + path.join(MIGRATIONS_DIR, f), db);
        applied.push(f);
      }
      const c = objectCounts(psql, db);
      return { applied, ...c, passed: c.ai_lawyer_tables === 0 && c.ai_lawyer_views === 0 && c.ai_lawyer_functions === 0 };
    });

    step(7, "000 唯讀複查（回退後）", () => {
      const p = preflightStatus(psql, db);
      const c = objectCounts(psql, db);
      const dark = psql("select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname like 'dark\\_star\\_legal\\_%'", db);
      return { ...p, ...c, dark_star_legal_objects_preserved: Number(dark), passed: p.conflict_status === "CLEAN_BEFORE_001" && c.ai_lawyer_tables === 0 && c.ai_lawyer_views === 0 && c.ai_lawyer_functions === 0 };
    });
  } finally {
    if (created) {
      try {
        psql("select pg_terminate_backend(pid) from pg_stat_activity where datname = " + q(db) + " and pid <> pg_backend_pid()", adminDb);
        psql("drop database if exists " + db, adminDb);
        evidence.temporary_database_dropped = psql("select count(*) from pg_database where datname = " + q(db), adminDb) === "0";
      } catch (e) {
        evidence.temporary_database_dropped = false;
        evidence.cleanup_error = String(e.message ?? e);
      }
    }
  }
  evidence.total_duration_ms = Date.now() - started;
  evidence.steps_passed = steps.filter((s) => s.status === "PASS").length;
  evidence.overall_status = steps.length === 7 && evidence.steps_passed === 7 && evidence.temporary_database_dropped ? "PASS" : "FAIL";
  evidence.live_supabase_touched = false;
  return evidence;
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
    const ev = await runStep4LocalRehearsal({ host: a.host, port: a.port, databaseUrl: a["database-url"], chlawPath: a.input });
    const text = JSON.stringify(ev, null, 2) + "\n";
    if (a.out) fs.writeFileSync(a.out, text);
    process.stdout.write(text);
    process.exit(ev.overall_status === "PASS" ? 0 : 1);
  } catch (e) {
    const code = e.code === "REMOTE_DATABASE_FORBIDDEN" ? 3 : 2;
    process.stdout.write(JSON.stringify({ overall_status: "REFUSED", error: e.code ?? "REHEARSAL_ERROR", message: String(e.message ?? e) }, null, 2) + "\n");
    process.exit(code);
  }
}
