// AIVAULT AI LAWYER — Bot 02 Wave 7：裁判搜尋、案件記憶搜尋隔離、跨法域隔離
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { searchJudgments, normalizeJudgmentCaseNo } from "../query/judgment-search.mjs";
import { searchStatutes, verifyStatuteCitation } from "../query/statute-search.mjs";
import { createInMemoryCaseMemoryStore, createLocalPgCaseMemoryStore, computeSnapshotSha256 } from "../case-memory/case-memory-store.mjs";
import { parseMojLaw, findMojLaws } from "../ingest/moj-statute-parser.mjs";
import { toStandardRecord } from "../ingest/standardize-moj.mjs";
import { loadChLaw } from "../ingest/dry-run-moj.mjs";

// ---------- 裁判搜尋 ----------
// 測試用裁判紀錄：案號與內容為合成測試資料，僅用於驗證篩選邏輯，不代表任何真實裁判。
const J = (o) => ({ record_id: o.id, source_id: "TEST_FIXTURE", jurisdiction: "TW", document_type: "judgment", title: o.title ?? "測試裁判", citation: o.case_no, published_at: o.date ?? null, verification_status: o.vs ?? "PENDING", record_status: o.rs ?? "ACTIVE", is_removed: o.removed ?? false, parsed: { court_name: o.court, case_no: o.case_no, cause_of_action: o.cause, judgment_date: o.date, full_text: o.text ?? "" }, ...o.extra });
const JUDGMENTS = [
  J({ id: "j1", court: "最高法院", case_no: "110年度台上字第123號", cause: "請求損害賠償", date: "2021-05-10", text: "侵權行為 損害賠償" }),
  J({ id: "j2", court: "臺灣臺北地方法院", case_no: "109年度訴字第456號", cause: "返還借款", date: "2020-03-01", text: "消費借貸" }),
  J({ id: "j3", court: "臺灣高等法院", case_no: "108年度簡上字第7號", cause: "給付工資", date: "2019-11-20", text: "工資 加班費" }),
  J({ id: "j4", court: "最高法院", case_no: "110年度台上字第999號", cause: "請求損害賠償", date: "2021-06-01", removed: true }),
  J({ id: "j5", court: "最高法院", case_no: "110年度台上字第998號", cause: "請求損害賠償", date: "2021-06-01", rs: "RETRACTED" }),
  J({ id: "j6", court: "最高法院", case_no: "110年度台上字第997號", cause: "請求損害賠償", date: "2021-06-01", rs: "QUARANTINED" }),
];

test("裁判搜尋：法院、字別、案號（空白正規化）、案由、日期區間、關鍵字", () => {
  assert.equal(normalizeJudgmentCaseNo("110 年度 台上 字 第 123 號"), "110年度台上字第123號");
  const byCourt = searchJudgments(JUDGMENTS, { court: "最高法院" });
  assert.deepEqual(byCourt.items.map((x) => x.record_id), ["j1"]);
  assert.equal(byCourt.judicial_source_status, "BLOCKED");
  assert.equal(searchJudgments(JUDGMENTS, { case_type: "訴" }).items[0].record_id, "j2");
  assert.equal(searchJudgments(JUDGMENTS, { word: "簡上" }).items[0].record_id, "j3");
  assert.equal(searchJudgments(JUDGMENTS, { case_number: "110年度台上字 第 123 號" }).items[0].record_id, "j1");
  assert.equal(searchJudgments(JUDGMENTS, { case_number: "１１０年度台上字第１２３號" }).items[0].record_id, "j1");
  assert.deepEqual(searchJudgments(JUDGMENTS, { cause: "損害賠償" }).items.map((x) => x.record_id), ["j1"]);
  assert.deepEqual(searchJudgments(JUDGMENTS, { date_from: "2020-01-01", date_to: "2020-12-31" }).items.map((x) => x.record_id), ["j2"]);
  assert.deepEqual(searchJudgments(JUDGMENTS, { query: "加班費" }).items.map((x) => x.record_id), ["j3"]);
  assert.deepEqual(searchJudgments(JUDGMENTS, { keywords: ["工資", "加班費"] }).items.map((x) => x.record_id), ["j3"]);
});

test("裁判搜尋：排除已移除／RETRACTED／QUARANTINED；無結果回 [] + NOT VERIFIED + BLOCKED，不捏造", () => {
  const r = searchJudgments(JUDGMENTS, { court: "最高法院", cause: "請求損害賠償" });
  assert.deepEqual(r.items.map((x) => x.record_id), ["j1"]);
  const none = searchJudgments(JUDGMENTS, { case_number: "110年度台上字第999號" });
  assert.deepEqual(none.items, []);
  assert.equal(none.verification_status, "NOT VERIFIED");
  assert.equal(none.reason, "NO_MATCHING_JUDGMENT");
  assert.equal(none.judicial_source_status, "BLOCKED");
  const empty = searchJudgments([], {});
  assert.deepEqual(empty.items, []);
  assert.equal(empty.verification_status, "NOT VERIFIED");
  assert.equal(searchJudgments(JUDGMENTS, { court: "最高法院" }).verification_status, "NOT VERIFIED", "PENDING 紀錄不升級");
});

