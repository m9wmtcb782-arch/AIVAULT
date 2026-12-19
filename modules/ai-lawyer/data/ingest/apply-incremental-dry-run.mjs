#!/usr/bin/env node
/**
 * AIVAULT AI LAWYER — Bot 02（Wave 6）
 * 增量同步「本機限定」dry-run CLI
 *
 * 用法：
 *   node apply-incremental-dry-run.mjs --baseline base.json --incoming inc.json [--json-out plan.json] [--md-out plan.md]
 *        [--pg --baseline-from 2020-01-01] [--commit]
 *
 * - 以 incremental-sync-planner.mjs 比較兩個快照，輸出 JSON 與 Markdown 稽核報告。
 * - --pg：把規劃套用到「本機 Unix socket」PostgreSQL（交易內執行）。預設 ROLLBACK；加 --commit 才保留。
 * - 安全防護：PGHOST 必須以 / 開頭；TCP 主機、Supabase 主機、遠端 DATABASE_URL、PGHOSTADDR 一律拒絕（REFUSED_NON_LOCAL_DB）。
 * - 不連網、不讀取任何金鑰。
 */
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { planIncrementalSync, normalizeSnapshot, renderSyncReportMarkdown } from "./incremental-sync-planner.mjs";
import { contentSha256 } from "../core/versioning-core.mjs";

export function assertLocalPgTarget(env = process.env) {
  const host = env.PGHOST ?? "";
  const url = env.DATABASE_URL ?? env.PG_URL ?? "";
  const bad = /(supabase\.(co|com)|pooler\.supabase|amazonaws|neon\.tech)/i;
  if (url) {
    let u;
    try { u = new URL(url); } catch { throw new Error("REFUSED_NON_LOCAL_DB: DATABASE_URL 無法解析"); }
    if (bad.test(u.hostname) || !["localhost", "127.0.0.1", "::1", ""].includes(u.hostname)) throw new Error("REFUSED_NON_LOCAL_DB: 只允許本機資料庫");
  }
  if (bad.test(host)) throw new Error("REFUSED_NON_LOCAL_DB: 拒絕 Supabase 主機");
  if (!host.startsWith("/")) throw new Error("REFUSED_NON_LOCAL_DB: PGHOST 必須是本機 Unix socket 目錄（以 / 開頭）");
  if (env.PGHOSTADDR) throw new Error("REFUSED_NON_LOCAL_DB: 不允許 PGHOSTADDR");
  return { host, database: env.PGDATABASE ?? "postgres" };
}

const lit = (v) => (v === null || v === undefined ? "null" : "'" + (typeof v === "object" ? JSON.stringify(v) : String(v)).replace(/'/g, "''") + "'");
const SRC = "TW_MOJ_LAW_OPENAPI_CH_LAW:";
const textOf = (s) => s.articles.map((a) => (a.article_no_raw ? a.article_no_raw + "\n" : "") + (a.content ?? "")).join("\n");
const COLS = "insert into public.ai_lawyer_legal_records (source_id, jurisdiction, document_type, title, citation, source_url, retrieved_at, effective_from, effective_to, version_label, license_status, verification_status, content_sha256, ingestion_status, layer, content_text, interval_basis, metadata) ";

function values(s, sha, from, to, meta) {
  return [lit(SRC + s.statute_code), "'TW'", "'statute'", lit(s.title), lit(s.statute_code), lit("https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=" + s.statute_code), "now()", lit(from), lit(to), lit(s.version_label), "'OPEN_LICENSE'", "'PENDING'", lit(sha)].join(", ") +
    ", 'INGESTED', 'FIXED_LEGAL_KNOWLEDGE', " + lit(textOf(s)) + ", " + lit(from ? "history_text" : "unknown") + ", " + lit(meta) + "::jsonb";
}

function insertSql(s, sha = s.content_sha256) {
  return COLS + "values (" + values(s, sha, s.effective_from ?? null, s.effective_to ?? null, { dry_run: true }) + ");";
}

/** 產生套用 SQL：先載入基準（若不存在），再依規劃套用新進快照 */
export function buildApplySql(baselineSnapshot, incomingSnapshot, plan, { baselineFrom = null } = {}) {
  const base = normalizeSnapshot(baselineSnapshot);
  const inc = normalizeSnapshot(incomingSnapshot);
  const sql = [];
  for (const s of base.statutes) {
    sql.push(COLS + "select " + values(s, s.content_sha256, s.effective_from ?? baselineFrom, s.effective_to ?? null, { dry_run: true, baseline: true }) +
      " where not exists (select 1 from public.ai_lawyer_legal_records where citation = " + lit(s.statute_code) + " and version_label = " + lit(s.version_label) + " and record_status <> 'QUARANTINED');");
  }
  for (const item of plan.items) {
    const s = inc.statutes.find((x) => x.statute_code === item.statute_code && x.version_label === item.incoming_version_label && x.content_sha256 === item.incoming_content_sha256)
      ?? inc.statutes.find((x) => x.statute_code === item.statute_code);
    if (!s) continue;
    if (item.action === "NEW_STATUTE") sql.push(insertSql(s));
    else if (item.action === "AMENDED_STATUTE") {
      if (item.incoming_effective_from) {
        const d = lit(item.incoming_effective_from) + "::date";
        sql.push("update public.ai_lawyer_legal_records set effective_to = " + lit(item.incoming_effective_from) + " where citation = " + lit(item.statute_code) + " and version_label = " + lit(item.baseline_version_label) + " and record_status <> 'QUARANTINED' and effective_from < " + d + " and (effective_to is null or effective_to > " + d + ");");
      }
      sql.push(insertSql(s));
    } else if (item.action === "SKIPPED_DUPLICATE" || item.action === "HALTED_VERSION_CONFLICT") {
      // 交給資料庫觸發器判定：相同雜湊 → SKIPPED_DUPLICATE；不同雜湊 → 隔離為 HALTED_VERSION_CONFLICT
      const text = textOf(s);
      const sha = item.action === "HALTED_VERSION_CONFLICT" && contentSha256(text) !== s.content_sha256 ? contentSha256(text) : s.content_sha256;
      sql.push(insertSql(s, sha));
    }
  }
  return sql.join("\n");
}

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith("--")) continue;
    const key = k.slice(2);
    if (["pg", "commit"].includes(key)) a[key] = true;
    else a[key] = argv[++i];
  }
  return a;
}

