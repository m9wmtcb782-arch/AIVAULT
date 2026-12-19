// AIVAULT AI LAWYER — Bot 02 Wave 9：分批匯入計畫、案件匯出／串聯刪除、Bot 02 ↔ Bot 03 簽章相容（唯讀）
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { generateMojBatchIngestPlan, loadChLawFile, ESTIMATION_BASIS } from "../ingestion/batch-ingest-plan-generator.mjs";
import { createInMemoryCaseMemoryStore, createLocalPgCaseMemoryStore, computeSnapshotSha256 } from "../case-memory/case-memory-store.mjs";
import { createCasePrivacyLifecycle } from "../case-memory/case-privacy-lifecycle.mjs";
import * as statuteSearch from "../query/statute-search.mjs";
import * as judgmentSearch from "../query/judgment-search.mjs";
import * as judgmentParser from "../parsers/judgment-parser.mjs";

const CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const haveMoj = fs.existsSync(CHLAW);

test("MOJ 分批計畫：真實 ChLaw.json，三批 pcode 皆來自資料集，含完整防護欄位", { skip: !haveMoj && "ChLaw.json 不在本機" }, () => {
  const { json, sha256 } = loadChLawFile(CHLAW);
  const plan = generateMojBatchIngestPlan({ laws: json.Laws, current_db_size_mb: 1583.9, source_sha256: sha256 });
  assert.equal(plan.source_law_count, 1351);
  assert.equal(plan.dry_run, true);
  assert.equal(plan.writes_performed, 0);
  assert.deepEqual(plan.missing_named_laws, []);
  const [b1, b2, b3] = plan.batches;
  assert.equal(b1.law_count, 13);
  assert.equal(b2.law_count, 10);
  const realPcodes = new Set(json.Laws.map((l) => (l.LawURL.match(/pcode=([A-Za-z0-9]+)/) || [])[1]));
  const allPlanned = plan.batches.flatMap((b) => b.sub_batches.flatMap((s) => s.laws));
  assert.ok(allPlanned.every((l) => realPcodes.has(l.pcode)));
  assert.equal(new Set(allPlanned.map((l) => l.pcode)).size, allPlanned.length, "各批不重複");
  const active = json.Laws.filter((l) => !String(l.LawAbandonNote ?? "").trim()).length;
  assert.equal(plan.planned_law_count, active, "計畫涵蓋全部現行法規");
  assert.equal(plan.abandoned_excluded_count, 1351 - active);
  const sixCodes = ["B0000001", "C0000001", "B0010001", "C0010001", "A0030055", "N0030001"];
  for (const p of sixCodes) assert.ok(b1.sub_batches.some((s) => s.laws.some((l) => l.pcode === p)), p);
  assert.equal(b1.sub_batches.flatMap((s) => s.laws).filter((l) => sixCodes.includes(l.pcode)).reduce((s, l) => s + l.article_count, 0), 3647, "六法條文數");
  for (const b of plan.batches) {
    assert.equal(b.max_rows_per_batch, 5000);
    assert.equal(b.estimation_basis, ESTIMATION_BASIS);
    assert.equal(b.estimate_status, "REQUIRES TEST");
    assert.deepEqual(b.pre_execution_gate, { max_db_size_gb: 4.5, require_preflight_sql: "data/ai-lawyer/migrations/000_preflight_readonly_check.sql", abort_if_exceeded: true });
    assert.equal(b.rollback_condition.on_error, "ROLLBACK_BATCH_AND_HALT");
    assert.equal(b.rollback_condition.cleanup_by_ingestion_run_id, true);
    assert.deepEqual(b.sha256_conflict_rule, { on_conflict: "HALT_IMMEDIATELY", record_in: "ai_lawyer_version_conflicts", never_overwrite_confirmed: true });
    for (const s of b.sub_batches) {
      assert.ok(s.within_row_cap, s.sub_batch_id);
      assert.equal(s.estimation_basis, ESTIMATION_BASIS);
      assert.equal(s.estimated_delta_mb, Math.round((s.estimated_articles * 3133) / 1048576 * 1000) / 1000);
    }
  }
  assert.ok(b1.sub_batch_count >= 2, "第一批超過 5,000 列時自動切分子批次");
  assert.equal(plan.overall_gate_status, "GATE_PASS");
});

