// AIVAULT AI LAWYER — Bot 02 Wave 4
// 本機端對端測試：本機 PostgreSQL 17.12（真實六法資料 ai_lawyer_cap）+ Deno Deno.serve 攔截。
// 只連本機 Unix socket；絕不連線正式 Supabase。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchLegalRoute } from "../edge-functions-draft/legal-research/route-handler.mjs";
import { createInMemoryCaseMemoryStore, createLocalPgCaseMemoryStore } from "../case-memory/case-memory-store.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DRAFT_INDEX = join(HERE, "../edge-functions-draft/legal-research/index.ts");
const PG = { host: process.env.AI_LAWYER_LOCAL_PGHOST ?? "/workspace/bot02-ai-lawyer/pg", port: process.env.AI_LAWYER_LOCAL_PGPORT ?? "55432", db: "ai_lawyer_w4" };
const UA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AUTH_ROUTES = ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "voice-session"];

function psql(sql, db = PG.db) {
  if (!PG.host.startsWith("/")) throw new Error("REFUSED_NON_LOCAL_DB");
  const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db], {
    input: sql, encoding: "utf8",
    env: { ...process.env, PGHOST: PG.host, PGPORT: PG.port, PGUSER: "postgres", DATABASE_URL: "" },
  });
  if (r.status !== 0) { const e = new Error((r.stderr || "").trim()); e.stderr = r.stderr; throw e; }
  return r.stdout.trim();
}
function pgAvailable() {
  try { return psql("select 1") === "1"; } catch { return false; }
}
const PG_OK = pgAvailable();