export function runCli(argv, env = process.env) {
  const a = parseArgs(argv);
  if (!a.baseline || !a.incoming) throw new Error("USAGE: --baseline <file> --incoming <file> [--json-out f] [--md-out f] [--pg] [--commit]");
  const baseline = JSON.parse(fs.readFileSync(a.baseline, "utf8").replace(/^\uFEFF/, ""));
  const incoming = JSON.parse(fs.readFileSync(a.incoming, "utf8").replace(/^\uFEFF/, ""));
  const plan = planIncrementalSync(baseline, incoming);
  const result = { ...plan, db_apply: null };

  if (a.pg) {
    const target = assertLocalPgTarget(env);
    const sql = ["begin;", buildApplySql(baseline, incoming, plan, { baselineFrom: a["baseline-from"] ?? null }),
      "select json_build_object(" +
      "'records', (select coalesce(json_agg(x), '[]'::json) from (select citation, version_label, effective_from, effective_to, record_status, ingestion_status from public.ai_lawyer_legal_records order by citation, version_label, record_status) x)," +
      "'events', (select coalesce(json_agg(y), '[]'::json) from (select citation, version_label, conflict_type, ingestion_status from public.ai_lawyer_version_conflicts order by created_at) y));",
      a.commit ? "commit;" : "rollback;"].join("\n");
    const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", target.database], { input: sql, encoding: "utf8", env: { ...env, PGHOST: target.host } });
    if (r.status !== 0) throw new Error("LOCAL_PG_APPLY_FAILED: " + (r.stderr || "").trim().split("\n")[0]);
    const text = r.stdout.trim();
    const start = text.indexOf('{"records"');
    let parsed = {};
    if (start >= 0) {
      try { parsed = JSON.parse(text.slice(start)); } catch { parsed = JSON.parse(text.slice(start).split("\n")[0]); }
    }
    result.db_apply = { target: "local_unix_socket", database: target.database, committed: Boolean(a.commit), records: parsed.records ?? [], events: parsed.events ?? [] };
  }

  const json = JSON.stringify(result, null, 2);
  const fence = String.fromCharCode(96).repeat(3);
  const md = renderSyncReportMarkdown(plan) + (result.db_apply ? "\n\n## 本機資料庫套用結果（" + (result.db_apply.committed ? "已 COMMIT" : "已 ROLLBACK，dry-run") + "）\n\n" + fence + "json\n" + JSON.stringify(result.db_apply, null, 2) + "\n" + fence + "\n" : "");
  if (a["json-out"]) fs.writeFileSync(a["json-out"], json + "\n");
  if (a["md-out"]) fs.writeFileSync(a["md-out"], md);
  if (!a["json-out"] && !a["md-out"]) process.stdout.write(json + "\n\n" + md + "\n");
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    runCli(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(String(e.message ?? e) + "\n");
    process.exit(String(e.message).startsWith("REFUSED_NON_LOCAL_DB") ? 3 : 1);
  }
}
