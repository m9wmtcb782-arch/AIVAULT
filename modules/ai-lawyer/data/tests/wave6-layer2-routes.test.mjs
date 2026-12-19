// AIVAULT AI LAWYER — Bot 02 Wave 6：第二層本機 PG 轉接器 + research / sentiment 路由端對端（本機 PG 17.12 + Deno.serve）
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchLegalRoute } from "../edge-functions-draft/legal-research/route-handler.mjs";
import { createLocalPgPublicResearchStore } from "../live-research/public-research-store.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PGHOST = "/workspace/bot02-ai-lawyer/pg";
const DB = "ai_lawyer_w6";
const MIG = new URL("../../../../data/ai-lawyer/migrations/", import.meta.url).pathname;
function psql(sql, db = DB) {
  const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db], { input: sql, encoding: "utf8", env: { ...process.env, PGHOST, PGPORT: "55432", PGUSER: "postgres", DATABASE_URL: "" } });
  if (r.status !== 0) throw new Error(r.stderr);
  return (r.stdout ?? "").trim();
}
let pgOk = true;
try { psql("select 1", "postgres"); } catch { pgOk = false; }

const env = { PGHOST, PGPORT: "55432", PGUSER: "postgres", PGDATABASE: DB };
const META = { source_url: "https://example.gov.tw/news/w6-route", title: "測試新聞：勞動基準法修正討論", published_at: "2026-02-01", retrieved_at: "2026-12-19T12:00:00Z", summary: "合成測試摘要", document_type: "news" };

function setup() {
  psql("drop database if exists " + DB, "postgres");
  psql("create database " + DB + " template ai_lawyer_chain", "postgres");
  for (const f of ["001_ai_lawyer_schema_extension.up.sql", "002_ai_lawyer_search_indexes.up.sql", "003_ai_lawyer_case_memory.up.sql", "004_ai_lawyer_reasoning_audit_snapshots.up.sql"]) psql("\\i " + MIG + f);
  psql("insert into ai_lawyer_data_sources (source_key, jurisdiction_code, provider, dataset_name, base_url, access_method) values ('TEST_PUBLIC_NEWS_FIXTURE','TW','測試 fixture','合成測試新聞來源','https://example.gov.tw/','manual_upload') on conflict do nothing;");
  psql("insert into ai_lawyer_sentiment_snapshots (topic_key, window_start, window_end, item_count, positive_count, neutral_count, negative_count, method) values ('勞動基準法', '2026-01-01', '2026-02-01', 3, 1, 1, 1, 'test_fixture');");
}

const lit = (v) => "'" + String(v).replace(/'/g, "''") + "'";
function localDb() {
  return {
    async select(table, o = {}) {
      if (!/^[a-z_]+$/.test(table)) throw new Error("BAD_TABLE");
      const where = [];
      for (const [k, v] of Object.entries(o.filters ?? {})) where.push(k + " = " + lit(v));
      for (const [k, v] of Object.entries(o.ilike ?? {})) where.push(k + " ilike " + lit(v));
      const rows = psql("select replace(coalesce(json_agg(t), '[]'::json)::text, chr(10), ' ') from (select * from " + table + (where.length ? " where " + where.join(" and ") : "") + " limit " + (o.limit ?? 10) + ") t");
      return { data: JSON.parse(rows), error: null };
    },
  };
}
const post = (route, body) => ({ method: "POST", url: "http://local/functions/v1/legal-research?route=" + route, body: { route, ...body } });

test("本機 PG 轉接器：寫入中繼資料、冪等、拒絕全文與 CONFIRMED、拒絕非本機目標", { skip: !pgOk && "本機 PG 不可用" }, async () => {
  setup();
  for (const bad of [{ PGHOST: "db.clcddygkaaqqtsbswgdf.supabase.co" }, { PGHOST: "127.0.0.1" }, { ...env, DATABASE_URL: "postgresql://x@db.supabase.co/postgres" }]) {
    assert.throws(() => createLocalPgPublicResearchStore(bad), (e) => e.code === "REFUSED_NON_LOCAL_DB");
  }
  const store = createLocalPgPublicResearchStore(env, { data_source_key: "TEST_PUBLIC_NEWS_FIXTURE" });
  const a = await store.ingestNewsMetadata(META);
  const b = await store.ingestNewsMetadata(META);
  assert.equal(a.news_ingestion_status, "INGESTED");
  assert.equal(a.ledger_ingestion_status, "INGESTED");
  assert.equal(b.news_ingestion_status, "SKIPPED_DUPLICATE");
  assert.equal(b.ledger_ingestion_status, "SKIPPED_DUPLICATE");
  await assert.rejects(() => store.ingestNewsMetadata({ ...META, full_text: "全文" }), (e) => e.code === "PUBLIC_FULL_TEXT_NOT_ALLOWED");
  await assert.rejects(() => store.ingestNewsMetadata({ ...META, verification_status: "CONFIRMED" }), (e) => e.code === "LAYER2_CONFIRMED_NOT_ALLOWED");
  assert.equal(psql("select count(*) || '|' || bool_and(full_text is null and not full_text_allowed) from ai_lawyer_news_items"), "1|true");
  assert.equal(psql("select count(*) || '|' || string_agg(verification_status, ',') from ai_lawyer_legal_records where layer='LIVE_RESEARCH'"), "1|NOT VERIFIED");
  // 資料庫層也禁止未授權全文
  assert.throws(() => psql("update ai_lawyer_news_items set full_text = 'x'"), /fulltext_chk|full_text/);
});

test("research / sentiment 路由：本機 PG 第二層資料 + 機密查詢 400", { skip: !pgOk && "本機 PG 不可用" }, async () => {
  const store = createLocalPgPublicResearchStore(env, { data_source_key: "TEST_PUBLIC_NEWS_FIXTURE" });
  const deps = { db: localDb(), publicResearchStore: store };
  const r = await dispatchLegalRoute(post("research", { query: "勞動基準法" }), deps);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.layer2_public_metadata.length, 1);
  assert.equal(r.body.data.layer2_public_metadata[0].full_text_allowed, false);
  assert.notEqual(r.body.data.layer2_public_metadata[0].verification_status, "CONFIRMED");

  const s = await dispatchLegalRoute(post("sentiment", { query: "勞動基準法" }), deps);
  assert.equal(s.status, 200);
  assert.equal(s.body.data.layer2_public_metadata.length, 1);
  assert.equal(s.body.data.sentiment_snapshots.length, 1);
  assert.equal(s.body.data.sentiment_snapshots[0].verification_status, "NOT VERIFIED");

  for (const route of ["research", "sentiment"]) {
    for (const q of ["A123456789", "0912-345-678", "a@example.com", "110年度訴字第123號", "被告：王小明"]) {
      const bad = await dispatchLegalRoute(post(route, { query: q }), deps);
      assert.equal(bad.status, 400, route + " " + q);
      assert.equal(bad.body.error.code, "CONFIDENTIAL_IN_PUBLIC_SEARCH");
      assert.ok(!JSON.stringify(bad.body).includes(q), "錯誤回應不得含原始敏感字串");
    }
    const named = await dispatchLegalRoute(post(route, { query: "王小明 新聞", party_names: ["王小明"] }), deps);
    assert.equal(named.status, 400);
    assert.deepEqual(named.body.error.categories, ["PARTY_NAME"]);
    const noStore = await dispatchLegalRoute(post(route, { query: "勞動基準法" }), { db: localDb() });
    assert.equal(noStore.status, 200, "未注入 store 時維持原行為");
    assert.equal(noStore.body.data.layer2_public_metadata, undefined);
  }
});

