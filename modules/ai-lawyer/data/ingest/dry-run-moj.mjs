#!/usr/bin/env node
/**
 * AIVAULT AI LAWYER — Bot 02
 * 全國法規資料庫 OpenAPI 法規：本機 dry-run 匯入管線
 *
 * 用法：
 *   node dry-run-moj.mjs --input /path/ChLaw.json --laws 中華民國刑法,勞動基準法 --out-json /tmp/out.json [--out-sql /tmp/out.sql]
 *   ... [--pg] 以 psql 在「本機」PostgreSQL 執行（交易內 ROLLBACK，或 --commit 才保留）
 *   環境變數：PGHOST（必須是 Unix socket 目錄或以 / 開頭的路徑）、PGPORT、PGDATABASE、PGUSER
 *
 * 安全防護：
 *   - 只允許 Unix socket（PGHOST 以 / 開頭）；任何 TCP 主機、Supabase 主機（*.supabase.co / *.supabase.com / pooler）一律拒絕。
 *   - 不讀取任何金鑰；不連網。
 *   - 預設整批在交易中執行並 ROLLBACK（dry-run）。
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { contentSha256, canonicalizeContent } from "../core/versioning-core.mjs";
import { parseMojLaw, findMojLaws } from "./moj-statute-parser.mjs";
import { toStandardRecord, deterministicUuid, MOJ_SOURCE_KEY } from "./standardize-moj.mjs";

export function assertLocalPgTarget(env = process.env) {
  const host = env.PGHOST ?? "";
  const url = env.DATABASE_URL ?? env.PG_URL ?? "";
  const bad = /(supabase\.(co|com)|pooler\.supabase|amazonaws|neon\.tech)/i;
  if (url) {
    let u;
    try { u = new URL(url); } catch { throw new Error("REFUSED_NON_LOCAL_DB: DATABASE_URL 無法解析"); }
    const h = u.hostname;
    if (bad.test(h) || !["localhost", "127.0.0.1", "::1", ""].includes(h)) {
      throw new Error("REFUSED_NON_LOCAL_DB: 只允許本機資料庫，拒絕 " + h);
    }
  }
  if (!host.startsWith("/")) {
    throw new Error("REFUSED_NON_LOCAL_DB: PGHOST 必須是本機 Unix socket 目錄（以 / 開頭），收到：" + (host || "(未設定)"));
  }
  if (env.PGHOSTADDR) throw new Error("REFUSED_NON_LOCAL_DB: 不允許 PGHOSTADDR");
  return { host, port: env.PGPORT ?? "5432", database: env.PGDATABASE ?? "postgres" };
}

const q = (v) => (v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'");
const jq = (v) => q(JSON.stringify(v)) + "::jsonb";

export function loadChLaw(file) {
  const buf = fs.readFileSync(file);
  const json = JSON.parse(buf.toString("utf8").replace(/^\uFEFF/, ""));
  return { json, sha256: createHash("sha256").update(buf).digest("hex") };
}

/** 建立一部法規的匯入 SQL（全部冪等；衝突由資料庫 trigger 攔截） */
export function buildLawSql(parsed, record, { batchTag, tamper = null } = {}) {
  const s = parsed.statute;
  const v = parsed.version;
  const out = [];
  const contentSha = tamper ? tamper.content_sha256 : v.content_sha256;
  const recId = tamper ? tamper.record_id : record.record_id;
  out.push("-- " + s.title + " (" + s.statute_code + ")" + (tamper ? " [模擬竄改]" : ""));
  out.push(
    "insert into public.ai_lawyer_statutes (jurisdiction_code, language_code, statute_code, title, title_en, law_level, category_path, status, official_url, latest_amended_date, data_source_id) " +
    "select " + [q(s.jurisdiction_code), q(s.language_code), q(s.statute_code), q(s.title), q(s.title_en), q(s.law_level), q(s.category_path), q(s.status), q(s.official_url), q(s.latest_amended_date)].join(", ") +
    ", (select id from public.ai_lawyer_data_sources where source_key = " + q(MOJ_SOURCE_KEY) + ") " +
    "on conflict (jurisdiction_code, language_code, statute_code) do nothing;"
  );
  if (!tamper) {
    out.push(
      "insert into public.ai_lawyer_statute_versions (statute_id, version_label, version_kind, amended_date, effective_basis, is_current, foreword, histories_text, official_url, content_sha256, source_fetched_at, import_batch_id, metadata) " +
      "select st.id, " + q(v.version_label) + ", " + q(v.version_kind) + ", " + q(v.amended_date) + ", 'unknown', true, " + q(v.foreword) + ", " + q(v.histories_text) + ", " + q(s.official_url) + ", " + q(v.content_sha256) + ", " + q(record.retrieved_at) + "::timestamptz, " +
      "(select id from public.ai_lawyer_import_batches where source_update_label = " + q(batchTag) + " order by created_at desc limit 1), " +
      jq({ moj_effective_date_raw: v.moj_effective_date_raw, moj_effective_note: v.moj_effective_note, note: "LawEffectiveDate 不作整部法規 effective_from；未知保持 null" }) + " " +
      "from public.ai_lawyer_statutes st where st.jurisdiction_code = 'TW' and st.statute_code = " + q(s.statute_code) + " " +
      "on conflict (statute_id, content_sha256) do nothing;"
    );
    for (const e of parsed.entries) {
      const meta = e.structure ? { paragraphs: e.structure.paragraphs, lossless: e.structure.lossless } : {};
      out.push(
        "insert into public.ai_lawyer_statute_articles (version_id, statute_id, ordinal, entry_type, article_no_raw, article_key, chapter_path, content, content_sha256, metadata) " +
        "select sv.id, sv.statute_id, " + e.ordinal + ", " + q(e.entry_type) + ", " + q(e.article_no_raw) + ", " + q(e.article_key) + ", " + q(e.chapter_path) + ", " + q(e.content) + ", " + q(e.content_sha256) + ", " + jq(meta) + " " +
        "from public.ai_lawyer_statute_versions sv join public.ai_lawyer_statutes st on st.id = sv.statute_id " +
        "where st.statute_code = " + q(s.statute_code) + " and sv.content_sha256 = " + q(v.content_sha256) + " " +
        "on conflict (version_id, ordinal) do nothing;"
      );
    }
  }
  const r = record;
  out.push(
    "insert into public.ai_lawyer_legal_records (record_id, source_id, jurisdiction, document_type, title, citation, source_url, published_at, retrieved_at, effective_from, effective_to, version_label, license_status, verification_status, content_sha256, ingestion_status, verified_at, verified_by, created_at, updated_at, layer, content_text, interval_basis, metadata) values (" +
    [q(recId), q(r.source_id), q(r.jurisdiction), q(r.document_type), q(r.title), q(r.citation), q(r.source_url), q(r.published_at), q(r.retrieved_at), q(r.effective_from), q(r.effective_to), q(r.version_label), q(r.license_status), q(r.verification_status), q(contentSha), "'INGESTED'", "null", "null", q(r.created_at), q(r.updated_at)].join(", ") +
    ", 'FIXED_LEGAL_KNOWLEDGE', " + q(tamper ? tamper.full_text : v.full_text) + ", 'unknown', " + jq({ license_name: r.license_name, pcode: s.statute_code, simulated_tamper: Boolean(tamper) }) + ");"
  );
  return out.join("\n");
}