test("裁判搜尋：非 TW 法域不洩漏 TW 裁判", () => {
  for (const jur of ["US", "JP", "EU", "SG", "UK", "CN"]) {
    const r = searchJudgments(JUDGMENTS, { jurisdiction: jur });
    assert.deepEqual(r.items, [], jur);
    assert.equal(r.verification_status, "NOT VERIFIED");
    assert.equal(r.reason, "JURISDICTION_NOT_INDEXED");
    assert.equal(r.judicial_source_status, "BLOCKED");
  }
  assert.equal(searchJudgments(JUDGMENTS, {}).jurisdiction, "TW");
});

// ---------- 跨法域隔離：真實 TW 六法資料 ----------
const CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const haveMoj = fs.existsSync(CHLAW);
function realData() {
  const { json } = loadChLaw(CHLAW);
  const laws = findMojLaws(json, ["民法", "中華民國刑法", "勞動基準法"]);
  const data = { statutes: [], versions: [], articles: [], records: [] };
  for (const law of laws) {
    const p = parseMojLaw(law);
    const sid = p.statute.statute_code;
    data.statutes.push({ id: sid, statute_code: sid, title: p.statute.title, jurisdiction_code: "TW", status: p.statute.status });
    data.versions.push({ id: sid + "-v", statute_id: sid, version_label: p.version.version_label, effective_from: null, effective_to: null, is_current: true, content_sha256: p.version.content_sha256 });
    for (const e of p.entries) data.articles.push({ id: sid + "-" + e.ordinal, statute_id: sid, version_id: sid + "-v", entry_type: e.entry_type, article_key: e.article_key, article_no_raw: e.article_no_raw, content: e.content, content_sha256: e.content_sha256, structure: e.structure });
    const { record } = toStandardRecord(p, { retrieved_at: "2026-12-19T00:00:00Z" });
    data.records.push({ ...record, statute_title: p.statute.title, statute_code: sid, statute_version_id: sid + "-v", articles: p.entries });
  }
  return data;
}

test("跨法域隔離：真實 TW 法規資料下，US / JP / EU / SG 搜尋與引用驗證 0 筆 TW 外洩", { skip: !haveMoj && "ChLaw.json 不在本機" }, () => {
  const data = realData();
  assert.ok(data.statutes.length >= 3);
  assert.ok(searchStatutes("民法第一百八十四條", data).total >= 1, "TW 預設仍可搜尋");
  assert.ok(searchStatutes("民法第一百八十四條", data, { jurisdiction: "TW" }).total >= 1);
  for (const jur of ["US", "JP", "EU", "SG"]) {
    for (const q of ["民法第一百八十四條", "中華民國刑法", "損害賠償", ""]) {
      const r = searchStatutes(q, data, { jurisdiction: jur });
      assert.deepEqual(r.results, [], jur + " " + q);
      assert.deepEqual(r.items, []);
      assert.equal(r.total, 0);
      assert.equal(r.verification_status, "NOT VERIFIED");
      assert.equal(r.reason, "JURISDICTION_NOT_INDEXED");
    }
    const v = verifyStatuteCitation("民法第一百八十四條", data.records, { jurisdiction: jur });
    assert.equal(v.record, null);
    assert.equal(v.verification_status, "NOT VERIFIED");
    assert.equal(v.reason, "JURISDICTION_NOT_INDEXED");
  }
  // 缺少 jurisdiction 欄位的紀錄視為 TW，不會被當成其他法域
  const noJur = data.records.map(({ jurisdiction, ...rest }) => rest);
  assert.equal(verifyStatuteCitation("民法第一百八十四條", noJur, { jurisdiction: "US" }).reason, "JURISDICTION_NOT_INDEXED");
  assert.notEqual(verifyStatuteCitation("民法第一百八十四條", data.records).reason, "JURISDICTION_NOT_INDEXED");
});

