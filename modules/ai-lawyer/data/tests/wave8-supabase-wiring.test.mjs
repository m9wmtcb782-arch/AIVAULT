// AIVAULT AI LAWYER — Bot 02 Wave 8：supabaseStore 接入 route-handler / index.ts（Mock Supabase Client + Deno.serve 攔截）
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchLegalRoute } from "../edge-functions-draft/legal-research/route-handler.mjs";
import { createSupabaseStoreAdapter } from "../edge-functions-draft/legal-research/supabase-store-adapter.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const UA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "11111111-1111-4111-8111-111111111111";
const CB = "22222222-2222-4222-8222-222222222222";
const AUTH_ROUTES = ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "voice-session"];

function mockClient({ tables = {}, rlsUser = null, rlsTables = [] } = {}) {
  return {
    from(table) {
      const filters = [];
      let lim = null;
      const b = {
        select() { return b; },
        eq(k, v) { filters.push([k, v]); return b; },
        limit(n) { lim = n; return b; },
        then(resolve, reject) {
          if (!(table in tables)) return Promise.resolve({ data: null, error: { code: "PGRST205", message: "Could not find the table 'public." + table + "' in the schema cache" } }).then(resolve, reject);
          let rows = tables[table].filter((r) => filters.every(([k, v]) => r[k] === v));
          if (rlsTables.includes(table) && rlsUser) rows = rows.filter((r) => r.user_id === rlsUser);
          if (lim) rows = rows.slice(0, lim);
          return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null }).then(resolve, reject);
        },
      };
      return b;
    },
  };
}
const RLS = ["ai_lawyer_cases", "ai_lawyer_case_facts", "ai_lawyer_case_evidence", "ai_lawyer_case_debate_rounds", "ai_lawyer_case_citation_audits", "ai_lawyer_reasoning_audit_snapshots"];
const DATA = {
  ai_lawyer_statutes: [{ id: "B0000001", statute_code: "B0000001", title: "民法", jurisdiction_code: "TW" }],
  ai_lawyer_statute_versions: [{ id: "v1", statute_id: "B0000001", version_label: "v", is_current: true }],
  ai_lawyer_statute_articles: [{ id: "a1", statute_id: "B0000001", version_id: "v1", entry_type: "article", article_key: "184", content: "因故意或過失，不法侵害他人之權利者，負損害賠償責任。" }],
  ai_lawyer_legal_records: [{ record_id: "j1", jurisdiction: "TW", document_type: "judgment", title: "測試裁判", citation: "110年度台上字第123號", parsed: { court_name: "最高法院", case_no: "110年度台上字第123號" }, verification_status: "PENDING" }],
  ai_lawyer_news_items: [{ id: "n1", title: "勞動基準法修法新聞", summary: "摘要", full_text: "不應輸出", full_text_allowed: true, verification_status: "CONFIRMED" }],
  ai_lawyer_cases: [{ id: CA, user_id: UA }, { id: CB, user_id: UB }],
  ai_lawyer_case_facts: [{ id: "f1", case_id: CA, user_id: UA, fact_text: "A 事實" }],
  ai_lawyer_case_evidence: [], ai_lawyer_case_debate_rounds: [], ai_lawyer_case_citation_audits: [], ai_lawyer_reasoning_audit_snapshots: [],
};
const getUser = async (h) => (h === "Bearer user-a" ? { id: UA } : h === "Bearer user-b" ? { id: UB } : null);
const reasoningHandler = async ({ route, user }) => ({ data: { route, user_id: user.id } });
function depsFor(user, { tables = DATA, reasoning = true } = {}) {
  const client = mockClient({ tables, rlsUser: user, rlsTables: RLS });
  return { getUser, supabaseStore: createSupabaseStoreAdapter({ publicClient: client, authedClient: client, userId: user }), ...(reasoning ? { reasoningHandler } : {}) };
}
const post = (route, body = {}, auth = null) => ({ method: "POST", url: "http://local/functions/v1/legal-research?route=" + route, body: { route, ...body }, authHeader: auth });

