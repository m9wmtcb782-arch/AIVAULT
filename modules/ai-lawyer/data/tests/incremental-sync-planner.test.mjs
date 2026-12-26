// AIVAULT AI LAWYER — Bot 02 Wave 5：增量同步規劃器單元測試 + 本機 PostgreSQL 17.12 兩階段增量匯入
// 修正版本、竄改內容皆為明確標記的合成測試 fixture，不是真實法規修正。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { planIncrementalSync, normalizeSnapshot, renderSyncReportMarkdown } from "../ingest/incremental-sync-planner.mjs";
import { contentSha256 } from "../core/versioning-core.mjs";

const CHLAW = process.env.MOJ_CHLAW_PATH ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const HAVE_MOJ = existsSync(CHLAW);
const PGHOST = process.env.AI_LAWYER_LOCAL_PGHOST ?? "/workspace/bot02-ai-lawyer/pg";
const PGPORT = process.env.AI_LAWYER_LOCAL_PGPORT ?? "55432";
const DB = "ai_lawyer_w5_sync";

function psql(sql, db = DB, { stop = true } = {}) {
  if (!PGHOST.startsWith("/")) throw new Error("REFUSED_NON_LOCAL_DB");
  const r = spawnSync("psql", ["-X", "-q", "-At", ...(stop ? ["-v", "ON_ERROR_STOP=1"] : []), "-d", db], {
    input: sql, encoding: "utf8", env: { ...process.env, PGHOST, PGPORT, PGUSER: "postgres", DATABASE_URL: "" },
  });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: r.stderr ?? "" };
}
const pgUp = psql("select 1", "postgres").ok;