test("MOJ 分批計畫：列上限切分、接近 4.5 GB 時 GATE_BLOCKED、CLI 結束碼", { skip: !haveMoj && "ChLaw.json 不在本機" }, () => {
  const { json } = loadChLawFile(CHLAW);
  const small = generateMojBatchIngestPlan({ laws: json.Laws, max_rows_per_batch: 1000 });
  for (const b of small.batches) for (const s of b.sub_batches) assert.ok(s.estimated_rows <= 1000 || s.law_count === 1);
  assert.ok(small.batches[2].sub_batch_count > 40);
  const near = generateMojBatchIngestPlan({ laws: json.Laws, current_db_size_mb: 4.5 * 1024 - 10 });
  assert.equal(near.overall_gate_status, "GATE_BLOCKED");
  assert.ok(near.batches.some((b) => b.sub_batches.some((s) => s.pre_execution_gate.gate_status === "GATE_BLOCKED")));
  const cli = new URL("../ingestion/batch-ingest-plan-generator.mjs", import.meta.url).pathname;
  const ok = spawnSync(process.execPath, [cli, "--chlaw", CHLAW, "--current-db-mb", "1583.9"], { encoding: "utf8" });
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(ok.stdout).planned_law_count > 0, true);
  const blocked = spawnSync(process.execPath, [cli, "--chlaw", CHLAW, "--current-db-mb", String(4.5 * 1024 - 10)], { encoding: "utf8" });
  assert.equal(blocked.status, 4);
  assert.equal(JSON.parse(blocked.stdout).overall_gate_status, "GATE_BLOCKED");
});

// ---------- 案件匯出／刪除 ----------
const UA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
function snap(case_id) {
  const p = { snapshot_version: "reasoning-audit-snapshot-v1", case_id, jurisdiction: "TW", ok: true, execution_status: "RULE_ONLY", verification_status: "NOT VERIFIED" };
  return { snapshot_payload: p, snapshot_sha256: computeSnapshotSha256(p) };
}
async function seedCase(store, user, title, { withSnapshot = false } = {}) {
  const c = await store.createCase(user, { title });
  const f1 = await store.addFact(user, c.id, { fact_text: title + " 原始陳述" });
  await store.addFact(user, c.id, { fact_text: title + " 更正陳述", supersedes_item_id: f1.id, correction_reason: "測試更正" });
  const e = await store.addEvidence(user, c.id, { evidence_tier: "DISPLAY_IMAGE", file_name: title + ".png" });
  await store.transitionEvidence(user, c.id, e.id, "OCR_RESULT");
  await store.addDebateRound(user, c.id, { round: 1, output: { t: title } });
  await store.addCitationAudit(user, c.id, { citation_text: "民法第184條", verification_status: "NOT VERIFIED" });
  if (withSnapshot) await store.appendReasoningAuditSnapshot({ case_id: c.id, user_id: user, ...snap(c.id) });
  return c;
}

