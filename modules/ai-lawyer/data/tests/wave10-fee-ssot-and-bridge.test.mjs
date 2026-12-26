// AIVAULT AI LAWYER — Bot 02 Wave 10：費用條文 SSOT 驗證 + Bot 03 reasoning bridge 反向整合（Deno，唯讀 git archive）
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyFeeStatutesSnapshot, extractFeeStatutesSnapshot } from "../ingest/fee-statutes-snapshot.mjs";
import { loadChLawFile } from "../ingestion/batch-ingest-plan-generator.mjs";
import { dispatchLegalRoute } from "../edge-functions-draft/legal-research/route-handler.mjs";
import { createSupabaseStoreAdapter } from "../edge-functions-draft/legal-research/supabase-store-adapter.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "../../../..");
const SNAP = join(REPO, "data/ai-lawyer/verified-fee-statutes-snapshot.json");
const CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";

test("費用條文 SSOT：5 條條文的 pcode、修改日期、逐字內容與 SHA-256", () => {
  const snap = JSON.parse(fs.readFileSync(SNAP, "utf8"));
  const src = fs.existsSync(CHLAW) ? loadChLawFile(CHLAW) : null;
  const v = verifyFeeStatutesSnapshot(snap, src ? src.json : null);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  assert.equal(v.computed_snapshot_sha256, snap.snapshot_sha256);
  assert.equal(snap.articles.length, 7); // Wave 14：5 → 7 條
  assert.deepEqual(snap.articles.map((a) => a.LawName + " " + a.article_key), ["民事訴訟法 77-13", "民事訴訟法 77-16", "民事訴訟法 77-19", "民事訴訟法 77-20", "強制執行法 28-2", "民事訴訟法 77-14", "強制執行法 28-3"]);
  assert.deepEqual(snap.articles.map((a) => a.pcode), ["B0010001", "B0010001", "B0010001", "B0010001", "B0010004", "B0010001", "B0010004"]);
  assert.deepEqual(snap.articles.map((a) => a.LawModifiedDate), ["20231129", "20231129", "20231129", "20231129", "20190529", "20231129", "20190529"]);
  for (const a of snap.articles) assert.ok(a.article_content.trim().length > 0);
  if (src) {
    assert.equal(v.source_cross_checked, true);
    assert.equal(snap.source.source_file_sha256, src.sha256);
    const again = extractFeeStatutesSnapshot(src.json, { source_file_sha256: src.sha256 });
    assert.equal(again.snapshot_sha256, snap.snapshot_sha256, "重新擷取結果一致");
  }
  const tampered = JSON.parse(JSON.stringify(snap));
  tampered.articles[3].article_content += "。";
  assert.equal(verifyFeeStatutesSnapshot(tampered).valid, false, "竄改條文會被偵測");
  assert.ok(fs.statSync(SNAP).size < 20000, "只保存精簡 7 條 SSOT");
  const art = snap.articles[3].article_content;
  for (const s of ["未滿新臺幣十萬元者，免徵聲請費", "十萬元以上，未滿一百萬元者，徵收一千元", "一百萬元以上，未滿五百萬元者，徵收二千元", "五百萬元以上，未滿一千萬元者，徵收三千元", "一千萬元以上者，徵收五千元"]) assert.ok(art.includes(s), s);
});

const UA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "11111111-1111-4111-8111-111111111111";
const CB = "22222222-2222-4222-8222-222222222222";
const RLS = ["ai_lawyer_cases", "ai_lawyer_case_facts", "ai_lawyer_case_evidence", "ai_lawyer_case_debate_rounds", "ai_lawyer_case_citation_audits", "ai_lawyer_reasoning_audit_snapshots"];
const DATA = {
  ai_lawyer_cases: [{ id: CA, user_id: UA }, { id: CB, user_id: UB }],
  ai_lawyer_case_facts: [{ id: "f1", case_id: CA, user_id: UA, fact_text: "A 的秘密事實" }],
  ai_lawyer_case_evidence: [], ai_lawyer_case_debate_rounds: [], ai_lawyer_case_citation_audits: [], ai_lawyer_reasoning_audit_snapshots: [],
};
function mockClient(tables, rlsUser) {
  return { from(table) { const f = []; const b = { select() { return b; }, eq(k, v) { f.push([k, v]); return b; }, limit() { return b; }, then(res, rej) {
    if (!(table in tables)) return Promise.resolve({ data: null, error: { code: "PGRST205", message: "Could not find the table" } }).then(res, rej);
    let rows = tables[table].filter((r) => f.every(([k, v]) => r[k] === v));
    if (RLS.includes(table) && rlsUser) rows = rows.filter((r) => r.user_id === rlsUser);
    return Promise.resolve({ data: rows, error: null }).then(res, rej); } }; return b; } };
}
const AUTH = ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "voice-session"];
const getUser = async (h) => (h === "Bearer user-a" ? { id: UA } : h === "Bearer user-b" ? { id: UB } : null);

