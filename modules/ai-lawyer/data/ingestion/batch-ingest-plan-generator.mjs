#!/usr/bin/env node
/**
 * AIVAULT AI LAWYER — Bot 02（Wave 9）
 * MOJ 分批匯入計畫產生器（只產生離線 dry-run 計畫，不寫任何資料庫）。
 *
 * - Batch 1：核心六法 + 高頻勞動／消費者保護／個人資料保護等法規
 * - Batch 2：訴訟程序與特別法
 * - Batch 3：其餘現行法規（LawAbandonNote 為空）
 * - pcode 一律取自 ChLaw.json 的 LawURL，不自行編造。
 * - 每一批附：max_rows_per_batch、estimated_delta_mb、pre_execution_gate、rollback_condition、sha256_conflict_rule。
 */

import fs from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { parseMojLaw, pcodeFromUrl } from "../ingest/moj-statute-parser.mjs";

export const BYTES_PER_ARTICLE = 3133;
export const ESTIMATION_BASIS = "empirical_local_pg17_six_codes_3133B_per_article";
export const DEFAULT_MAX_ROWS_PER_BATCH = 5000;
export const GATE_LIMIT_MB = 4.5 * 1024; // 4.5 GB（以 1 GB = 1024 MB 計）
export const PREFLIGHT_SQL = "data/ai-lawyer/migrations/000_preflight_readonly_check.sql";

export const BATCH1_NAMES = Object.freeze([
  "民法", "中華民國刑法", "民事訴訟法", "刑事訴訟法", "行政程序法", "勞動基準法",
  "消費者保護法", "個人資料保護法", "性別平等工作法", "職業安全衛生法", "勞工保險條例", "公司法", "著作權法",
]);
export const BATCH2_NAMES = Object.freeze([
  "行政訴訟法", "強制執行法", "非訟事件法", "家事事件法", "智慧財產案件審理法", "仲裁法", "國家賠償法", "破產法", "消費者債務清理條例", "少年事件處理法",
]);

export function loadChLawFile(file) {
  const buf = fs.readFileSync(file);
  return { json: JSON.parse(buf.toString("utf8").replace(/^\uFEFF/, "")), sha256: createHash("sha256").update(buf).digest("hex") };
}

const round3 = (n) => Math.round(n * 1000) / 1000;

function summarizeLaw(law) {
  const pcode = pcodeFromUrl(law.LawURL);
  let article_count = 0;
  let entry_count = 0;
  try {
    const parsed = parseMojLaw(law);
    entry_count = parsed.entries.length;
    article_count = parsed.entries.filter((e) => !e.entry_type || e.entry_type === "article").length;
  } catch {
    const arts = Array.isArray(law.LawArticles) ? law.LawArticles : [];
    entry_count = arts.length;
    article_count = arts.filter((a) => !a.ArticleType || a.ArticleType === "A").length;
  }
  return {
    pcode,
    law_name: law.LawName,
    law_level: law.LawLevel ?? null,
    abandoned: Boolean(law.LawAbandonNote && String(law.LawAbandonNote).trim()),
    article_count,
    entry_count,
    // 一部法規的資料列：法規 1 + 版本 1 + 標準紀錄 1 + 條文與章節列
    estimated_rows: 3 + entry_count,
  };
}