async function lifecycleSuite(store, env, label) {
  const lc = createCasePrivacyLifecycle({ store, env });
  const a1 = await seedCase(store, UA, label + "-A1", { withSnapshot: true });
  const a2 = await seedCase(store, UA, label + "-A2");
  const a3 = await seedCase(store, UA, label + "-A3");
  const b1 = await seedCase(store, UB, label + "-B1", { withSnapshot: true });

  const ex = await lc.exportCaseRecord({ user_id: UA, case_id: a1.id, generated_at: "2026-12-19T12:00:00Z" });
  assert.equal(ex.case.id, a1.id);
  assert.equal(ex.facts.length, 2);
  assert.equal(ex.evidence.length, 1);
  assert.equal(ex.evidence[0].unconfirmed_ocr, true);
  assert.equal(ex.debate_rounds.length, 1);
  assert.equal(ex.citation_audits.length, 1);
  assert.equal(ex.reasoning_audit_snapshots.length, 1);
  assert.ok([...ex.facts, ...ex.evidence, ...ex.debate_rounds, ...ex.citation_audits, ...ex.reasoning_audit_snapshots].every((r) => r.case_id === a1.id && (r.user_id ?? r.owner_id) === UA));
  assert.ok(ex.timeline.length >= 6);
  assert.equal(ex.provenance_manifest.manifest_version, "provenance-manifest-v1");
  assert.equal(ex.provenance_manifest_valid, true);
  const ex2 = await lc.exportCaseRecord({ user_id: UA, case_id: a1.id, generated_at: "2026-12-19T12:00:00Z" });
  assert.equal(ex2.provenance_manifest.manifest_sha256, ex.provenance_manifest.manifest_sha256, "manifest_sha256 具確定性");

  for (const [u, c] of [[UB, a1.id], [UB, a2.id], [UA, b1.id], [UA, "99999999-9999-4999-8999-999999999999"]]) {
    await assert.rejects(() => lc.exportCaseRecord({ user_id: u, case_id: c }), (e) => e.code === "CASE_NOT_FOUND_OR_FORBIDDEN" && e.http_status === 403);
    await assert.rejects(() => lc.deleteCaseCascade({ user_id: u, case_id: c, confirm_case_id: c }), (e) => e.code === "CASE_NOT_FOUND_OR_FORBIDDEN" && e.http_status === 403);
  }
  await assert.rejects(() => lc.deleteCaseCascade({ user_id: UA, case_id: a2.id, confirm_case_id: a3.id }), (e) => e.code === "CONFIRM_CASE_ID_MISMATCH");
  await assert.rejects(() => lc.deleteCaseCascade({ user_id: UA, case_id: a2.id }), (e) => e.code === "CONFIRM_CASE_ID_MISMATCH");
  await assert.rejects(() => lc.exportCaseRecord({ user_id: null, case_id: a1.id }), (e) => e.code === "USER_ID_REQUIRED");
  await assert.rejects(() => lc.exportCaseRecord({ user_id: UA, case_id: null }), (e) => e.code === "CASE_ID_REQUIRED");

  // 有不可變推理稽核快照的案件：如實回報被阻擋，且不刪任何資料
  await assert.rejects(() => lc.deleteCaseCascade({ user_id: UA, case_id: a1.id, confirm_case_id: a1.id }), (e) => e.code === "CASE_DELETE_BLOCKED_BY_IMMUTABLE_AUDIT_SNAPSHOTS" && e.details.deleted_rows === 0);
  assert.equal((await lc.exportCaseRecord({ user_id: UA, case_id: a1.id })).facts.length, 2);

  // 刪除 A2：A3、A1、B1 保留
  const del = await lc.deleteCaseCascade({ user_id: UA, case_id: a2.id, confirm_case_id: a2.id });
  assert.equal(del.deleted, true);
  assert.equal(del.deleted_counts.cases, 1);
  assert.equal(del.deleted_counts.facts, 2);
  await assert.rejects(() => lc.exportCaseRecord({ user_id: UA, case_id: a2.id }), (e) => e.code === "CASE_NOT_FOUND_OR_FORBIDDEN");
  for (const [u, c] of [[UA, a1.id], [UA, a3.id], [UB, b1.id]]) {
    const x = await lc.exportCaseRecord({ user_id: u, case_id: c });
    assert.equal(x.facts.length, 2, "其他案件完整保留");
    assert.equal(x.citation_audits.length, 1);
  }
  return { a1, a3, b1 };
}