test("安全邊界：偽造 body.user_id → 403；跨使用者案件 → 403；reasoningHandler 只收到已驗證 JWT 使用者", async () => {
  const seen = [];
  const reasoningHandler = async (ctx) => { seen.push({ user: ctx.user.id, body_user_id: ctx.body.user_id ?? null }); return { data: { user_id: ctx.user.id } }; };
  const mk = (u) => { const c = mockClient(DATA, u); return { getUser, supabaseStore: createSupabaseStoreAdapter({ publicClient: c, authedClient: c, userId: u }), reasoningHandler }; };
  const post = (route, body, auth) => ({ method: "POST", url: "http://local/?route=" + route, body: { route, ...body }, authHeader: auth });
  for (const route of AUTH) {
    assert.equal((await dispatchLegalRoute(post(route, { case_id: CA, user_id: UB }, "Bearer user-a"), mk(UA))).status, 403, route + " forged");
    assert.equal((await dispatchLegalRoute(post(route, { case_id: CA, user_id: UB }, "Bearer user-a"), mk(UA))).body.error.code, "FORBIDDEN_CASE_ACCESS", route);
    const cross = await dispatchLegalRoute(post(route, { case_id: CB }, "Bearer user-a"), mk(UA));
    assert.equal(cross.status, 403, route + " cross");
    assert.ok(!JSON.stringify(cross.body).includes("秘密"), route + " 不洩漏");
    assert.equal((await dispatchLegalRoute(post(route, { case_id: CA }, null), mk(UA))).status, 401, route + " unauth");
    const ok = await dispatchLegalRoute(post(route, { case_id: CA, user_id: UA }, "Bearer user-a"), mk(UA));
    assert.equal(ok.status, 200, route + " own");
    assert.equal(ok.body.data.user_id, UA);
  }
  assert.equal(seen.length, AUTH.length, "偽造／越權請求不會呼叫 reasoningHandler");
  assert.ok(seen.every((s) => s.user === UA && (s.body_user_id === null || s.body_user_id === UA)));
});

const DENO = process.env.DENO_BIN ?? "/home/box/.deno/bin/deno";
test("Deno：Bot 03 createEdgeFunctionReasoningHandler 注入 legal-research 草稿，11 條路由與安全邊界", { skip: !existsSync(DENO) && "Deno 不可用" }, () => {
  const fetched = spawnSync("git", ["-C", REPO, "rev-parse", "--verify", "origin/feat/ai-lawyer-bot03-reasoning"], { encoding: "utf8" });
  if (fetched.status !== 0) return;
  const dir = mkdtempSync(join(tmpdir(), "bot03-wave13-check-"));
  try {
    const ar = spawnSync("bash", ["-c", "git -C " + JSON.stringify(REPO) + " archive origin/feat/ai-lawyer-bot03-reasoning modules/ai-lawyer | tar -x -C " + JSON.stringify(dir)], { encoding: "utf8" });
    assert.equal(ar.status, 0, ar.stderr);
    const h = join(dir, "h.ts");
    writeFileSync(h, fs.readFileSync(join(HERE, "wave10-bridge-harness.ts.txt"), "utf8"));
    const r = spawnSync(DENO, ["run", "--allow-all", "--node-modules-dir=none", "--no-lock", h, dir], { encoding: "utf8", cwd: dir });
    const line = (r.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
    assert.ok(line, r.stderr);
    const o = JSON.parse(line.slice(7));
    for (const route of [...AUTH, "research", "statutes", "judgments", "sentiment"]) assert.equal(o["route_" + route].status, 200, route + " " + JSON.stringify(o["route_" + route]));
    for (const route of AUTH) {
      assert.equal(o[route + "_401"], 401, route);
      assert.equal(o[route + "_forged"][0], 403, route);
      assert.equal(o[route + "_forged"][1], "FORBIDDEN_CASE_ACCESS", route);
      assert.equal(o[route + "_crossuser"][0], 403, route);
      assert.equal(o[route + "_crossuser"][2], false, route + " 不洩漏");
      assert.deepEqual(o[route + "_503"], [503, "SCHEMA_NOT_READY"], route);
    }
    for (const route of ["research", "statutes", "judgments", "sentiment"]) assert.deepEqual(o[route + "_503"], [503, "SCHEMA_NOT_READY"], route);
    for (const route of ["research", "sentiment"]) assert.deepEqual(o[route + "_400"], [400, "CONFIDENTIAL_IN_PUBLIC_SEARCH"], route);
    assert.ok(o.seen.length >= AUTH.length);
    assert.ok(o.seen.every((s) => s.ctx_user === UA && s.bridge_user === UA), "JWT 使用者優先");
    const v29dir = mkdtempSync(join(tmpdir(), "w10-v29-"));
    const v29 = join(REPO, "data/ai-lawyer/edge-function-backups/legal-research-v29/index.ts");
    writeFileSync(join(v29dir, "b.ts"), ["let handler:any;", "(Deno as any).serve = (h:any) => { handler = h; return { finished: Promise.resolve(), shutdown(){} }; };", "await import(" + JSON.stringify(v29) + ");", o.legacy_loop, "console.log('RESULT ' + JSON.stringify(legacy));"].join("\n"));
    const rb = spawnSync(DENO, ["run", "--allow-all", "--node-modules-dir=none", "--no-lock", join(v29dir, "b.ts")], { encoding: "utf8", cwd: v29dir });
    const lb = (rb.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
    assert.ok(lb, rb.stderr);
    assert.deepEqual(o.legacy, JSON.parse(lb.slice(7)), "無 route 的舊請求與 v29 相同");
    rmSync(v29dir, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