function chunkByRows(laws, cap) {
  const chunks = [];
  let cur = [];
  let rows = 0;
  for (const law of laws) {
    if (cur.length && rows + law.estimated_rows > cap) { chunks.push(cur); cur = []; rows = 0; }
    cur.push(law);
    rows += law.estimated_rows;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

function guardrails({ rows, articles, projectedAfterMb, currentDbMb, gateLimitMb }) {
  const deltaMb = (articles * BYTES_PER_ARTICLE) / 1048576;
  const blocked = projectedAfterMb > gateLimitMb;
  return {
    estimated_rows: rows,
    estimated_articles: articles,
    estimated_delta_mb: round3(deltaMb),
    estimation_basis: ESTIMATION_BASIS,
    estimate_status: "REQUIRES TEST",
    pre_execution_gate: {
      max_db_size_gb: 4.5,
      require_preflight_sql: PREFLIGHT_SQL,
      abort_if_exceeded: true,
      current_db_size_mb: currentDbMb,
      projected_db_size_mb_after: round3(projectedAfterMb),
      gate_limit_mb: gateLimitMb,
      gate_status: blocked ? "GATE_BLOCKED" : "GATE_PASS",
    },
    rollback_condition: {
      on_error: "ROLLBACK_BATCH_AND_HALT",
      cleanup_by_ingestion_run_id: true,
      transaction: "single_transaction_per_sub_batch",
    },
    sha256_conflict_rule: {
      on_conflict: "HALT_IMMEDIATELY",
      record_in: "ai_lawyer_version_conflicts",
      never_overwrite_confirmed: true,
    },
  };
}

/**
 * @param {object} input
 *  - laws：ChLaw.json 的 Laws 陣列
 *  - max_rows_per_batch：每個子批次的資料列上限
 *  - current_db_size_mb：目前資料庫大小（MB）
 *  - gate_limit_mb：門檻（預設 4.5 GB）
 */
export function generateMojBatchIngestPlan({ laws, max_rows_per_batch = DEFAULT_MAX_ROWS_PER_BATCH, current_db_size_mb = 0, gate_limit_mb = GATE_LIMIT_MB, source_sha256 = null } = {}) {
  if (!Array.isArray(laws)) throw new Error("LAWS_REQUIRED");
  const cap = Math.max(1, Number(max_rows_per_batch) || DEFAULT_MAX_ROWS_PER_BATCH);
  const all = laws.map(summarizeLaw);
  const byName = new Map();
  for (const l of all) if (!byName.has(l.law_name)) byName.set(l.law_name, l);

  const missing = [];
  const pick = (names) => names.map((n) => {
    const l = byName.get(n);
    if (!l) { missing.push(n); return null; }
    return l;
  }).filter(Boolean);

  const b1 = pick(BATCH1_NAMES);
  const used = new Set(b1.map((l) => l.pcode));
  const b2 = pick(BATCH2_NAMES).filter((l) => !used.has(l.pcode));
  for (const l of b2) used.add(l.pcode);
  const b3 = all.filter((l) => !used.has(l.pcode) && !l.abandoned);
  const abandonedExcluded = all.filter((l) => !used.has(l.pcode) && l.abandoned);

  let cumulativeMb = Number(current_db_size_mb) || 0;
  const tiers = [["batch_1", "核心六法 + 高頻勞動／消費者保護／個資法規", b1], ["batch_2", "訴訟程序與特別法", b2], ["batch_3", "其餘現行法規", b3]];
  const batches = tiers.map(([batch_id, description, list], i) => {
    const subs = chunkByRows(list, cap).map((chunk, j) => {
      const rows = chunk.reduce((s, l) => s + l.estimated_rows, 0);
      const articles = chunk.reduce((s, l) => s + l.article_count, 0);
      cumulativeMb += (articles * BYTES_PER_ARTICLE) / 1048576;
      return {
        sub_batch_id: batch_id + "." + (j + 1),
        max_rows_per_batch: cap,
        laws: chunk,
        law_count: chunk.length,
        within_row_cap: rows <= cap || chunk.length === 1,
        ...guardrails({ rows, articles, projectedAfterMb: cumulativeMb, currentDbMb: Number(current_db_size_mb) || 0, gateLimitMb: gate_limit_mb }),
      };
    });
    const rows = list.reduce((s, l) => s + l.estimated_rows, 0);
    const articles = list.reduce((s, l) => s + l.article_count, 0);
    return {
      batch_id,
      order: i + 1,
      description,
      max_rows_per_batch: cap,
      law_count: list.length,
      article_count: articles,
      estimated_rows: rows,
      estimated_delta_mb: round3((articles * BYTES_PER_ARTICLE) / 1048576),
      estimation_basis: ESTIMATION_BASIS,
      estimate_status: "REQUIRES TEST",
      sub_batch_count: subs.length,
      sub_batches: subs,
      gate_status: subs.some((s) => s.pre_execution_gate.gate_status === "GATE_BLOCKED") ? "GATE_BLOCKED" : "GATE_PASS",
      rollback_condition: { on_error: "ROLLBACK_BATCH_AND_HALT", cleanup_by_ingestion_run_id: true, transaction: "single_transaction_per_sub_batch" },
      sha256_conflict_rule: { on_conflict: "HALT_IMMEDIATELY", record_in: "ai_lawyer_version_conflicts", never_overwrite_confirmed: true },
      pre_execution_gate: { max_db_size_gb: 4.5, require_preflight_sql: PREFLIGHT_SQL, abort_if_exceeded: true },
    };
  });

  const plannedLaws = b1.length + b2.length + b3.length;
  return {
    plan_version: "moj-batch-ingest-plan-v1",
    dry_run: true,
    writes_performed: 0,
    requires_founder_approval: true,
    source_sha256,
    source_law_count: all.length,
    planned_law_count: plannedLaws,
    planned_article_count: batches.reduce((s, b) => s + b.article_count, 0),
    abandoned_excluded_count: abandonedExcluded.length,
    missing_named_laws: missing,
    current_db_size_mb: Number(current_db_size_mb) || 0,
    projected_final_db_size_mb: round3(cumulativeMb),
    overall_gate_status: batches.some((b) => b.gate_status === "GATE_BLOCKED") ? "GATE_BLOCKED" : "GATE_PASS",
    batches,
  };
}

async function main(argv) {
  const arg = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const file = arg("--chlaw", process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json");
  const { json, sha256 } = loadChLawFile(file);
  const plan = generateMojBatchIngestPlan({
    laws: json.Laws,
    max_rows_per_batch: Number(arg("--max-rows", DEFAULT_MAX_ROWS_PER_BATCH)),
    current_db_size_mb: Number(arg("--current-db-mb", 0)),
    source_sha256: sha256,
  });
  const out = JSON.stringify(plan, null, 2);
  const jsonOut = arg("--json-out");
  if (jsonOut) fs.writeFileSync(jsonOut, out + "\n"); else process.stdout.write(out + "\n");
  return plan.overall_gate_status === "GATE_BLOCKED" ? 4 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
