// AIVAULT AI LAWYER — Bot 02 Wave 5：不可變推理稽核快照（記憶體 + 本機 PG 17.12 RLS／不可變觸發器）
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createInMemoryCaseMemoryStore, createLocalPgCaseMemoryStore, canonicalJson, computeSnapshotSha256, verifyReasoningAuditSnapshot,
} from "../case-memory/case-memory-store.mjs";

const UA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PGHOST = process.env.AI_LAWYER_LOCAL_PGHOST ?? "/workspace/bot02-ai-lawyer/pg";
const PGPORT = process.env.AI_LAWYER_LOCAL_PGPORT ?? "55432";
const DB = "ai_lawyer_w5_audit";
const MIG = new URL("../../../../data/ai-lawyer/migrations/", import.meta.url).pathname;

function psql(sql, db = DB) {
  if (!PGHOST.startsWith("/")) throw new Error("REFUSED_NON_LOCAL_DB");
  const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db], { input: sql, encoding: "utf8", env: { ...process.env, PGHOST, PGPORT, PGUSER: "postgres", DATABASE_URL: "" } });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: r.stderr ?? "" };
}
const pgUp = psql("select 1", "postgres").ok;
function asUser(user, sql) {
  const pre = user === "super" ? "begin;\n" : user === "anon" ? "begin; set local role anon;\n" : "begin; set local role authenticated; select set_config('request.jwt.claim.sub', '" + user + "', true);\n";
  return psql(pre + sql + "\nrollback;");
}

// 合成測試快照（欄位名稱取自 Bot 03 reasoning-audit-snapshot-v1）
function makeSnapshot(extra = {}) {
  const s = { snapshot_version: "reasoning-audit-snapshot-v1", case_id: "case-x", jurisdiction: "TW", ok: true, execution_status: "RULE_ONLY", verification_status: "NOT VERIFIED", ai_reasoning_performed: false, requires_human_review: true, engines_summary: [{ engine_id: "01", output: { b: 2, a: [3, 1] } }], pii_masked: false, generated_at: null, ...extra };
  s.snapshot_sha256 = computeSnapshotSha256(s);
  return s;
}

test("canonicalJson 與 Bot 03 實作一致（若可取得 Bot 03 分支）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bot03-audit-"));
  const show = spawnSync("git", ["-C", "/workspace/AIVAULT-bot02", "show", "origin/feat/ai-lawyer-bot03-reasoning:modules/ai-lawyer/reasoning/audit/reasoning-audit-log.mjs"], { encoding: "utf8" });
  const v = { z: 1, a: { d: [1, { y: undefined, x: "台" }], b: null }, m: "x\"y", n: undefined };
  if (show.status !== 0) {
    assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
    return;
  }
  // Bot 03 模組相依其他檔案；只抽出 canonicalJson 函式比對
  const src = show.stdout;
  const start = src.indexOf("export function canonicalJson");
  const end = src.indexOf("\n}", start) + 2;
  const f = join(dir, "c.mjs");
  writeFileSync(f, src.slice(start, end));
  const bot03 = await import(f);
  assert.equal(canonicalJson(v), bot03.canonicalJson(v));
  const snap = makeSnapshot();
  const { snapshot_sha256, ...payload } = snap;
  assert.equal(snapshot_sha256, createHash("sha256").update(bot03.canonicalJson(payload), "utf8").digest("hex"));
});

test("verifyReasoningAuditSnapshot 偵測竄改", () => {
  const s = makeSnapshot();
  assert.equal(verifyReasoningAuditSnapshot(s).valid, true);
  const tampered = { ...s, ok: false };
  const v = verifyReasoningAuditSnapshot(tampered);
  assert.equal(v.valid, false);
  assert.equal(v.reason, "SHA256_MISMATCH_TAMPERED");
  assert.equal(verifyReasoningAuditSnapshot({ snapshot_payload: s, snapshot_sha256: s.snapshot_sha256 }).valid, true);
});