const DENO = "/home/box/.deno/bin/deno";
test("Deno.serve：research / sentiment 機密查詢 400、正常查詢 200；無 route 請求與 v29 相同", { skip: !existsSync(DENO) && "Deno 不可用" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "w6-deno-"));
  const idx = join(HERE, "../edge-functions-draft/legal-research/index.ts");
  const rh = join(HERE, "../edge-functions-draft/legal-research/route-handler.mjs");
  const cases = "[['research','{\"query\":\"A123456789\"}'],['sentiment','{\"query\":\"110年度訴字第123號\"}'],['research','{\"query\":\"民法\"}'],['sentiment','{\"query\":\"民法\"}']]";
  const mk = (file, extra) => [
    "let handler:any;",
    "(Deno as any).serve = (h:any) => { handler = h; return { finished: Promise.resolve(), shutdown(){} }; };",
    "await import(" + JSON.stringify(file) + ");",
    extra,
    "console.log('RESULT ' + JSON.stringify(out));",
  ].join("\n");
  const routed = [
    "import { dispatchLegalRoute } from " + JSON.stringify(rh) + ";",
    "const out:any = { routes: [], legacy: [] };",
    "for (const [r,b] of " + cases + ") { const x = await dispatchLegalRoute({ method:'POST', url:'http://x/?route='+r, body: JSON.parse(b) }, { db: { async select(){ return { data: [], error: null }; } } }); out.routes.push([r, x.status, x.body.error?.code ?? null]); }",
    "for (const [m,b] of [['POST','{}'],['POST','not json'],['GET',null],['OPTIONS',null],['POST','{\"query\":\"民法\"}']] as any[]) { const res = await handler(new Request('http://local/functions/v1/legal-research', { method: m, body: m==='GET'||m==='OPTIONS'?undefined:b, headers: { 'content-type': 'application/json' } })); out.legacy.push([m,b,res.status,await res.text()]); }",
  ].join("\n");
  writeFileSync(join(dir, "a.ts"), mk(idx, routed));
  const ra = spawnSync(DENO, ["run", "--allow-all", "--node-modules-dir=none", "--no-lock", join(dir, "a.ts")], { encoding: "utf8", cwd: dir });
  const la = (ra.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(la, ra.stderr);
  const A = JSON.parse(la.slice(7));
  assert.deepEqual(A.routes, [["research", 400, "CONFIDENTIAL_IN_PUBLIC_SEARCH"], ["sentiment", 400, "CONFIDENTIAL_IN_PUBLIC_SEARCH"], ["research", 200, null], ["sentiment", 200, null]]);

  const v29 = join(HERE, "../../../../data/ai-lawyer/edge-function-backups/legal-research-v29/index.ts");
  const legacy = [
    "const out:any = { legacy: [] };",
    "for (const [m,b] of [['POST','{}'],['POST','not json'],['GET',null],['OPTIONS',null],['POST','{\"query\":\"民法\"}']] as any[]) { const res = await handler(new Request('http://local/functions/v1/legal-research', { method: m, body: m==='GET'||m==='OPTIONS'?undefined:b, headers: { 'content-type': 'application/json' } })); out.legacy.push([m,b,res.status,await res.text()]); }",
  ].join("\n");
  writeFileSync(join(dir, "b.ts"), mk(v29, legacy));
  const rb = spawnSync(DENO, ["run", "--allow-all", "--node-modules-dir=none", "--no-lock", join(dir, "b.ts")], { encoding: "utf8", cwd: dir });
  const lb = (rb.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(lb, rb.stderr);
  assert.deepEqual(A.legacy, JSON.parse(lb.slice(7)).legacy);
});