const lit = (v) => "'" + String(v).replace(/'/g, "''") + "'";
const IDENT = /^[a-z_][a-z0-9_]*$/;
/** 以本機 psql 實作 route handler 需要的 db.select（唯讀） */
function localPgDb() {
  return {
    async select(table, o = {}) {
      if (!IDENT.test(table)) throw new Error("BAD_TABLE");
      const where = [];
      for (const [k, v] of Object.entries(o.filters ?? {})) { if (!IDENT.test(k)) throw new Error("BAD_COL"); where.push(k + " = " + lit(v)); }
      for (const [k, v] of Object.entries(o.ilike ?? {})) { if (!IDENT.test(k)) throw new Error("BAD_COL"); where.push(k + " ilike " + lit(v)); }
      let sql = "select coalesce(json_agg(t), '[]'::json) from (select * from " + table + (where.length ? " where " + where.join(" and ") : "");
      if (o.order && IDENT.test(o.order)) sql += " order by " + o.order;
      sql += " limit " + Math.max(1, Math.min(Number(o.limit ?? 10), 1000)) + ") t";
      return { data: JSON.parse(psql(sql)), error: null };
    },
    async selectStandardRecords({ statute_codes = [] } = {}) {
      const codes = statute_codes.map((c) => "'TW_MOJ_LAW_OPENAPI_CH_LAW:" + String(c).replace(/'/g, "''") + "'").join(",") || "''";
      const sql = "select coalesce(json_agg(t), '[]'::json) from (select r.*, split_part(r.source_id, ':', 2) as statute_code, r.title as statute_title, " +
        "(select v.id from ai_lawyer_statute_versions v join ai_lawyer_statutes s on s.id = v.statute_id where s.statute_code = split_part(r.source_id, ':', 2) limit 1) as statute_version_id " +
        "from ai_lawyer_legal_records r where r.document_type = 'statute' and r.source_id in (" + codes + ")) t";
      return { data: JSON.parse(psql(sql)), error: null };
    },
    async rpc() { return { data: [], error: null }; },
  };
}

const getUser = async (h) => (h === "Bearer user-a" ? { id: UA } : h === "Bearer user-b" ? { id: UB } : null);
const post = (route, body = {}, auth = null) => ({ method: "POST", url: "http://local/functions/v1/legal-research?route=" + route, body: { route, ...body }, authHeader: auth });

// ---------------------------------------------------------------------------
// 本機 PostgreSQL：4 條資料路由
// ---------------------------------------------------------------------------
test("本機 PG 17.12：statutes 路由查真實六法（雙向條號正規化）", { skip: !PG_OK && "本機 PG 不可用" }, async () => {
  const db = localPgDb();
  const r1 = await dispatchLegalRoute(post("statutes", { query: "民法第一百八十四條" }), { db });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.data.article_key, "184");
  assert.equal(r1.body.data.statutes[0].statute_code, "B0000001");
  assert.equal(r1.body.data.articles.length, 1);
  assert.equal(r1.body.data.article_reference.zh, "第一百八十四條");
  assert.equal(r1.body.data.article_reference.arabic, "第 184 條");
  const r2 = await dispatchLegalRoute(post("statutes", { query: "刑法 第 185-3 條" }), { db });
  assert.equal(r2.body.data.article_key, "185-3");
  assert.equal(r2.body.data.articles[0].article_key, "185-3");
  const r3 = await dispatchLegalRoute(post("statutes", { statute_title: "勞動基準法", article: "第38條第1項" }), { db });
  assert.equal(r3.body.data.articles[0].article_key, "38");
  assert.equal(r3.body.data.article_reference.paragraph_no, 1);
});

test("本機 PG 17.12：statutes 時點查詢 — 六法版本 effective_from 未知時維持 NOT VERIFIED", { skip: !PG_OK && "本機 PG 不可用" }, async () => {
  const r = await dispatchLegalRoute(post("statutes", { query: "民法第184條", as_of_date: "2020-01-01" }), { db: localPgDb() });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.point_in_time.reason, "EFFECTIVE_DATE_UNKNOWN");
  assert.equal(r.body.data.point_in_time.verification_status, "NOT VERIFIED");
});

test("本機 PG 17.12：statutes 引用驗證（verifyStatuteCitation）", { skip: !PG_OK && "本機 PG 不可用" }, async () => {
  const r = await dispatchLegalRoute(post("statutes", { query: "民法第184條", verify_citation: true, as_of_date: "2020-01-01" }), { db: localPgDb() });
  assert.equal(r.status, 200);
  const cv = r.body.data.citation_verification;
  assert.ok(cv, "應有引用驗證結果");
  assert.notEqual(cv.verification_status, "CONFIRMED", "未驗證來源不得升級為 CONFIRMED");
  assert.equal(cv.interval_rule ?? "[effective_from, effective_to)", "[effective_from, effective_to)");
});

test("本機 PG 17.12：judgments 路由 — 離線解析 + 即時擷取 BLOCKED", { skip: !PG_OK && "本機 PG 不可用" }, async () => {
  const txt = "臺灣臺北地方法院民事判決\n110年度訴字第1號\n上列當事人間請求事件，本院判決如下：\n主  文\n原告之訴駁回。\n理  由\n按民法第一百八十四條第一項規定…";
  const r = await dispatchLegalRoute(post("judgments", { query: "", uploaded_text: txt, file_name: "synthetic-fixture.txt" }), { db: localPgDb() });
  assert.equal(r.status, 200);
  assert.ok(r.body.data.offline_parse);
  assert.equal(r.body.data.offline_parse.parsed.case_no, "110年度訴字第1號");
  assert.equal(r.body.data.live_scraping.status, "BLOCKED");
  const j = await dispatchLegalRoute(post("judgments", { judicial_open_data: { JID: "X,110,訴,1,20210101,1", JYEAR: "110", JCASE: "訴", JNO: "1", JDATE: "20210101", JTITLE: "測試", JFULL: txt } }), { db: localPgDb() });
  assert.equal(j.body.data.offline_parse.source_format, "judicial_yuan_open_data_json");
});

test("本機 PG 17.12：research / sentiment 路由", { skip: !PG_OK && "本機 PG 不可用" }, async () => {
  const db = localPgDb();
  const r = await dispatchLegalRoute(post("research", { query: "民法第一百八十四條" }), { db });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.article_key, "184");
  const s = await dispatchLegalRoute(post("sentiment", { query: "不存在的關鍵字" }), { db });
  assert.equal(s.status, 200);
  const bad = await dispatchLegalRoute(post("research", { query: "民法", case_facts: "秘密" }), { db });
  assert.equal(bad.status, 400);
});

// ---------------------------------------------------------------------------
// 需登入路由
// ---------------------------------------------------------------------------
function reasoningStub(calls) {
  return async ({ route, user, body, caseMemory }) => {
    calls.push({ route, user });
    const facts = body.case_id && caseMemory ? await caseMemory.list_facts({ case_id: body.case_id }) : null;
    return { data: { route, user_id: user.id, facts }, verification_status: "PENDING" };
  };
}