test("[memory] 追加前重算 SHA-256；不符即拒絕；不可修改／刪除；跨使用者隔離", async () => {
  const store = createInMemoryCaseMemoryStore();
  const cA = await store.createCase(UA, { title: "A" });
  const cB = await store.createCase(UB, { title: "B" });
  const s = makeSnapshot();
  await assert.rejects(() => store.appendReasoningAuditSnapshot({ case_id: cA.id, user_id: UA, snapshot_payload: { ...s, ok: false }, snapshot_sha256: s.snapshot_sha256 }), (e) => e.code === "SNAPSHOT_HASH_MISMATCH");
  const row = await store.appendReasoningAuditSnapshot({ case_id: cA.id, user_id: UA, snapshot_payload: s, snapshot_sha256: s.snapshot_sha256 });
  assert.equal(row.snapshot_sha256, s.snapshot_sha256);
  assert.equal((await store.verifyReasoningAuditSnapshot(row)).valid, true);
  const embedded = await store.appendReasoningAuditSnapshot({ case_id: cA.id, user_id: UA, snapshot_payload: makeSnapshot({ case_id: "case-y" }) });
  assert.ok(embedded.id);
  await assert.rejects(() => store.appendReasoningAuditSnapshot({ case_id: cA.id, user_id: UA, snapshot_payload: s }), (e) => e.code === "DUPLICATE_AUDIT_SNAPSHOT");
  await assert.rejects(() => store.updateReasoningAuditSnapshot(), (e) => e.code === "IMMUTABLE_AUDIT_SNAPSHOT");
  await assert.rejects(() => store.deleteReasoningAuditSnapshot(), (e) => e.code === "IMMUTABLE_AUDIT_SNAPSHOT");
  await assert.rejects(() => store.appendReasoningAuditSnapshot({ case_id: cA.id, user_id: UB, snapshot_payload: makeSnapshot({ k: 1 }) }), (e) => e.code === "CASE_NOT_FOUND_OR_FORBIDDEN");
  await assert.rejects(() => store.listReasoningAuditSnapshots(UB, cA.id), (e) => e.code === "CASE_NOT_FOUND_OR_FORBIDDEN");
  assert.equal((await store.listReasoningAuditSnapshots(UA, cA.id)).length, 2);
  assert.equal((await store.listReasoningAuditSnapshots(UB, cB.id)).length, 0);
});

function setupPg() {
  psql("drop database if exists " + DB, "postgres");
  assert.ok(psql("create database " + DB + " template ai_lawyer_chain", "postgres").ok);
  assert.ok(psql("create schema if not exists auth; create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$; grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;").ok);
}

test("[local PG 17.12] 004 up → up → down → down 可重複執行", { skip: !pgUp && "本機 PG 不可用" }, () => {
  setupPg();
  for (const round of [1, 2]) for (const f of ["001_ai_lawyer_schema_extension.up.sql", "002_ai_lawyer_search_indexes.up.sql", "003_ai_lawyer_case_memory.up.sql", "004_ai_lawyer_reasoning_audit_snapshots.up.sql"]) {
    const r = psql("\\i " + MIG + f);
    assert.ok(r.ok, "round " + round + " " + f + " " + r.err);
  }
  assert.equal(psql("select relrowsecurity from pg_class where relname='ai_lawyer_reasoning_audit_snapshots'").out, "t");
  assert.equal(psql("select string_agg(cmd, ',' order by cmd) from pg_policies where tablename='ai_lawyer_reasoning_audit_snapshots'").out, "INSERT,SELECT");
  assert.equal(psql("select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_name='ai_lawyer_reasoning_audit_snapshots' and grantee='authenticated'").out, "INSERT,SELECT");
  for (const round of [1, 2]) {
    const r = psql("\\i " + MIG + "004_ai_lawyer_reasoning_audit_snapshots.down.sql");
    assert.ok(r.ok, "down round " + round + " " + r.err);
  }
  assert.equal(psql("select count(*) from information_schema.tables where table_name='ai_lawyer_reasoning_audit_snapshots'").out, "0");
  assert.equal(psql("select count(*) from information_schema.tables where table_name='ai_lawyer_cases'").out, "1", "003 物件保留");
  assert.ok(psql("\\i " + MIG + "004_ai_lawyer_reasoning_audit_snapshots.up.sql").ok);
});