test("公開資料路由：statutes / judgments / research / sentiment 200，非 TW 回 JURISDICTION_NOT_INDEXED，裁判附 BLOCKED", async () => {
  const d = depsFor(null);
  const s = await dispatchLegalRoute(post("statutes", { query: "民法第184條" }), d);
  assert.equal(s.status, 200);
  assert.equal(s.body.data.total, 1);
  for (const jur of ["US", "JP", "EU", "SG"]) {
    const x = await dispatchLegalRoute(post("statutes", { query: "民法第184條", jurisdiction: jur }), d);
    assert.equal(x.status, 200);
    assert.deepEqual(x.body.data.items, []);
    assert.equal(x.body.data.reason, "JURISDICTION_NOT_INDEXED");
    assert.equal(x.body.verification_status, "NOT VERIFIED");
  }
  const j = await dispatchLegalRoute(post("judgments", { court: "最高法院" }), d);
  assert.equal(j.status, 200);
  assert.equal(j.body.data.total, 1);
  assert.equal(j.body.data.judicial_source_status, "BLOCKED");
  const ju = await dispatchLegalRoute(post("judgments", { jurisdiction: "JP" }), d);
  assert.deepEqual(ju.body.data.items, []);
  assert.equal(ju.body.data.reason, "JURISDICTION_NOT_INDEXED");
  assert.equal(ju.body.data.judicial_source_status, "BLOCKED");
  for (const route of ["research", "sentiment"]) {
    const r = await dispatchLegalRoute(post(route, { query: "勞動基準法" }), d);
    assert.equal(r.status, 200, route);
    const items = r.body.data.layer2_public_metadata;
    assert.equal(items.length, 1);
    assert.equal(items[0].full_text_allowed, false);
    assert.notEqual(items[0].verification_status, "CONFIRMED");
    assert.equal("full_text" in items[0], false);
  }
});

test("公開資料路由：機密查詢 400 CONFIDENTIAL_IN_PUBLIC_SEARCH；資料表不存在 503 SCHEMA_NOT_READY", async () => {
  const d = depsFor(null);
  for (const route of ["research", "sentiment"]) {
    const r = await dispatchLegalRoute(post(route, { query: "A123456789 的新聞" }), d);
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, "CONFIDENTIAL_IN_PUBLIC_SEARCH");
  }
  const missing = depsFor(null, { tables: {} });
  for (const route of ["statutes", "judgments", "research", "sentiment"]) {
    const r = await dispatchLegalRoute(post(route, { query: "民法" }), missing);
    assert.equal(r.status, 503, route);
    assert.equal(r.body.error.code, "SCHEMA_NOT_READY");
  }
});

test("7 條需登入路由：401 / 403 / 503 / 501 / 200（經 supabaseStore，帶呼叫者 JWT）", async () => {
  for (const route of AUTH_ROUTES) {
    const unauth = await dispatchLegalRoute(post(route, { case_id: CA }), depsFor(UA));
    assert.equal(unauth.status, 401, route + " 401");
    const cross = await dispatchLegalRoute(post(route, { case_id: CA }, "Bearer user-b"), depsFor(UB));
    assert.equal(cross.status, 403, route + " 403");
    const missing = await dispatchLegalRoute(post(route, { case_id: CA }, "Bearer user-a"), depsFor(UA, { tables: {} }));
    assert.equal(missing.status, 503, route + " 503");
    assert.equal(missing.body.error.code, "SCHEMA_NOT_READY");
    const missingNoCase = await dispatchLegalRoute(post(route, {}, "Bearer user-a"), depsFor(UA, { tables: {} }));
    assert.equal(missingNoCase.status, 503, route + " 503（未指定 case_id）");
    const notImpl = await dispatchLegalRoute(post(route, { case_id: CA }, "Bearer user-a"), depsFor(UA, { reasoning: false }));
    assert.equal(notImpl.status, 501, route + " 501");
    const ok = await dispatchLegalRoute(post(route, { case_id: CA }, "Bearer user-a"), depsFor(UA));
    assert.equal(ok.status, 200, route + " 200");
    assert.equal(ok.body.data.user_id, UA);
    const spoof = await dispatchLegalRoute(post(route, { case_id: CA, user_id: UB }, "Bearer user-a"), depsFor(UA));
    assert.equal(spoof.status, 403, route + " 不得指定其他 user_id");
  }
});