// ---------- 案件記憶搜尋 ----------
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
function snap(case_id, note) {
  const p = { snapshot_version: "reasoning-audit-snapshot-v1", case_id, jurisdiction: "TW", ok: true, execution_status: "RULE_ONLY", verification_status: "NOT VERIFIED", note };
  return { snapshot_payload: p, snapshot_sha256: computeSnapshotSha256(p) };
}
async function seed(store, user, title, kw) {
  const c = await store.createCase(user, { title });
  await store.addFact(user, c.id, { fact_text: kw + " 事實：測試 " + title });
  const e = await store.addEvidence(user, c.id, { evidence_tier: "DISPLAY_IMAGE", file_name: kw + "-證據.txt" });
  await store.transitionEvidence(user, c.id, e.id, "OCR_RESULT");
  await store.addDebateRound(user, c.id, { round: 1, output: { text: kw + " 正方主張" } });
  await store.addCitationAudit(user, c.id, { citation_text: kw + " 民法第184條", verification_status: "NOT VERIFIED" });
  await store.appendReasoningAuditSnapshot({ case_id: c.id, user_id: user, ...snap(c.id, kw + " 快照") });
  return c;
}

async function isolationSuite(store) {
  const a1 = await seed(store, A, "A1", "共同關鍵字");
  const a2 = await seed(store, A, "A2", "共同關鍵字");
  const b1 = await seed(store, B, "B1", "共同關鍵字");
  const own = await store.searchCaseMemory(A, a1.id, "共同關鍵字");
  assert.equal(own.total, 5, JSON.stringify(own.counts_by_kind));
  assert.deepEqual(Object.values(own.counts_by_kind), [1, 1, 1, 1, 1]);
  assert.ok(own.results.every((r) => r.case_id === a1.id && r.user_id === A));
  const ev = own.results.find((r) => r.kind === "evidence");
  assert.equal(ev.evidence_tier, "OCR_RESULT");
  assert.equal(ev.unconfirmed_ocr, true);
  const all = await store.searchCaseMemory(A, a1.id, "");
  assert.equal(all.total, 5);

  // 跨案件（同一使用者的另一案件）
  const crossCase = await store.searchCaseMemory(A, a2.id, "共同關鍵字");
  assert.ok(crossCase.results.every((r) => r.case_id === a2.id));
  assert.ok(!crossCase.results.some((r) => r.row?.fact_text?.includes("A1") || JSON.stringify(r.row).includes("A1")));
  // 跨使用者
  for (const [u, c] of [[B, a1.id], [B, a2.id], [A, b1.id]]) {
    const r = await store.searchCaseMemory(u, c, "共同關鍵字");
    assert.equal(r.total, 0);
    assert.deepEqual(r.results, []);
    const r2 = await store.searchCaseMemory(u, c, "");
    assert.equal(r2.total, 0, "空查詢也不得洩漏");
  }
  // 缺少 id
  await assert.rejects(() => store.searchCaseMemory(null, a1.id, ""), (e) => e.code === "USER_ID_REQUIRED");
  await assert.rejects(() => store.searchCaseMemory(A, undefined, ""), (e) => e.code === "CASE_ID_REQUIRED");
  await assert.rejects(() => store.searchCaseMemory(A, "", ""), (e) => e.code === "CASE_ID_REQUIRED");
}

test("searchCaseMemory（記憶體）：單一 (user_id, case_id) 範圍，跨使用者／跨案件 0 洩漏", async () => {
  await isolationSuite(createInMemoryCaseMemoryStore());
});

const PGHOST = "/workspace/bot02-ai-lawyer/pg";
const DB = "ai_lawyer_w7";
const MIG = new URL("../../../../data/ai-lawyer/migrations/", import.meta.url).pathname;
function psql(sql, db = DB) {
  const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db], { input: sql, encoding: "utf8", env: { ...process.env, PGHOST, PGPORT: "55432", PGUSER: "postgres", DATABASE_URL: "" } });
  if (r.status !== 0) throw new Error(r.stderr);
  return (r.stdout ?? "").trim();
}
let pgOk = true;
try { psql("select 1", "postgres"); } catch { pgOk = false; }

test("searchCaseMemory（本機 PG 17.12，authenticated + RLS）：兩位使用者、兩個案件，跨使用者／跨案件 0 洩漏", { skip: !pgOk && "本機 PG 不可用" }, async () => {
  psql("drop database if exists " + DB, "postgres");
  psql("create database " + DB + " template ai_lawyer_chain", "postgres");
  for (const f of ["001_ai_lawyer_schema_extension.up.sql", "002_ai_lawyer_search_indexes.up.sql", "003_ai_lawyer_case_memory.up.sql", "004_ai_lawyer_reasoning_audit_snapshots.up.sql"]) psql("\\i " + MIG + f);
  psql("select version()");
  assert.match(psql("show server_version"), /^17\.12/);
  const store = createLocalPgCaseMemoryStore({ PGHOST, PGPORT: "55432", PGUSER: "postgres", PGDATABASE: DB });
  await isolationSuite(store);
  assert.throws(() => createLocalPgCaseMemoryStore({ PGHOST: "db.clcddygkaaqqtsbswgdf.supabase.co", PGDATABASE: DB }), (e) => e.code === "REFUSED_NON_LOCAL_DB");
});
