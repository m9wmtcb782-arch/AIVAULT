// AIVAULT AI LAWYER — Bot 02 Wave 14：費用條文 SSOT 5 → 7 條 + 上游連線失敗統一回 503 UPSTREAM_UNAVAILABLE
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyFeeStatutesSnapshot, extractFeeStatutesSnapshot } from "../ingest/fee-statutes-snapshot.mjs";
import { loadChLawFile } from "../ingestion/batch-ingest-plan-generator.mjs";
import { dispatchLegalRoute } from "../edge-functions-draft/legal-research/route-handler.mjs";
import { createSupabaseStoreAdapter, isUpstreamUnavailableError } from "../edge-functions-draft/legal-research/supabase-store-adapter.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "../../../..");
const SNAP = join(REPO, "data/ai-lawyer/verified-fee-statutes-snapshot.json");
const CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const DENO = process.env.DENO_BIN ?? "/home/box/.deno/bin/deno";
const PUBLIC = ["statutes", "judgments", "research", "sentiment"];
const AUTH = ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "voice-session"];
const UA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

test("費用條文 SSOT：擴充為 7 條，新增民事訴訟法第 77-14 條與強制執行法第 28-3 條（逐字）", { skip: !fs.existsSync(CHLAW) && "ChLaw.json 不在本機" }, () => {
  const snap = JSON.parse(fs.readFileSync(SNAP, "utf8"));
  const src = loadChLawFile(CHLAW);
  const v = verifyFeeStatutesSnapshot(snap, src.json);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  assert.equal(v.computed_snapshot_sha256, snap.snapshot_sha256);
  assert.equal(snap.articles.length, 7);
  assert.deepEqual(snap.articles.slice(0, 5).map((a) => a.LawName + " " + a.article_key), ["民事訴訟法 77-13", "民事訴訟法 77-16", "民事訴訟法 77-19", "民事訴訟法 77-20", "強制執行法 28-2"]);
  const a = snap.articles[5];
  const b = snap.articles[6];
  assert.equal(a.LawName + " " + a.article_key, "民事訴訟法 77-14");
  assert.equal(a.pcode, "B0010001");
  assert.equal(a.LawModifiedDate, "20231129");
  assert.equal(a.article_content, "非因財產權而起訴者，徵收裁判費新臺幣三千元。\n於非財產權上之訴，並為財產權上之請求者，其裁判費分別徵收之。");
  assert.equal(a.content_sha256, "373fffbb881556b566648d08c45edba66f4c858f630c3109486dd5ff0217d9e1");
  assert.equal(b.LawName + " " + b.article_key, "強制執行法 28-3");
  assert.equal(b.pcode, "B0010004");
  assert.equal(b.LawModifiedDate, "20190529");
  assert.equal(b.article_content, "債權人聲請執行，依第二十七條第二項逕行發給憑證者，徵收執行費新臺幣一千元。但依前條第一項規定計算應徵收之執行費低於新臺幣一千元者，依該規定計算徵收之。\n債權人依前項憑證聲請執行，而依第二十七條第二項逕行發給憑證者，免徵執行費。\n債權人依前二項憑證聲請強制執行債務人財產者，應補徵收按前條第一項規定計算執行費之差額。");
  assert.equal(b.content_sha256, "8b46ece84a07028ef483b25b009ee73babfd919c075d800ecb4f57aee6f95245");
  // 誠實核對：非財產案件執行費在第 28-2 條第 3 項，不在第 28-3 條
  const a282 = snap.articles[4];
  assert.ok(a282.article_content.includes("執行非財產案件，徵收執行費新臺幣三千元。"));
  assert.ok(!b.article_content.includes("非財產"));
  assert.equal(snap.verification_status, "NOT VERIFIED");
  for (const x of snap.articles) { assert.ok(x.article_content.trim()); assert.equal(x.verification_status, "NOT VERIFIED"); }
  for (const x of snap.articles) {
    const law = src.json.Laws.find((l) => l.LawName === x.LawName);
    const raw = law.LawArticles.find((y) => y.ArticleType === "A" && String(y.ArticleNo).replace(/\s+/g, "") === "第" + x.article_key + "條");
    assert.equal(raw.ArticleContent.replace(/\r\n/g, "\n"), x.article_content);
  }
  assert.deepEqual(extractFeeStatutesSnapshot(src.json, { source_file_sha256: src.sha256 }), snap, "重新擷取一致");
  assert.ok(fs.statSync(SNAP).size < 20000);
  const mut = (fn) => { const c = JSON.parse(JSON.stringify(snap)); fn(c); return verifyFeeStatutesSnapshot(c, src.json); };
  assert.equal(mut((c) => { c.articles[5].article_content += "。"; }).valid, false);
  assert.equal(mut((c) => { c.articles[6].content_sha256 = "0".repeat(64); }).valid, false);
  assert.equal(mut((c) => { c.articles[6].pcode = "X"; }).valid, false);
  assert.equal(mut((c) => { c.snapshot_sha256 = "f".repeat(64); }).valid, false);
});