test("案件匯出／串聯刪除（記憶體）：範圍限定、確認碼、跨使用者 403", async () => {
  await lifecycleSuite(createInMemoryCaseMemoryStore(), null, "mem");
});

const PGHOST = "/workspace/bot02-ai-lawyer/pg";
const DB = "ai_lawyer_w9";
const MIG = new URL("../../../../data/ai-lawyer/migrations/", import.meta.url).pathname;
function psql(sql, db = DB) {
  const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db], { input: sql, encoding: "utf8", env: { ...process.env, PGHOST, PGPORT: "55432", PGUSER: "postgres", DATABASE_URL: "" } });
  if (r.status !== 0) throw new Error(r.stderr);
  return (r.stdout ?? "").trim();
}
let pgOk = true;
try { psql("select 1", "postgres"); } catch { pgOk = false; }

test("案件匯出／串聯刪除（本機 PG 17.12，authenticated + RLS）：雙使用者、多案件、公開法律資料 100% 保留", { skip: !pgOk && "本機 PG 不可用" }, async () => {
  psql("drop database if exists " + DB, "postgres");
  psql("create database " + DB + " template ai_lawyer_chain", "postgres");
  for (const f of ["001_ai_lawyer_schema_extension.up.sql", "002_ai_lawyer_search_indexes.up.sql", "003_ai_lawyer_case_memory.up.sql", "004_ai_lawyer_reasoning_audit_snapshots.up.sql"]) psql("\\i " + MIG + f);
  assert.match(psql("show server_version"), /^17\.12/);
  // 公開法律資料（合成測試列，只用來確認刪除案件不會碰到公開層）
  psql("insert into ai_lawyer_data_sources (source_key, jurisdiction_code, provider, dataset_name, base_url, access_method) values ('TEST_PUBLIC_FIXTURE','TW','測試 fixture','合成測試來源','https://example.gov.tw/','manual_upload') on conflict do nothing;");
  const env = { PGHOST, PGPORT: "55432", PGUSER: "postgres", PGDATABASE: DB };
  const store = createLocalPgCaseMemoryStore(env);
  const publicCounts = () => ["ai_lawyer_legal_records", "ai_lawyer_statute_versions", "ai_lawyer_statutes", "dark_star_legal_sources", "dark_star_legal_sections", "dark_star_legal_citations", "dark_star_legal_ingestion_runs", "ai_lawyer_data_sources"].map((t) => t + "=" + psql("select count(*) from public." + t)).join(",");
  const before = publicCounts();
  await lifecycleSuite(store, env, "pg");
  assert.equal(publicCounts(), before, "公開法律資料表完全不變");
  // 以 RLS 確認：B 看不到 A 的案件
  const bSees = store.runAs(UB, "select count(*) from public.ai_lawyer_cases where user_id = '" + UA + "';");
  assert.equal(String(bSees), "0");
});

// ---------- Bot 02 ↔ Bot 03 簽章相容（唯讀 git archive） ----------
const REPO = new URL("../../../../", import.meta.url).pathname;
function bot03Available() {
  return spawnSync("git", ["-C", REPO, "rev-parse", "--verify", "origin/feat/ai-lawyer-bot03-reasoning"], { encoding: "utf8" }).status === 0;
}