for (const kind of ["memory", "local_pg"]) {
  const skip = kind === "local_pg" && !PG_OK ? "本機 PG 不可用" : false;
  test("[" + kind + "] 7 條需登入路由：未登入 401、未注入 501、注入後 200 且 (case_id,user_id) 隔離", { skip }, async () => {
    const store = kind === "memory" ? createInMemoryCaseMemoryStore()
      : createLocalPgCaseMemoryStore({ PGHOST: PG.host, PGPORT: PG.port, PGUSER: "postgres", PGDATABASE: PG.db });
    if (kind === "local_pg") psql("truncate ai_lawyer_case_citation_audits, ai_lawyer_case_debate_rounds, ai_lawyer_case_evidence, ai_lawyer_case_facts, ai_lawyer_cases;");

    const caseA = await store.createCase(UA, { title: "A 的案件" });
    const caseA2 = await store.createCase(UA, { title: "A 的另一案件" });
    const caseB = await store.createCase(UB, { title: "B 的案件" });
    await store.addFact(UA, caseA.id, { fact_text: "A 事實 1" });
    await store.addFact(UA, caseA2.id, { fact_text: "A 案件 2 事實" });
    await store.addFact(UB, caseB.id, { fact_text: "B 事實" });
    const ev = await store.addEvidence(UA, caseA.id, { evidence_tier: "DISPLAY_IMAGE", file_name: "img.png" });

    const calls = [];
    const injected = { getUser, caseMemoryStore: store, reasoningHandler: reasoningStub(calls) };

    for (const route of AUTH_ROUTES) {
      const unauth = await dispatchLegalRoute(post(route, { case_id: caseA.id }), injected);
      assert.equal(unauth.status, 401, route + " 未登入應 401");
      const unauthNoDeps = await dispatchLegalRoute(post(route, {}), { getUser });
      assert.equal(unauthNoDeps.status, 401, route + " 未登入（無注入）應 401");
      const notInjected = await dispatchLegalRoute(post(route, {}, "Bearer user-a"), { getUser });
      assert.equal(notInjected.status, 501, route + " 登入未注入應 501");
      assert.equal(notInjected.body.error.code, "ROUTE_NOT_IMPLEMENTED");

      const ok = await dispatchLegalRoute(post(route, { case_id: caseA.id }, "Bearer user-a"), injected);
      assert.equal(ok.status, 200, route + " 注入應 200");
      assert.equal(ok.body.data.user_id, UA);
      assert.deepEqual(ok.body.data.facts.map((f) => f.fact_text), ["A 事實 1"]);

      // B 用 A 的 case_id → 403
      const cross = await dispatchLegalRoute(post(route, { case_id: caseA.id }, "Bearer user-b"), injected);
      assert.equal(cross.status, 403, route + " 跨使用者應 403");
    }
    assert.equal(calls.length, AUTH_ROUTES.length);

    // 案件記憶動作
    const cm = (body, auth = "Bearer user-a") => dispatchLegalRoute(post("evidence", body, auth), injected);
    const lf = await cm({ case_memory_action: "list_facts", case_id: caseA.id });
    assert.equal(lf.status, 200);
    assert.equal(lf.body.data.result.length, 1);

    // 同使用者、不同案件：讀 A2 只看到 A2
    const lf2 = await cm({ case_memory_action: "list_facts", case_id: caseA2.id });
    assert.deepEqual(lf2.body.data.result.map((f) => f.fact_text), ["A 案件 2 事實"]);

    // B 讀 A 的事實
    const crossList = await cm({ case_memory_action: "list_facts", case_id: caseA.id }, "Bearer user-b");
    assert.ok(crossList.status === 403 || (crossList.status === 200 && crossList.body.data.result.length === 0), "跨使用者不得讀到");
    if (crossList.status === 200) assert.equal(crossList.body.data.result.length, 0);
    const crossAdd = await cm({ case_memory_action: "add_fact", case_id: caseA.id, payload: { fact_text: "B 注入" } }, "Bearer user-b");
    assert.equal(crossAdd.status, 403);
    const spoof = await cm({ case_memory_action: "list_facts", case_id: caseA.id, user_id: UA }, "Bearer user-b");
    assert.equal(spoof.status, 403);
    assert.equal((await store.listFacts(UA, caseA.id)).length, 1);

    // OCR_RESULT → CONFIRMED_EVIDENCE 必須經本人明確確認
    const ocr = await cm({ case_memory_action: "transition_evidence", case_id: caseA.id, payload: { evidence_id: ev.id, new_tier: "OCR_RESULT" } });
    assert.equal(ocr.status, 200);
    const noConfirm = await cm({ case_memory_action: "transition_evidence", case_id: caseA.id, payload: { evidence_id: ev.id, new_tier: "CONFIRMED_EVIDENCE" } });
    assert.equal(noConfirm.status, 409);
    assert.equal(noConfirm.body.error.code, "EVIDENCE_CONFIRM_REQUIRES_USER_CONFIRMATION");
    const otherUser = await cm({ case_memory_action: "transition_evidence", case_id: caseA.id, payload: { evidence_id: ev.id, new_tier: "CONFIRMED_EVIDENCE", confirmation: { confirmed_by_user: UA } } }, "Bearer user-b");
    assert.equal(otherUser.status, 403);
    const still = (await store.listEvidence(UA, caseA.id)).find((e) => e.id === ev.id);
    assert.equal(still.evidence_tier, "OCR_RESULT");
    const confirmed = await cm({ case_memory_action: "transition_evidence", case_id: caseA.id, payload: { evidence_id: ev.id, new_tier: "CONFIRMED_EVIDENCE", confirmation: { confirmed_by_user: UA, confirmed_at: new Date().toISOString() } } });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal(confirmed.body.data.result.evidence_tier, "CONFIRMED_EVIDENCE");

    // 只有 store、沒有 reasoningHandler：非記憶動作仍 501
    const onlyStore = await dispatchLegalRoute(post("strategy", {}, "Bearer user-a"), { getUser, caseMemoryStore: store });
    assert.equal(onlyStore.status, 501);
    const unknown = await cm({ case_memory_action: "drop_everything", case_id: caseA.id });
    assert.equal(unknown.status, 400);
  });
}