function runPsql(sql, target) {
  const res = spawnSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", target.database, "-At", "-F", "|"], {
    input: sql,
    encoding: "utf8",
    env: { ...process.env, PGHOST: target.host },
    maxBuffer: 256 * 1024 * 1024,
  });
  return { code: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

function args(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith("--")) {
      const key = k.slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) a[key] = argv[++i];
      else a[key] = true;
    }
  }
  return a;
}

async function main() {
  const a = args(process.argv.slice(2));
  if (!a.input) throw new Error("需要 --input ChLaw.json");
  const names = String(a.laws ?? "中華民國刑法,勞動基準法").split(",").map((x) => x.trim()).filter(Boolean);
  const { json, sha256 } = loadChLaw(a.input);
  const laws = findMojLaws(json, names);
  const retrieved_at = a["retrieved-at"] ?? new Date(fs.statSync(a.input).mtime).toISOString();
  const batchTag = "bot02-moj-dry-run-" + sha256.slice(0, 12);

  const prepared = laws.map((law) => {
    const parsed = parseMojLaw(law);
    const { record, validation } = toStandardRecord(parsed, { retrieved_at });
    if (!validation.ok) throw new Error("STANDARD_RECORD_INVALID " + law.LawName + " " + JSON.stringify(validation.errors));
    return { parsed, record };
  });

  const report = {
    mode: a.pg ? "local_postgresql" : "json_only",
    source_file_sha256: sha256,
    source_update_date: json.UpdateDate ?? null,
    retrieved_at,
    laws: prepared.map(({ parsed, record }) => ({
      title: parsed.statute.title,
      pcode: parsed.statute.statute_code,
      version_label: parsed.version.version_label,
      law_modified_date: parsed.statute.latest_amended_date,
      moj_effective_date_raw: parsed.version.moj_effective_date_raw,
      effective_from: parsed.version.effective_from,
      content_sha256: parsed.version.content_sha256,
      record_id: record.record_id,
      license_status: record.license_status,
      license_name: record.license_name,
      stats: parsed.stats,
    })),
    standard_records: prepared.map((p) => p.record),
  };

  const sqlParts = ["begin;",
    "insert into public.ai_lawyer_import_batches (data_source_id, batch_kind, status, source_file_name, source_sha256, source_update_label, started_at) " +
    "select id, 'statute_current', 'processing', " + q(path.basename(a.input)) + ", " + q(sha256) + ", " + q(batchTag) + ", now() from public.ai_lawyer_data_sources where source_key = " + q(MOJ_SOURCE_KEY) + ";",
  ];
  for (const { parsed, record } of prepared) sqlParts.push(buildLawSql(parsed, record, { batchTag }));
  sqlParts.push(
    "update public.ai_lawyer_import_batches b set status = case when exists (select 1 from public.ai_lawyer_import_batches o where o.id <> b.id and o.status = 'completed' and o.data_source_id = b.data_source_id and o.batch_kind = b.batch_kind and o.source_sha256 = b.source_sha256) then 'cancelled' else 'completed' end, " +
    "error_message = case when exists (select 1 from public.ai_lawyer_import_batches o where o.id <> b.id and o.status = 'completed' and o.data_source_id = b.data_source_id and o.batch_kind = b.batch_kind and o.source_sha256 = b.source_sha256) then '相同來源檔已完成匯入，本次為冪等重跑' else null end, completed_at = now(), " +
    "items_inserted = (select count(*) from public.ai_lawyer_statute_versions v where v.import_batch_id = b.id), " +
    "items_total = " + prepared.length + " where b.source_update_label = " + q(batchTag) + ";"
  );
  if (a.pg) sqlParts.push("");
  const baseSql = sqlParts.join("\n");

  if (a["out-json"]) fs.writeFileSync(a["out-json"], JSON.stringify({ ...report, parsed: prepared.map((p) => ({ statute: p.parsed.statute, version: { ...p.parsed.version, full_text: undefined }, entries: p.parsed.entries })) }, null, 2));
  if (a["out-sql"]) fs.writeFileSync(a["out-sql"], baseSql + "\nrollback;\n");

  if (!a.pg) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const target = assertLocalPgTarget();
  const ver = runPsql("show server_version;", target);
  if (ver.code !== 0) throw new Error("LOCAL_PG_CONNECT_FAILED " + ver.stderr);
  const counts = "select 'records', count(*) from public.ai_lawyer_legal_records union all select 'statutes', count(*) from public.ai_lawyer_statutes union all select 'versions', count(*) from public.ai_lawyer_statute_versions union all select 'articles', count(*) from public.ai_lawyer_statute_articles union all select 'conflicts', count(*) from public.ai_lawyer_version_conflicts union all select 'quarantined', count(*) from public.ai_lawyer_legal_records where record_status='QUARANTINED';";

  const script = [];
  script.push("begin;");
  script.push("select 'server_version', current_setting('server_version');");
  script.push("select 'before', '';");
  script.push(counts.replace("select 'records'", "select 'before:'||'records'"));
  // run 1
  script.push(baseSql.replace(/^begin;\n/, ""));
  script.push("select 'after_run1', '';");
  script.push(counts);
  // run 2 identical
  script.push(baseSql.replace(/^begin;\n/, ""));
  script.push("select 'after_run2', '';");
  script.push(counts);
  // tamper simulation on first law
  const first = prepared[0];
  const tamperedText = canonicalizeContent(first.parsed.version.full_text + "\n（模擬竄改：本行僅存在於本機測試）");
  const tamperSha = contentSha256(tamperedText);
  const tamperId = deterministicUuid("tamper|" + first.record.record_id);
  const before = "select 'orig_before', record_id, content_sha256, verification_status, ingestion_status, record_status, updated_at from public.ai_lawyer_legal_records where record_id = " + q(first.record.record_id) + ";";
  script.push(before);
  script.push(buildLawSql(first.parsed, first.record, { batchTag, tamper: { content_sha256: tamperSha, record_id: tamperId, full_text: tamperedText } }));
  script.push("select 'orig_after', record_id, content_sha256, verification_status, ingestion_status, record_status, updated_at from public.ai_lawyer_legal_records where record_id = " + q(first.record.record_id) + ";");
  // repeat tamper → should not duplicate quarantine copy
  script.push(buildLawSql(first.parsed, first.record, { batchTag, tamper: { content_sha256: tamperSha, record_id: deterministicUuid("tamper2|" + first.record.record_id), full_text: tamperedText } }));
  script.push("select 'tamper_sha', " + q(tamperSha) + ";");
  script.push("select 'after_tamper', '';");
  script.push(counts);
  script.push("select 'quarantine_row', record_id, content_sha256, verification_status, ingestion_status, record_status from public.ai_lawyer_legal_records where record_status='QUARANTINED';");
  script.push("select 'conflict', conflict_type, existing_record_id, incoming_record_id, left(existing_sha256,12), left(incoming_sha256,12), verification_status, ingestion_status from public.ai_lawyer_version_conflicts order by created_at, conflict_type;");
  // PIT on real records (effective_from unknown)
  for (const { parsed } of prepared) {
    script.push("select 'pit_real:" + parsed.statute.title + "', coalesce(record_id::text,'-'), coalesce(version_label,'-'), verification_status, coalesce(reason,'-'), match_count from public.ai_lawyer_legal_record_at(" + q(MOJ_SOURCE_KEY + ":" + parsed.statute.statute_code) + ", date '2026-12-19');");
  }

  // PIT 半開區間邊界測試：僅本機、交易內、明確標示為測試列（非法規原文）
  const pitSrc = "LOCAL_PIT_INTERVAL_TEST";
  const pitRow = (label, from, to, text) => "insert into public.ai_lawyer_legal_records (record_id, source_id, jurisdiction, document_type, title, citation, source_url, retrieved_at, effective_from, effective_to, version_label, license_status, verification_status, content_sha256, ingestion_status, verified_at, verified_by, has_transitional_rules, interval_basis, metadata) values (" +
    [q(deterministicUuid("pit|" + label)), q(pitSrc), "'TW'", "'statute'", q("[本機區間測試列，非法規原文] " + label), "'PIT-TEST'", "'https://example.invalid/local-pit-test'", "now()", q(from), q(to), q(label), "'UNKNOWN'", "'CONFIRMED'", q(contentSha256(text)), "'INGESTED'", "now()", "'bot02-local-test'", "false", "'official_explicit'", "'{\"local_test_fixture\": true}'::jsonb"].join(", ") + ");";
  script.push("-- PIT boundary fixture (local only)");
  script.push(pitRow("PIT-V1", "2020-01-01", "2024-01-01", "local pit fixture v1"));
  script.push(pitRow("PIT-V2", "2024-01-01", null, "local pit fixture v2"));
  for (const d of ["2019-12-31", "2020-01-01", "2023-12-31", "2024-01-01", "2026-12-19"]) {
    script.push("select 'pit_boundary:" + d + "', coalesce(version_label,'-'), coalesce(effective_from::text,'-'), coalesce(effective_to::text,'-'), verification_status, coalesce(reason,'-'), match_count from public.ai_lawyer_legal_record_at(" + q(pitSrc) + ", date " + q(d) + ");");
  }
  script.push(a.commit ? "commit;" : "rollback;");
  const res = runPsql(script.join("\n"), target);
  report.local_pg = { server: target, committed: Boolean(a.commit), exit_code: res.code, output: res.stdout.trim().split("\n"), stderr: res.stderr.trim() };
  if (a["out-report"]) fs.writeFileSync(a["out-report"], JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.local_pg, null, 2));
  if (res.code !== 0) process.exitCode = 1;
}

if (import.meta.url === "file://" + process.argv[1] || process.argv[1]?.endsWith("dry-run-moj.mjs")) {
  main().catch((e) => { console.error(e.message); process.exit(2); });
}