test("[local PG 17.12] 雙使用者 RLS 隔離 + 不可變觸發器 + 轉接器雜湊檢查", { skip: !pgUp && "本機 PG 不可用" }, async () => {
  const store = createLocalPgCaseMemoryStore({ PGHOST, PGPORT, PGUSER: "postgres", PGDATABASE: DB });
  const cA = await store.createCase(UA, { title: "A" });
  const cB = await store.createCase(UB, { title: "B" });
  const s = makeSnapshot();
  await assert.rejects(() => store.appendReasoningAuditSnapshot({ case_id: cA.id, user_id: UA, snapshot_payload: { ...s, jurisdiction: "XX" }, snapshot_sha256: s.snapshot_sha256 }), (e) => e.code === "SNAPSHOT_HASH_MISMATCH");
  const row = await store.appendReasoningAuditSnapshot({ case_id: cA.id, user_id: UA, snapshot_payload: s, snapshot_sha256: s.snapshot_sha256 });
  assert.equal(row.snapshot_sha256, s.snapshot_sha256);
  assert.equal((await store.verifyReasoningAuditSnapshot(row)).valid, true);
  await assert.rejects(() => store.appendReasoningAuditSnapshot({ case_id: cA.id, user_id: UA, snapshot_payload: s }), (e) => e.code === "DUPLICATE_AUDIT_SNAPSHOT");
  await assert.rejects(() => store.appendReasoningAuditSnapshot({ case_id: cA.id, user_id: UB, snapshot_payload: makeSnapshot({ k: 2 }) }), (e) => e.code === "CASE_NOT_FOUND_OR_FORBIDDEN");
  await store.appendReasoningAuditSnapshot({ case_id: cB.id, user_id: UB, snapshot_payload: makeSnapshot({ k: 3 }) });

  assert.equal((await store.listReasoningAuditSnapshots(UA, cA.id)).length, 1);
  const bSeesA = await store.listReasoningAuditSnapshots(UB, cA.id);
  assert.equal(Array.isArray(bSeesA) ? bSeesA.length : 0, 0);

  // 直接以 RLS 身分檢查
  assert.equal(asUser(UA, "select count(*) from ai_lawyer_reasoning_audit_snapshots;").out.split("\n").pop(), "1");
  assert.equal(asUser(UB, "select count(*) from ai_lawyer_reasoning_audit_snapshots where user_id='" + UA + "';").out.split("\n").pop(), "0");
  const spoof = asUser(UB, "insert into ai_lawyer_reasoning_audit_snapshots (case_id, user_id, snapshot_version, snapshot_payload, snapshot_sha256) values ('" + cA.id + "','" + UA + "','reasoning-audit-snapshot-v1','{}', repeat('a',64));");
  assert.ok(!spoof.ok && /row-level security/.test(spoof.err), spoof.err);
  const cross = asUser(UB, "insert into ai_lawyer_reasoning_audit_snapshots (case_id, user_id, snapshot_version, snapshot_payload, snapshot_sha256) values ('" + cA.id + "','" + UB + "','reasoning-audit-snapshot-v1','{}', repeat('b',64));");
  assert.ok(!cross.ok && /row-level security|foreign key/.test(cross.err), cross.err);
  const anon = asUser("anon", "select count(*) from ai_lawyer_reasoning_audit_snapshots;");
  assert.ok(!anon.ok, "anon 不可讀取");

  // 不可變：authenticated 沒有 UPDATE/DELETE 權限；即使是擁有者也被觸發器拒絕
  const upd = asUser(UA, "update ai_lawyer_reasoning_audit_snapshots set snapshot_sha256 = repeat('c',64);");
  assert.ok(!upd.ok, "authenticated UPDATE 應失敗");
  const del = asUser(UA, "delete from ai_lawyer_reasoning_audit_snapshots;");
  assert.ok(!del.ok, "authenticated DELETE 應失敗");
  const supUpd = asUser("super", "update ai_lawyer_reasoning_audit_snapshots set jurisdiction = 'XX';");
  assert.ok(!supUpd.ok && /AI_LAWYER_IMMUTABLE_AUDIT_SNAPSHOT/.test(supUpd.err), supUpd.err);
  const supDel = asUser("super", "delete from ai_lawyer_reasoning_audit_snapshots;");
  assert.ok(!supDel.ok && /AI_LAWYER_IMMUTABLE_AUDIT_SNAPSHOT/.test(supDel.err), supDel.err);
  assert.equal(psql("select count(*) from ai_lawyer_reasoning_audit_snapshots").out, "2");

  // 儲存後若內容被竄改（模擬），驗證可偵測
  const stored = psql("select snapshot_payload::text || '|' || snapshot_sha256 from ai_lawyer_reasoning_audit_snapshots where user_id='" + UA + "'").out;
  const [payloadText, sha] = stored.split("|");
  const payload = JSON.parse(payloadText);
  assert.equal(verifyReasoningAuditSnapshot({ snapshot_payload: payload, snapshot_sha256: sha }).valid, true);
  assert.equal(verifyReasoningAuditSnapshot({ snapshot_payload: { ...payload, ok: false }, snapshot_sha256: sha }).valid, false);
});