const lit = (v) => (v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'");

function loadSix() {
  const j = JSON.parse(readFileSync(CHLAW, "utf8").replace(/^\uFEFF/, ""));
  const pick = (c) => j.Laws.find((l) => (l.LawURL ?? "").includes("pcode=" + c));
  return { civil: pick("B0000001"), labor: pick("N0030001"), criminal: pick("C0000001"), update: j.UpdateDate };
}

// ---- 合成 fixture 建構 ----
function baselineSnapshot(six) {
  return {
    snapshot_label: "MOJ ChLaw.json UpdateDate " + six.update + "（真實資料子集：民法、勞動基準法）",
    Laws: [six.civil, six.labor].map((l) => ({ ...l, __test_effective_from: "2020-01-01", __test_effective_to: null })),
  };
}
function amendedLabor(labor) {
  // 合成測試修正：修改第 38 條內容、刪除最後一條、新增一條（僅測試用）
  const arts = labor.LawArticles.map((a) => ({ ...a }));
  const idx = arts.findIndex((a) => a.ArticleType !== "C" && /第\s*38\s*條/.test(a.ArticleNo ?? ""));
  arts[idx] = { ...arts[idx], ArticleContent: arts[idx].ArticleContent + "\n（合成測試修正文字）" };
  const lastArticle = arts.map((a, i) => [a, i]).filter(([a]) => a.ArticleType !== "C").pop()[1];
  arts.splice(lastArticle, 1);
  arts.push({ ArticleType: "A", ArticleNo: "第 999 條", ArticleContent: "（合成測試新增條文）" });
  return { ...labor, LawArticles: arts, LawModifiedDate: "20240101", __test_effective_from: "2024-01-01", __test_effective_to: null };
}
function incomingSnapshot(six, base) {
  const baseNorm = normalizeSnapshot(base);
  const civilNorm = baseNorm.statutes.find((s) => s.statute_code === "B0000001");
  const laborNorm = baseNorm.statutes.find((s) => s.statute_code === "N0030001");
  const tampered = {
    statute_code: "B0000001",
    title: civilNorm.title,
    version_label: civilNorm.version_label,
    effective_from: "2020-01-01",
    articles: civilNorm.articles.map((a, i) => (i === 0 ? { ...a, content: a.content + "（合成測試竄改）", content_sha256: undefined } : a)),
    synthetic: true,
  };
  const laborAmended = normalizeSnapshot({ Laws: [amendedLabor(six.labor)] }).statutes[0];
  return {
    snapshot_label: "合成測試修正快照（test fixture）",
    is_test_fixture: true,
    fixture_note: "勞動基準法為合成測試修正版本；民法含合成測試竄改副本；刑法為真實 MOJ 資料（新增）",
    statutes: [
      { ...laborAmended, version_label: "合成測試修正版本（fixture 2024-01-01）", effective_from: "2024-01-01", effective_to: null },
      { statute_code: "N0030001-noop" } && null,
      { statute_code: laborNorm.statute_code, title: laborNorm.title, version_label: laborNorm.version_label, articles: laborNorm.articles, content_sha256: laborNorm.content_sha256 },
      tampered,
    ].filter(Boolean),
    Laws: undefined,
  };
}

test("規劃器：真實 MOJ 基準 + 合成修正快照 → 分類正確", { skip: !HAVE_MOJ && "本機無 ChLaw.json" }, () => {
  const six = loadSix();
  const base = baselineSnapshot(six);
  const inc = incomingSnapshot(six, base);
  // 加入真實刑法作為 NEW_STATUTE
  const criminalNorm = normalizeSnapshot({ Laws: [six.criminal] }).statutes[0];
  inc.statutes.push({ ...criminalNorm });
  const plan = planIncrementalSync(base, inc);
  assert.equal(plan.summary.amended_statutes, 1, JSON.stringify(plan.summary));
  assert.equal(plan.summary.skipped_duplicate, 1);
  assert.equal(plan.summary.halted_version_conflict, 1);
  assert.equal(plan.summary.new_statutes, 1);
  const am = plan.amended_statutes[0];
  assert.equal(am.statute_code, "N0030001");
  assert.deepEqual({ added: am.diff.counts.added, removed: am.diff.counts.removed, modified: am.diff.counts.modified }, { added: 1, removed: 1, modified: 1 });
  assert.equal(am.close_previous_interval_at, "2024-01-01");
  const h = plan.halted_version_conflicts[0];
  assert.equal(h.overwrite, false);
  assert.equal(h.record_status, "QUARANTINED");
  assert.notEqual(h.baseline_content_sha256, h.incoming_content_sha256);
  assert.equal(plan.incoming.is_test_fixture, true);
  const md = renderSyncReportMarkdown(plan);
  assert.match(md, /增量同步稽核報告/);
  assert.match(md, /AMENDED_STATUTE \| 1/);
  assert.match(md, /SKIPPED_DUPLICATE \| 1/);
  assert.match(md, /HALTED_VERSION_CONFLICT \| 1/);
  assert.match(md, /測試 fixture/);
});

test("規劃器：完全相同的兩個真實 MOJ 快照 → 全部 SKIPPED_DUPLICATE", { skip: !HAVE_MOJ && "本機無 ChLaw.json" }, () => {
  const six = loadSix();
  const s = { Laws: [six.civil, six.labor, six.criminal] };
  const plan = planIncrementalSync(s, s);
  assert.equal(plan.summary.skipped_duplicate, 3);
  assert.equal(plan.summary.amended_statutes + plan.summary.new_statutes + plan.summary.halted_version_conflict, 0);
});

test("規劃器：基準有、新快照沒有 → REMOVED_FROM_SOURCE（只列出）", () => {
  const a = { statutes: [{ statute_code: "X1", title: "測試法", version_label: "v1", articles: [{ article_key: "1", content: "a" }] }] };
  const plan = planIncrementalSync(a, { statutes: [] });
  assert.equal(plan.summary.removed_from_source, 1);
});

// ---------------------------------------------------------------------------
// 本機 PG 17.12 兩階段增量匯入
// ---------------------------------------------------------------------------
function insertRecord({ source_id, title, citation, version_label, sha, text, from, to }) {
  return "insert into public.ai_lawyer_legal_records (source_id, jurisdiction, document_type, title, citation, source_url, retrieved_at, effective_from, effective_to, version_label, license_status, verification_status, content_sha256, ingestion_status, layer, content_text, interval_basis, metadata) values (" +
    [lit(source_id), "'TW'", "'statute'", lit(title), lit(citation), lit("https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=" + citation), "'2026-12-19T12:00:00Z'", lit(from), lit(to), lit(version_label), "'OPEN_LICENSE'", "'PENDING'", lit(sha)].join(", ") +
    ", 'INGESTED', 'FIXED_LEGAL_KNOWLEDGE', " + lit(text) + ", " + (from ? "'history_text'" : "'unknown'") + ", '{}'::jsonb);";
}
const fullText = (s) => s.articles.map((a) => (a.article_no_raw ? a.article_no_raw + "\n" : "") + a.content).join("\n");

test("本機 PG 17.12：兩階段增量匯入、舊版不變、新版追加、衝突隔離、半開區間時點查詢", { skip: (!HAVE_MOJ && "本機無 ChLaw.json") || (!pgUp && "本機 PG 不可用") }, () => {
  const root = new URL("../../../../data/ai-lawyer/migrations/", import.meta.url).pathname;
  psql("drop database if exists " + DB, "postgres");
  assert.ok(psql("create database " + DB + " template ai_lawyer_chain", "postgres").ok);
  for (const f of ["001_ai_lawyer_schema_extension.up.sql", "002_ai_lawyer_search_indexes.up.sql", "003_ai_lawyer_case_memory.up.sql"]) {
    const r = psql("\\i " + root + f);
    assert.ok(r.ok, f + " " + r.err);
  }
  const six = loadSix();
  const base = baselineSnapshot(six);
  const baseNorm = normalizeSnapshot(base);

  // 階段 1：基準 [2020-01-01, null)
  for (const s of baseNorm.statutes) {
    const text = fullText(s);
    const r = psql(insertRecord({ source_id: "TW_MOJ_LAW_OPENAPI_CH_LAW:" + s.statute_code, title: s.title, citation: s.statute_code, version_label: s.version_label, sha: s.content_sha256, text, from: "2020-01-01", to: null }));
    assert.ok(r.ok, r.err);
  }
  assert.equal(psql("select count(*) from ai_lawyer_legal_records").out, "2");
  const laborV1 = baseNorm.statutes.find((s) => s.statute_code === "N0030001");
  const laborV1TextBefore = psql("select content_sha256 || '|' || md5(content_text) from ai_lawyer_legal_records where citation='N0030001'").out;

  // 階段 2：規劃
  const inc = incomingSnapshot(six, base);
  const plan = planIncrementalSync(base, inc);
  assert.equal(plan.summary.amended_statutes, 1);
  assert.equal(plan.summary.skipped_duplicate, 1);
  assert.equal(plan.summary.halted_version_conflict, 1);

  const laborV2 = inc.statutes.find((s) => s.statute_code === "N0030001" && s.version_label !== laborV1.version_label);
  const laborV2Text = fullText(laborV2);
  const tampered = inc.statutes.find((s) => s.statute_code === "B0000001");
  const tamperedText = fullText({ articles: tampered.articles.map((a) => ({ ...a })) });
  const tamperedSha = tampered.content_sha256 ?? contentSha256(tamperedText);

  // 套用規劃
  const sqls = [];
  for (const item of plan.items) {
    if (item.action === "AMENDED_STATUTE") {
      sqls.push("update public.ai_lawyer_legal_records set effective_to = " + lit(item.incoming_effective_from) + " where citation = " + lit(item.statute_code) + " and version_label = " + lit(item.baseline_version_label) + " and record_status <> 'QUARANTINED';");
      sqls.push(insertRecord({ source_id: "TW_MOJ_LAW_OPENAPI_CH_LAW:" + item.statute_code, title: item.title, citation: item.statute_code, version_label: item.incoming_version_label, sha: item.incoming_content_sha256, text: laborV2Text, from: item.incoming_effective_from, to: null }));
    } else if (item.action === "SKIPPED_DUPLICATE") {
      const s = baseNorm.statutes.find((x) => x.statute_code === item.statute_code && x.version_label === item.incoming_version_label);
      sqls.push(insertRecord({ source_id: "TW_MOJ_LAW_OPENAPI_CH_LAW:" + s.statute_code, title: s.title, citation: s.statute_code, version_label: s.version_label, sha: s.content_sha256, text: fullText(s), from: "2020-01-01", to: null }));
    } else if (item.action === "HALTED_VERSION_CONFLICT") {
      sqls.push(insertRecord({ source_id: "TW_MOJ_LAW_OPENAPI_CH_LAW:" + item.statute_code, title: item.title, citation: item.statute_code, version_label: item.incoming_version_label, sha: tamperedSha, text: tamperedText, from: "2020-01-01", to: null }));
    }
  }
  const applied = psql("begin;\n" + sqls.join("\n") + "\ncommit;");
  assert.ok(applied.ok, applied.err);

  // 驗證
  const rows = psql("select citation || '|' || version_label || '|' || coalesce(effective_from::text,'') || '|' || coalesce(effective_to::text,'') || '|' || record_status || '|' || ingestion_status from ai_lawyer_legal_records order by citation, created_at, version_label").out.split("\n");
  const laborRows = rows.filter((r) => r.startsWith("N0030001|"));
  assert.equal(laborRows.length, 2, rows.join("\n"));
  assert.ok(laborRows.some((r) => r.includes("|2020-01-01|2024-01-01|ACTIVE|")), laborRows.join("\n"));
  assert.ok(laborRows.some((r) => r.includes("|2024-01-01||ACTIVE|")), laborRows.join("\n"));
  assert.equal(psql("select content_sha256 || '|' || md5(content_text) from ai_lawyer_legal_records where citation='N0030001' and version_label=" + lit(laborV1.version_label)).out, laborV1TextBefore, "舊版文字不可變");

  const civil = rows.filter((r) => r.startsWith("B0000001|"));
  assert.equal(civil.length, 2, civil.join("\n"));
  assert.ok(civil.some((r) => r.includes("|QUARANTINED|HALTED_VERSION_CONFLICT")), civil.join("\n"));
  assert.equal(civil.filter((r) => r.includes("|ACTIVE|")).length, 1);
  const civilBase = baseNorm.statutes.find((s) => s.statute_code === "B0000001");
  assert.equal(psql("select content_sha256 from ai_lawyer_legal_records where citation='B0000001' and record_status='ACTIVE'").out, civilBase.content_sha256, "民法既有版本未被竄改內容覆寫");

  assert.equal(psql("select ingestion_status || '|' || conflict_type from ai_lawyer_version_conflicts where ingestion_status='SKIPPED_DUPLICATE'").out, "SKIPPED_DUPLICATE|DUPLICATE_SAME_HASH");
  assert.equal(psql("select count(*) from ai_lawyer_version_conflicts where ingestion_status='HALTED_VERSION_CONFLICT'").out, "1");

  // 半開區間時點查詢
  const pit = (d) => psql("select version_label from ai_lawyer_legal_record_at('TW_MOJ_LAW_OPENAPI_CH_LAW:N0030001', " + lit(d) + "::date, 'N0030001')").out;
  assert.equal(pit("2023-12-31"), laborV1.version_label);
  assert.equal(pit("2024-01-01"), laborV2.version_label);
  assert.equal(pit("2026-12-19"), laborV2.version_label);

  // 舊版內容不可覆寫
  const ow = psql("update ai_lawyer_legal_records set content_text = 'x' where citation='N0030001' and version_label=" + lit(laborV1.version_label));
  assert.ok(!ow.ok && /AI_LAWYER_IMMUTABLE_VERSION/.test(ow.err));
});
