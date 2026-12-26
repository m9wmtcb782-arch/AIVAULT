// AIVAULT AI LAWYER — Bot 02 Wave 11：時效／程序期間條文 SSOT + 步驟 4 本機預演
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyPeriodStatutesSnapshot, extractPeriodStatutesSnapshot, PERIOD_ARTICLE_TARGETS } from "../ingest/period-statutes-snapshot.mjs";
import { loadChLawFile } from "../ingestion/batch-ingest-plan-generator.mjs";
import { runStep4LocalRehearsal, assertLocalOnlyTarget, RemoteDatabaseForbiddenError } from "../ops/step4-local-rehearsal.mjs";
import { canonicalizeContent, contentSha256 } from "../core/versioning-core.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "../../../..");
const SNAP = join(REPO, "data/ai-lawyer/verified-period-statutes-snapshot.json");
const CLI = join(HERE, "../ops/step4-local-rehearsal.mjs");
const CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const PGHOST = "/workspace/bot02-ai-lawyer/pg";

test("時效／程序期間 SSOT：12 條條文（Wave 13 擴充）的 pcode、修改日期、逐字內容與 SHA-256", { skip: !fs.existsSync(CHLAW) && "ChLaw.json 不在本機" }, () => {
  const snap = JSON.parse(fs.readFileSync(SNAP, "utf8"));
  const src = loadChLawFile(CHLAW);
  const v = verifyPeriodStatutesSnapshot(snap, src.json);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  assert.equal(v.source_cross_checked, true);
  assert.equal(v.computed_snapshot_sha256, snap.snapshot_sha256);
  assert.equal(snap.articles.length, 12);
  assert.equal(PERIOD_ARTICLE_TARGETS.length, 12);
  assert.deepEqual(snap.articles.map((a) => a.LawName + " " + a.article_key), ["民法 125", "民法 126", "民法 127", "民法 197", "民事訴訟法 440", "民事訴訟法 516", "刑事訴訟法 237", "刑事訴訟法 349", "訴願法 14", "行政訴訟法 106", "民事訴訟法 487", "刑事訴訟法 406"]);
  assert.deepEqual(snap.articles.map((a) => a.pcode), ["B0000001", "B0000001", "B0000001", "B0000001", "B0010001", "B0010001", "C0010001", "C0010001", "A0030020", "A0030154", "B0010001", "C0010001"]);
  assert.deepEqual(snap.articles.map((a) => a.LawModifiedDate), ["20260817", "20260817", "20260817", "20260817", "20231129", "20231129", "20260513", "20260513", "20120627", "20220622", "20231129", "20260513"]);
  assert.equal(snap.verification_status, "NOT VERIFIED");
  assert.equal(snap.source.source_file_sha256, src.sha256);
  assert.equal(snap.source.license.includes("OGDL 1.0"), true);
  for (const a of snap.articles) {
    assert.ok(a.article_content.trim().length > 0);
    assert.equal(a.verification_status, "NOT VERIFIED");
    assert.equal(a.article_no, a.article_key);
    assert.equal(a.source_url, "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=" + a.pcode);
    assert.equal(contentSha256(canonicalizeContent(a.article_content)), a.content_sha256);
    assert.ok(!a.article_content.includes("\r"), "CRLF 已正規化為 LF");
    const law = src.json.Laws.find((l) => l.LawName === a.LawName);
    const raw = law.LawArticles.find((x) => x.ArticleType === "A" && String(x.ArticleNo).replace(/\s+/g, "") === "第" + a.article_key + "條");
    assert.equal(raw.ArticleContent.replace(/\r\n/g, "\n"), a.article_content, "逐字相同（僅 CRLF→LF）");
  }
  const again = extractPeriodStatutesSnapshot(src.json, { source_file_sha256: src.sha256 });
  assert.equal(again.snapshot_sha256, snap.snapshot_sha256, "重新擷取結果一致");
  assert.deepEqual(again, snap);
  assert.ok(fs.statSync(SNAP).size < 20000, "只保存精簡 12 條 SSOT");
  assert.ok(snap.articles[0].article_content.includes("十五年間不行使而消滅"));
  assert.ok(snap.articles[4].article_content.includes("二十日之不變期間"));
});

test("時效／程序期間 SSOT：竄改條文、雜湊、pcode 或日期都會被偵測", () => {
  const snap = JSON.parse(fs.readFileSync(SNAP, "utf8"));
  const src = fs.existsSync(CHLAW) ? loadChLawFile(CHLAW).json : null;
  const mut = (fn) => { const c = JSON.parse(JSON.stringify(snap)); fn(c); return verifyPeriodStatutesSnapshot(c, src); };
  assert.equal(mut((c) => { c.articles[2].article_content += "。"; }).valid, false);
  assert.equal(mut((c) => { c.articles[5].content_sha256 = "0".repeat(64); }).valid, false);
  assert.equal(mut((c) => { c.snapshot_sha256 = "f".repeat(64); }).valid, false);
  assert.equal(mut((c) => { c.articles.pop(); }).valid, false);
  if (src) {
    assert.equal(mut((c) => { c.articles[8].pcode = "X0000000"; }).valid, false);
    assert.equal(mut((c) => { c.articles[9].LawModifiedDate = "19990101"; }).valid, false);
  }
});