test("Bot 02 ↔ Bot 03：bot02-delegate-adapter 以 git archive 唯讀取出並實際呼叫 Bot 02 模組", { skip: !bot03Available() && "找不到 Bot 03 分支" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "bot03-sig-check-"));
  try {
    const sha = spawnSync("git", ["-C", REPO, "rev-parse", "origin/feat/ai-lawyer-bot03-reasoning"], { encoding: "utf8" }).stdout.trim();
    assert.match(sha, /^[0-9a-f]{40}$/);
    const ar = spawnSync("bash", ["-c", "git -C " + JSON.stringify(REPO) + " archive origin/feat/ai-lawyer-bot03-reasoning modules/ai-lawyer | tar -x -C " + JSON.stringify(dir)], { encoding: "utf8" });
    assert.equal(ar.status, 0, ar.stderr);
    const mod = await import(pathToFileURL(join(dir, "modules/ai-lawyer/reasoning/adapters/bot02-delegate-adapter.mjs")).href);
    assert.equal(typeof mod.createBot02DataLayerDelegates, "function");
    assert.equal(typeof mod.createBot02KnowledgeProviders, "function");
    assert.equal(typeof mod.normalizeBot02Record, "function");

    const store = createInMemoryCaseMemoryStore();
    const c = await seedCase(store, UA, "sig");
    const delegates = mod.createBot02DataLayerDelegates({ statuteSearch, judgmentParser, judgmentSearch, caseMemoryStore: store }, {});
    assert.deepEqual(Object.keys(delegates).sort(), ["judgments", "research", "statutes"]);
    for (const k of ["statutes", "judgments", "research"]) {
      const out = await delegates[k]({ body: { query: "民法", jurisdiction: "TW" }, query: {} });
      assert.equal(out.status, 200, k);
      assert.ok(out.data && typeof out.data === "object", k);
      assert.ok(Array.isArray(out.sources), k);
      assert.ok(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"].includes(out.verification_status), k + " " + out.verification_status);
    }
    const j = await delegates.judgments({ body: { jurisdiction: "JP", query: "民法" } });
    assert.equal(j.data.judicial_source_status, "BLOCKED");
    assert.equal(j.data.judgment_search.reason, "JURISDICTION_NOT_INDEXED");
    const r = await delegates.research({ body: { query: "", case_id: c.id, user_id: UA } });
    assert.ok(r.data.case_memory_search, "research 會呼叫 store.searchCaseMemory");
    assert.equal(r.data.case_memory_search.total, 5);

    const providers = mod.createBot02KnowledgeProviders({ statuteSearch, caseMemoryStore: store }, { userId: UA });
    assert.equal(typeof providers.fixedKnowledgeProvider.queryFixed, "function");
    assert.equal(typeof providers.caseMemoryProvider.loadCaseMemory, "function");
    const fx = await providers.fixedKnowledgeProvider.queryFixed({ query: "民法" });
    assert.ok(Array.isArray(fx.records));
    const cm = await providers.caseMemoryProvider.loadCaseMemory({ case_id: c.id, user_id: UA, query: "" });
    assert.ok(Array.isArray(cm.records));
    const cmSearch = await providers.caseMemoryProvider.loadCaseMemory({ case_id: c.id, user_id: UA, query: "sig" });
    assert.equal(cmSearch.provider, "bot02-case-memory-search");
    const noUser = mod.createBot02KnowledgeProviders({ statuteSearch, caseMemoryStore: store }, {});
    await assert.rejects(() => noUser.caseMemoryProvider.loadCaseMemory({ case_id: c.id }), (e) => e.code === "CASE_MEMORY_USER_ID_REQUIRED");
    // 觀察：options.userId 已設定時，loadCaseMemory 未帶 user_id 會沿用 options.userId（呼叫端須確保 options.userId 來自已驗證的 JWT）
    for (const [label, fn] of [["CROSS_USER_PROVIDER", () => providers.caseMemoryProvider.loadCaseMemory({ case_id: c.id, user_id: UB })], ["CROSS_USER_RESEARCH", () => delegates.research({ body: { query: "", case_id: c.id, user_id: UB } })]]) {
      try { const o = await fn(); console.log(label + " " + JSON.stringify(o.data?.case_memory_search ?? o.records?.length ?? o)); }
      catch (e) { console.log(label + " THREW " + (e.code ?? e.message)); }
    }
    console.log("BOT03_SHA " + sha);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  }
});