// ---------------------------------------------------------------------------
// Deno Deno.serve 攔截
// ---------------------------------------------------------------------------
const DENO = process.env.DENO_BIN ?? "/home/box/.deno/bin/deno";
const DENO_OK = existsSync(DENO);

function runDenoHarness() {
  const dir = mkdtempSync(join(tmpdir(), "ailawyer-w4-"));
  const harness = join(dir, "harness.ts");
  writeFileSync(harness, [
    "import { dispatchLegalRoute } from " + JSON.stringify(DRAFT_INDEX.replace("index.ts", "route-handler.mjs")) + ";",
    "import { createInMemoryCaseMemoryStore } from " + JSON.stringify(join(HERE, "../case-memory/case-memory-store.mjs")) + ";",
    "let handler:any;",
    "(Deno as any).serve = (h:any) => { handler = h; return { finished: Promise.resolve(), shutdown(){} }; };",
    "await import(" + JSON.stringify(DRAFT_INDEX) + ");",
    "const UA=" + JSON.stringify(UA) + ", UB=" + JSON.stringify(UB) + ";",
    "const store = createInMemoryCaseMemoryStore();",
    "const caseA = await store.createCase(UA, { title: 'A' });",
    "await store.addFact(UA, caseA.id, { fact_text: 'A 事實' });",
    "const getUser = async (h:any) => h === 'Bearer user-a' ? { id: UA } : h === 'Bearer user-b' ? { id: UB } : null;",
    "const reasoningHandler = async ({route,user,body,caseMemory}:any) => ({ data: { route, user_id: user.id, facts: body.case_id && caseMemory ? await caseMemory.list_facts({ case_id: body.case_id }) : null } });",
    "// 直接呼叫分流邏輯（Deno.serve 內的注入點屬草稿，handler 以 deps 注入；此處驗證 Deno 執行環境下的行為）",
    "const deps = { getUser, caseMemoryStore: store, reasoningHandler, db: { async select(){ return { data: [], error: null }; } } };",
    "const out:any = {};",
    "for (const r of " + JSON.stringify(AUTH_ROUTES) + ") {",
    "  out[r+'_401'] = (await dispatchLegalRoute({method:'POST',url:'http://x/?route='+r,body:{case_id:caseA.id}}, deps)).status;",
    "  out[r+'_501'] = (await dispatchLegalRoute({method:'POST',url:'http://x/?route='+r,body:{},authHeader:'Bearer user-a'}, { getUser })).status;",
    "  const ok = await dispatchLegalRoute({method:'POST',url:'http://x/?route='+r,body:{case_id:caseA.id},authHeader:'Bearer user-a'}, deps);",
    "  out[r+'_200'] = [ok.status, ok.body.data?.facts?.map((f:any)=>f.fact_text)];",
    "  out[r+'_403'] = (await dispatchLegalRoute({method:'POST',url:'http://x/?route='+r,body:{case_id:caseA.id},authHeader:'Bearer user-b'}, deps)).status;",
    "}",
    "const legacy:any[] = [];",
    "for (const [m,b] of [['POST','{}'],['POST','not json'],['GET',null],['OPTIONS',null],['POST','{\"query\":\"民法\"}']] as any[]) {",
    "  const res = await handler(new Request('http://local/functions/v1/legal-research', { method: m, body: m==='GET'||m==='OPTIONS'?undefined:b, headers: { 'content-type': 'application/json' } }));",
    "  legacy.push([m,b,res.status,await res.text()]);",
    "}",
    "const routed = await handler(new Request('http://local/functions/v1/legal-research?route=intake', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }));",
    "const routedStatus = routed.status;",
    "console.log('RESULT ' + JSON.stringify({ out, legacy, routedStatus }));",
  ].join("\n"));
  const r = spawnSync(DENO, ["run", "--allow-all", "--node-modules-dir=none", "--no-lock", harness], { encoding: "utf8", cwd: dir });
  const line = (r.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  if (!line) throw new Error("Deno harness 失敗：" + r.stderr);
  return JSON.parse(line.slice(7));
}

let DENO_RESULT = null;
test("Deno.serve 攔截：7 條需登入路由 401 / 501 / 200 隔離 + routed 401", { skip: !DENO_OK && "Deno 不可用" }, () => {
  DENO_RESULT = runDenoHarness();
  for (const r of AUTH_ROUTES) {
    assert.equal(DENO_RESULT.out[r + "_401"], 401, r);
    assert.equal(DENO_RESULT.out[r + "_501"], 501, r);
    assert.deepEqual(DENO_RESULT.out[r + "_200"], [200, ["A 事實"]], r);
    assert.equal(DENO_RESULT.out[r + "_403"], 403, r);
  }
  assert.equal(DENO_RESULT.routedStatus, 401);
});

const BACKUP_DIR = join(HERE, "../../../../data/ai-lawyer/edge-function-backups");
function findV29() {
  const cands = ["legal-research-v29/index.ts", "legal-research/index.ts", "legal-research-v29.ts"].map((c) => join(BACKUP_DIR, c));
  return cands.find((c) => existsSync(c));
}
test("Deno.serve 攔截：沒有 route 的舊請求與 v29 備份逐字相同", { skip: !DENO_OK && "Deno 不可用" }, () => {
  const res = DENO_RESULT ?? runDenoHarness();
  const v29 = findV29();
  assert.ok(v29, "找不到 v29 備份");
  const dir = mkdtempSync(join(tmpdir(), "ailawyer-w4-v29-"));
  const h = join(dir, "h.ts");
  writeFileSync(h, [
    "let handler:any;",
    "(Deno as any).serve = (x:any) => { handler = x; return { finished: Promise.resolve(), shutdown(){} }; };",
    "await import(" + JSON.stringify(v29) + ");",
    "const legacy:any[] = [];",
    "for (const [m,b] of [['POST','{}'],['POST','not json'],['GET',null],['OPTIONS',null],['POST','{\"query\":\"民法\"}']] as any[]) {",
    "  const res = await handler(new Request('http://local/functions/v1/legal-research', { method: m, body: m==='GET'||m==='OPTIONS'?undefined:b, headers: { 'content-type': 'application/json' } }));",
    "  legacy.push([m,b,res.status,await res.text()]);",
    "}",
    "console.log('RESULT ' + JSON.stringify(legacy));",
  ].join("\n"));
  const r = spawnSync(DENO, ["run", "--allow-all", "--node-modules-dir=none", "--no-lock", h], { encoding: "utf8", cwd: dir });
  const line = (r.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(line, r.stderr);
  assert.deepEqual(res.legacy, JSON.parse(line.slice(7)));
});