test("步驟 4 預演：遠端主機與 Supabase 一律拒絕 REMOTE_DATABASE_FORBIDDEN（CLI 結束碼 3）", async () => {
  for (const host of ["db.clcddygkaaqqtsbswgdf.supabase.co", "aws-0-ap-northeast-1.pooler.supabase.com", "example.com", "10.0.0.5"]) {
    assert.throws(() => assertLocalOnlyTarget({ host }), (e) => e instanceof RemoteDatabaseForbiddenError && e.code === "REMOTE_DATABASE_FORBIDDEN", host);
    const r = spawnSync(process.execPath, [CLI, "--host", host], { encoding: "utf8" });
    assert.equal(r.status, 3, host);
    assert.equal(JSON.parse(r.stdout).error, "REMOTE_DATABASE_FORBIDDEN", host);
  }
  const u = spawnSync(process.execPath, [CLI, "--database-url", "postgresql://user:pw@db.clcddygkaaqqtsbswgdf.supabase.co:5432/postgres"], { encoding: "utf8" });
  assert.equal(u.status, 3);
  assert.equal(JSON.parse(u.stdout).error, "REMOTE_DATABASE_FORBIDDEN");
  await assert.rejects(() => runStep4LocalRehearsal({ host: "db.clcddygkaaqqtsbswgdf.supabase.co" }), /REMOTE_DATABASE_FORBIDDEN/);
  for (const host of ["", "/tmp", "/var/run/postgresql", "/workspace/bot02-ai-lawyer/pg", "localhost", "127.0.0.1"]) assert.equal(assertLocalOnlyTarget({ host }).host, host);
});

let pgOk = true;
try {
  const r = spawnSync("psql", ["-X", "-At", "-d", "postgres", "-c", "show server_version"], { encoding: "utf8", env: { ...process.env, PGHOST, PGPORT: "55432", PGUSER: "postgres" } });
  pgOk = r.status === 0 && /^17\.12/.test(r.stdout.trim());
} catch { pgOk = false; }

test("步驟 4 預演：本機 PG 17.12 七階段全流程 PASS，臨時資料庫已刪除", { skip: !pgOk && "本機 PG 17.12 不可用" }, async () => {
  const ev = await runStep4LocalRehearsal({ host: PGHOST, port: "55432" });
  assert.equal(ev.overall_status, "PASS", JSON.stringify(ev.steps.filter((s) => s.status !== "PASS")));
  assert.equal(ev.steps.length, 7);
  assert.deepEqual(ev.steps.map((s) => s.status), Array(7).fill("PASS"));
  assert.match(ev.server_version, /^17\.12/);
  assert.equal(ev.steps[0].conflict_status, "CLEAN_BEFORE_001");
  assert.equal(ev.steps[1].ai_lawyer_tables, 21);
  assert.equal(ev.steps[1].ai_lawyer_tables_with_rls, 21);
  assert.equal(ev.steps[1].ai_lawyer_views, 3);
  assert.equal(ev.steps[1].ai_lawyer_functions, 8);
  assert.equal(ev.steps[2].row_counts.ai_lawyer_statutes, 6);
  assert.equal(ev.steps[2].row_counts.ai_lawyer_legal_records, 6);
  assert.equal(ev.steps[3].rls.userA_own_cases, 1);
  assert.equal(ev.steps[3].rls.userB_sees_userA_case, 0);
  assert.equal(ev.steps[3].rls.userB_sees_userA_facts, 0);
  assert.equal(ev.steps[4].ingestion_decision, "HALT_ON_SHA256_CONFLICT");
  assert.equal(ev.steps[4].existing_record_unchanged, true);
  assert.equal(ev.steps[4].conflicts.length, 1);
  assert.equal(ev.steps[6].conflict_status, "CLEAN_BEFORE_001");
  assert.equal(ev.temporary_database_dropped, true);
  assert.equal(ev.live_supabase_touched, false);
  const left = spawnSync("psql", ["-X", "-At", "-d", "postgres", "-c", "select count(*) from pg_database where datname like 'ai_lawyer_w11_rehearsal_%'"], { encoding: "utf8", env: { ...process.env, PGHOST, PGPORT: "55432", PGUSER: "postgres" } });
  assert.equal(left.stdout.trim(), "0", "沒有殘留臨時資料庫");
});