test("service_role 用戶端無法建立 supabaseStore", () => {
  const c = { ...mockClient({ tables: DATA }), role: "service_role" };
  assert.throws(() => createSupabaseStoreAdapter({ publicClient: c, authedClient: c, userId: UA }), (e) => e.code === "SERVICE_ROLE_BYPASS_FORBIDDEN");
});

const DENO = process.env.DENO_BIN ?? "/home/box/.deno/bin/deno";
test("Deno.serve 攔截：注入 deps 後經 index.ts 實際 HTTP 流程驗證各狀態，且無 route 請求與 v29 逐字相同", { skip: !existsSync(DENO) && "Deno 不可用" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "ailawyer-w8-"));
  const idx = join(HERE, "../edge-functions-draft/legal-research/index.ts");
  const adapter = join(HERE, "../edge-functions-draft/legal-research/supabase-store-adapter.mjs");
  const legacyLoop = [
    "const legacy:any[] = [];",
    "for (const [m,b] of [['POST','{}'],['POST','not json'],['GET',null],['OPTIONS',null],['POST','{\"query\":\"民法\"}']] as any[]) {",
    "  const res = await handler(new Request('http://local/functions/v1/legal-research', { method: m, body: m==='GET'||m==='OPTIONS'?undefined:b, headers: { 'content-type': 'application/json' } }));",
    "  legacy.push([m,b,res.status,await res.text()]);",
    "}",
  ].join("\n");
  const mock = [
    "const UA=" + JSON.stringify(UA) + ", UB=" + JSON.stringify(UB) + ", CA=" + JSON.stringify(CA) + ", DATA=" + JSON.stringify(DATA) + ", RLS=" + JSON.stringify(RLS) + ";",
    "function mockClient(tables:any, rlsUser:any){ return { from(table:string){ const f:any[]=[]; let lim:any=null; const b:any={ select(){return b;}, eq(k:string,v:any){f.push([k,v]);return b;}, limit(n:number){lim=n;return b;}, then(res:any,rej:any){",
    "  if(!(table in tables)) return Promise.resolve({data:null,error:{code:'PGRST205',message:'Could not find the table'}}).then(res,rej);",
    "  let rows=tables[table].filter((r:any)=>f.every(([k,v]:any)=>r[k]===v)); if(RLS.includes(table)&&rlsUser) rows=rows.filter((r:any)=>r.user_id===rlsUser); if(lim) rows=rows.slice(0,lim);",
    "  return Promise.resolve({data:rows,error:null}).then(res,rej); } }; return b; } }; }",
    "const getUser = async (h:any) => h === 'Bearer user-a' ? { id: UA } : h === 'Bearer user-b' ? { id: UB } : null;",
    "const reasoningHandler = async ({route,user}:any) => ({ data: { route, user_id: user.id } });",
    "function setDeps(user:any, tables:any, reasoning:boolean){ const c = mockClient(tables, user); (globalThis as any).__AI_LAWYER_LEGAL_RESEARCH_DEPS__ = { getUser, supabaseStore: createSupabaseStoreAdapter({ publicClient: c, authedClient: c, userId: user }), ...(reasoning ? { reasoningHandler } : {}) }; }",
    "async function call(route:string, body:any, auth:any){ const res = await handler(new Request('http://local/functions/v1/legal-research?route='+route, { method:'POST', body: JSON.stringify({ route, ...body }), headers: { 'content-type':'application/json', ...(auth?{authorization:auth}:{}) } })); const j = await res.json(); return [res.status, j.error?.code ?? j.data?.reason ?? null, j.data ?? null]; }",
  ].join("\n");
  writeFileSync(join(dir, "a.ts"), [
    "import { createSupabaseStoreAdapter } from " + JSON.stringify(adapter) + ";",
    "let handler:any;",
    "(Deno as any).serve = (h:any) => { handler = h; return { finished: Promise.resolve(), shutdown(){} }; };",
    "await import(" + JSON.stringify(idx) + ");",
    mock,
    "const out:any = {};",
    "setDeps(null, DATA, true);",
    "out.statutes = (await call('statutes', { query: '民法第184條' }, null)).slice(0,2);",
    "out.statutes_us = await call('statutes', { query: '民法第184條', jurisdiction: 'US' }, null);",
    "out.judgments = await call('judgments', { court: '最高法院' }, null);",
    "out.research = await call('research', { query: '勞動基準法' }, null);",
    "out.sentiment_400 = (await call('sentiment', { query: '0912-345-678' }, null)).slice(0,2);",
    "setDeps(null, {}, true);",
    "out.statutes_503 = (await call('statutes', { query: '民法' }, null)).slice(0,2);",
    "for (const r of " + JSON.stringify(AUTH_ROUTES) + ") {",
    "  setDeps(UA, DATA, true); out[r+'_401'] = (await call(r, { case_id: CA }, null))[0];",
    "  setDeps(UB, DATA, true); out[r+'_403'] = (await call(r, { case_id: CA }, 'Bearer user-b'))[0];",
    "  setDeps(UA, {}, true); out[r+'_503'] = (await call(r, { case_id: CA }, 'Bearer user-a')).slice(0,2);",
    "  setDeps(UA, DATA, false); out[r+'_501'] = (await call(r, { case_id: CA }, 'Bearer user-a'))[0];",
    "  setDeps(UA, DATA, true); out[r+'_200'] = (await call(r, { case_id: CA }, 'Bearer user-a')).slice(0,1);",
    "}",
    "(globalThis as any).__AI_LAWYER_LEGAL_RESEARCH_DEPS__ = undefined;",
    legacyLoop,
    "console.log('RESULT ' + JSON.stringify({ out, legacy }));",
  ].join("\n"));
  const ra = spawnSync(DENO, ["run", "--allow-all", "--node-modules-dir=none", "--no-lock", join(dir, "a.ts")], { encoding: "utf8", cwd: dir });
  const la = (ra.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(la, ra.stderr);
  const A = JSON.parse(la.slice(7));
  assert.deepEqual(A.out.statutes, [200, null]);
  assert.equal(A.out.statutes_us[0], 200);
  assert.equal(A.out.statutes_us[2].reason, "JURISDICTION_NOT_INDEXED");
  assert.deepEqual(A.out.statutes_us[2].items, []);
  assert.equal(A.out.judgments[0], 200);
  assert.equal(A.out.judgments[2].judicial_source_status, "BLOCKED");
  assert.equal(A.out.research[0], 200);
  assert.deepEqual(A.out.sentiment_400, [400, "CONFIDENTIAL_IN_PUBLIC_SEARCH"]);
  assert.deepEqual(A.out.statutes_503, [503, "SCHEMA_NOT_READY"]);
  for (const r of AUTH_ROUTES) {
    assert.equal(A.out[r + "_401"], 401, r);
    assert.equal(A.out[r + "_403"], 403, r);
    assert.deepEqual(A.out[r + "_503"], [503, "SCHEMA_NOT_READY"], r);
    assert.equal(A.out[r + "_501"], 501, r);
    assert.deepEqual(A.out[r + "_200"], [200], r);
  }

  const v29 = join(HERE, "../../../../data/ai-lawyer/edge-function-backups/legal-research-v29/index.ts");
  writeFileSync(join(dir, "b.ts"), [
    "let handler:any;",
    "(Deno as any).serve = (h:any) => { handler = h; return { finished: Promise.resolve(), shutdown(){} }; };",
    "await import(" + JSON.stringify(v29) + ");",
    legacyLoop,
    "console.log('RESULT ' + JSON.stringify(legacy));",
  ].join("\n"));
  const rb = spawnSync(DENO, ["run", "--allow-all", "--node-modules-dir=none", "--no-lock", join(dir, "b.ts")], { encoding: "utf8", cwd: dir });
  const lb = (rb.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(lb, rb.stderr);
  assert.deepEqual(A.legacy, JSON.parse(lb.slice(7)));
});