const FAKE_URL = "https://fake-upstream.example.supabase.co";
const FAKE_KEY = "anon-placeholder-key-value";
const FAILURES = {
  type_error_sending_request: () => new TypeError("error sending request for url (" + FAKE_URL + "/rest/v1/ai_lawyer_statutes?apikey=" + FAKE_KEY + ")"),
  econnrefused: () => Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:54321"), { code: "ECONNREFUSED" }),
  fetch_error: () => Object.assign(new Error("FetchError: request to " + FAKE_URL + " failed"), { name: "FetchError" }),
  dns: () => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("getaddrinfo ENOTFOUND fake-upstream.example.supabase.co"), { code: "ENOTFOUND" }) }),
  net_permission: () => new Error('Requires net access to "fake-upstream.example.supabase.co:443"'),
};

function clientThat(mode, failure) {
  const b = {};
  for (const m of ["select", "eq", "ilike", "or", "order", "limit", "in", "gte", "lte", "textSearch", "neq", "is", "filter"]) b[m] = () => b;
  b.then = (res, rej) => mode === "throw" ? Promise.reject(failure()).then(res, rej) : Promise.resolve({ data: null, error: Object.assign(failure(), { message: failure().message }) }).then(res, rej);
  return { from() { return b; }, rpc() { return b; } };
}

test("上游連線失敗：4 條公開路由與 7 條需登入路由（帶 JWT）皆回 503 UPSTREAM_UNAVAILABLE，且不洩漏 URL、金鑰或堆疊", async () => {
  for (const [fname, failure] of Object.entries(FAILURES)) {
    assert.equal(isUpstreamUnavailableError(failure()), true, fname);
    for (const mode of ["throw", "return_error"]) {
      const c = clientThat(mode, failure);
      const store = createSupabaseStoreAdapter({ publicClient: c, authedClient: c, userId: UA });
      const deps = { supabaseStore: store, getUser: async (h) => (h ? { id: UA } : null), reasoningHandler: async () => ({ data: {} }) };
      for (const route of [...PUBLIC, ...AUTH]) {
        const r = await dispatchLegalRoute({ method: "POST", url: "http://local/?route=" + route, body: { route, query: "民法" }, authHeader: "Bearer caller" }, deps);
        assert.equal(r.status, 503, fname + "/" + mode + "/" + route + " " + JSON.stringify(r.body.error));
        assert.equal(r.body.error.code, "UPSTREAM_UNAVAILABLE", fname + "/" + mode + "/" + route);
        const text = JSON.stringify(r.body);
        for (const leak of ["fake-upstream", "supabase.co", FAKE_KEY, "ECONNREFUSED", "127.0.0.1", "apikey", "stack"]) assert.ok(!text.includes(leak), route + " 洩漏 " + leak);
      }
      for (const route of AUTH) {
        const r = await dispatchLegalRoute({ method: "POST", url: "http://local/?route=" + route, body: { route }, authHeader: null }, deps);
        assert.equal(r.status, 401, route + " 未登入仍先回 401");
      }
    }
  }
  assert.equal(isUpstreamUnavailableError({ code: "PGRST205", message: "Could not find the table" }), false);
  assert.equal(isUpstreamUnavailableError(new Error("something else")), false);
});

test("上游驗證 JWT 時連線失敗：帶 token 回 503 UPSTREAM_UNAVAILABLE；未帶 token 回 401", async () => {
  const c = clientThat("throw", FAILURES.econnrefused);
  const store = createSupabaseStoreAdapter({ publicClient: c, authedClient: c, getUserId: async () => ({ upstream_unavailable: true }) });
  for (const route of AUTH) {
    const deps = { supabaseStore: store, getUser: async (h) => (h ? { upstream_unavailable: true } : null), reasoningHandler: async () => ({ data: {} }) };
    const r = await dispatchLegalRoute({ method: "POST", url: "http://local/?route=" + route, body: { route }, authHeader: "Bearer caller" }, deps);
    assert.equal(r.status, 503, route);
    assert.equal(r.body.error.code, "UPSTREAM_UNAVAILABLE", route);
    const u = await dispatchLegalRoute({ method: "POST", url: "http://local/?route=" + route, body: { route }, authHeader: null }, deps);
    assert.equal(u.status, 401, route);
  }
});

test("Deno：假的無法連線 SUPABASE_URL，11 條路由回 503 UPSTREAM_UNAVAILABLE（不再是 500），未登入 401，零洩漏", { skip: !fs.existsSync(DENO) && "Deno 不可用" }, () => {
  const r = spawnSync(DENO, ["run", "--allow-env", "--allow-read", "--node-modules-dir=none", "--no-lock", join(HERE, "wave14-upstream-harness.ts.txt"), join(REPO, "modules/ai-lawyer/data/edge-functions-draft/legal-research/index.ts")], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "anon-placeholder" }, timeout: 180000 });
  const line = (r.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(line, r.stderr);
  const o = JSON.parse(line.slice(7));
  assert.equal(o.bootError, null);
  for (const route of PUBLIC) { assert.equal(o.results[route].status, 503, route); assert.equal(o.results[route].code, "UPSTREAM_UNAVAILABLE", route); }
  for (const route of AUTH) {
    assert.equal(o.results[route + "_with_token"].status, 503, route);
    assert.equal(o.results[route + "_with_token"].code, "UPSTREAM_UNAVAILABLE", route);
    assert.equal(o.results[route + "_no_token"].status, 401, route);
  }
  for (const v of Object.values(o.results)) for (const leak of ["example.supabase.co", "anon-placeholder", "caller-token-placeholder"]) assert.ok(!String(v.body ?? "").includes(leak), "洩漏 " + leak);
});
