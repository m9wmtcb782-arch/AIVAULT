// AIVAULT AI LAWYER — Bot 02 Wave 7：Supabase 用戶端轉接器草稿（Mock Supabase Client，不連網）
import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseStoreAdapter, mapSupabaseError } from "../edge-functions-draft/legal-research/supabase-store-adapter.mjs";

const UA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "11111111-1111-4111-8111-111111111111";
const CB = "22222222-2222-4222-8222-222222222222";

/** Mock：模擬 PostgREST 查詢建構器；rlsUser 代表 JWT 對應的使用者，RLS 只回傳本人資料列 */
function mockClient({ tables = {}, errors = {}, rlsUser = null, rlsTables = [], role = null } = {}) {
  const calls = [];
  return {
    calls,
    role,
    from(table) {
      const filters = [];
      let lim = null;
      const b = {
        select() { return b; },
        eq(k, v) { filters.push([k, v]); return b; },
        limit(n) { lim = n; return b; },
        then(resolve, reject) {
          calls.push({ table, filters: [...filters] });
          if (errors[table]) return Promise.resolve({ data: null, error: errors[table] }).then(resolve, reject);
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

const DATA = {
  ai_lawyer_statutes: [{ id: "B0000001", statute_code: "B0000001", title: "民法", jurisdiction_code: "TW" }],
  ai_lawyer_statute_versions: [{ id: "v1", statute_id: "B0000001", version_label: "v", is_current: true }],
  ai_lawyer_statute_articles: [{ id: "a1", statute_id: "B0000001", version_id: "v1", entry_type: "article", article_key: "184", content: "因故意或過失，不法侵害他人之權利者，負損害賠償責任。" }],
  ai_lawyer_legal_records: [
    { record_id: "s1", jurisdiction: "TW", document_type: "statute", title: "民法", statute_title: "民法", verification_status: "PENDING" },
    { record_id: "j1", jurisdiction: "TW", document_type: "judgment", title: "測試裁判", citation: "110年度台上字第123號", parsed: { court_name: "最高法院", case_no: "110年度台上字第123號" }, verification_status: "PENDING" },
  ],
  ai_lawyer_news_items: [
    { id: "n1", title: "勞動基準法修法新聞", summary: "摘要", full_text: "不應輸出的全文", full_text_allowed: true, verification_status: "CONFIRMED" },
    { id: "n2", title: "其他新聞", summary: "摘要", full_text_allowed: false, verification_status: "REQUIRES REVIEW" },
  ],
  ai_lawyer_cases: [{ id: CA, user_id: UA }, { id: CB, user_id: UB }],
  ai_lawyer_case_facts: [{ id: "f1", case_id: CA, user_id: UA, fact_text: "借款 十萬" }, { id: "f2", case_id: CB, user_id: UB, fact_text: "借款 秘密" }, { id: "f3", case_id: CA, user_id: UA, fact_text: "其他" }],
  ai_lawyer_case_evidence: [{ id: "e1", case_id: CA, user_id: UA, file_name: "借款收據.jpg", evidence_tier: "OCR_RESULT" }, { id: "e2", case_id: CB, user_id: UB, file_name: "借款.jpg", evidence_tier: "DISPLAY_IMAGE" }],
  ai_lawyer_case_debate_rounds: [{ id: "d1", case_id: CA, user_id: UA, round: 1, name: "正方主張", output: { t: "借款" } }],
  ai_lawyer_case_citation_audits: [{ id: "c1", case_id: CA, user_id: UA, citation_text: "民法第474條 借款", verification_status: "NOT VERIFIED" }],
  ai_lawyer_reasoning_audit_snapshots: [{ id: "r1", case_id: CA, user_id: UA, snapshot_payload: { note: "借款 快照" }, snapshot_sha256: "0".repeat(64) }],
};
const RLS = ["ai_lawyer_cases", "ai_lawyer_case_facts", "ai_lawyer_case_evidence", "ai_lawyer_case_debate_rounds", "ai_lawyer_case_citation_audits", "ai_lawyer_reasoning_audit_snapshots"];

const pub = () => mockClient({ tables: DATA });
const authed = (u) => mockClient({ tables: DATA, rlsUser: u, rlsTables: RLS });

test("公開層：法規搜尋、裁判搜尋、引用驗證", async () => {
  const a = createSupabaseStoreAdapter({ publicClient: pub() });
  const s = await a.searchStatutes("民法第184條");
  assert.equal(s.status, 200);
  assert.equal(s.data.total, 1);
  const us = await a.searchStatutes("民法第184條", { jurisdiction: "US" });
  assert.equal(us.data.reason, "JURISDICTION_NOT_INDEXED");
  assert.deepEqual(us.data.results, []);
  const j = await a.searchJudgments({ court: "最高法院" });
  assert.equal(j.data.total, 1);
  assert.equal(j.data.judicial_source_status, "BLOCKED");
  const ju = await a.searchJudgments({ jurisdiction: "JP" });
  assert.deepEqual(ju.data.items, []);
  assert.equal(ju.data.reason, "JURISDICTION_NOT_INDEXED");
  const v = await a.verifyCitation("民法第184條", { jurisdiction: "EU" });
  assert.equal(v.data.reason, "JURISDICTION_NOT_INDEXED");
});

test("第二層：機密查詢 400；輸出 full_text_allowed=false、不得 CONFIRMED、不含全文", async () => {
  const a = createSupabaseStoreAdapter({ publicClient: pub() });
  const bad = await a.searchLayer2("被告 王小明 A123456789");
  assert.equal(bad.status, 400);
  assert.equal(bad.error.code, "CONFIDENTIAL_IN_PUBLIC_SEARCH");
  const r = await a.searchLayer2("勞動基準法");
  assert.equal(r.status, 200);
  assert.equal(r.data.total, 1);
  assert.equal(r.data.items[0].full_text_allowed, false);
  assert.equal(r.data.items[0].verification_status, "NOT VERIFIED");
  assert.equal("full_text" in r.data.items[0], false);
});

test("第三層：以 authedClient 限定 (user_id, case_id)；跨使用者 403、0 洩漏", async () => {
  const ac = authed(UA);
  const a = createSupabaseStoreAdapter({ publicClient: pub(), authedClient: ac, userId: UA });
  const r = await a.searchCaseMemory(CA, "借款");
  assert.equal(r.status, 200);
  assert.equal(r.data.total, 5);
  assert.ok(r.data.results.every((x) => x.user_id === UA && x.case_id === CA));
  assert.equal(r.data.results.find((x) => x.kind === "evidence").unconfirmed_ocr, true);
  assert.ok(ac.calls.filter((c) => RLS.includes(c.table)).every((c) => c.table === "ai_lawyer_cases" || c.filters.some(([k, v]) => k === "user_id" && v === UA)), "每個查詢都帶 user_id 條件");
  const cross = await a.searchCaseMemory(CB, "");
  assert.equal(cross.status, 403);
  assert.equal(cross.error.code, "CASE_NOT_FOUND_OR_FORBIDDEN");
  const bAsA = createSupabaseStoreAdapter({ publicClient: pub(), authedClient: authed(UB), userId: UA });
  const rlsBlocked = await bAsA.searchCaseMemory(CA, "");
  assert.equal(rlsBlocked.status, 403, "RLS 讓非本人看不到案件");
  const noAuth = await createSupabaseStoreAdapter({ publicClient: pub() }).searchCaseMemory(CA, "");
  assert.equal(noAuth.status, 401);
  const ev = await a.listEvidence(CA);
  assert.deepEqual(ev.data.map((e) => e.id), ["e1"]);
});

test("service_role 一律拒絕：SERVICE_ROLE_BYPASS_FORBIDDEN", () => {
  for (const o of [{ serviceRoleKey: "x" }, { service_role_key: "x" }, { useServiceRole: true }, { bypassRls: true }, { role: "service_role" }]) {
    assert.throws(() => createSupabaseStoreAdapter({ publicClient: pub(), ...o }), (e) => e.code === "SERVICE_ROLE_BYPASS_FORBIDDEN");
  }
  assert.throws(() => createSupabaseStoreAdapter({ authedClient: { ...authed(UA), role: "service_role" }, userId: UA }), (e) => e.code === "SERVICE_ROLE_BYPASS_FORBIDDEN");
  const payload = Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url");
  const fakeJwt = ["e30", payload, "sig"].join(".");
  assert.throws(() => createSupabaseStoreAdapter({ authedClient: { ...authed(UA), supabaseKey: fakeJwt }, userId: UA }), (e) => e.code === "SERVICE_ROLE_BYPASS_FORBIDDEN");
  assert.throws(() => createSupabaseStoreAdapter({ authedClient: { ...authed(UA), supabaseKey: "sb_secret_placeholder" }, userId: UA }), (e) => e.code === "SERVICE_ROLE_BYPASS_FORBIDDEN");
});

test("資料表不存在 → 503 SCHEMA_NOT_READY（42P01、PGRST205、relation does not exist）", async () => {
  for (const err of [{ code: "42P01", message: "x" }, { code: "PGRST205", message: "x" }, { message: 'relation "public.ai_lawyer_statutes" does not exist' }]) {
    assert.deepEqual(mapSupabaseError(err).status, 503);
    assert.equal(mapSupabaseError(err).code, "SCHEMA_NOT_READY");
  }
  const a = createSupabaseStoreAdapter({ publicClient: mockClient({ tables: {} }) });
  for (const call of [() => a.searchStatutes("民法"), () => a.searchJudgments({}), () => a.searchLayer2("新聞"), () => a.verifyCitation("民法")]) {
    const r = await call();
    assert.equal(r.status, 503);
    assert.equal(r.error.code, "SCHEMA_NOT_READY");
  }
  const c = createSupabaseStoreAdapter({ authedClient: mockClient({ tables: { ai_lawyer_cases: DATA.ai_lawyer_cases }, rlsUser: UA, rlsTables: RLS }), userId: UA });
  const m = await c.searchCaseMemory(CA, "");
  assert.equal(m.status, 503);
  assert.equal(m.error.code, "SCHEMA_NOT_READY");
  const denied = createSupabaseStoreAdapter({ publicClient: mockClient({ tables: {}, errors: {} }) });
  assert.equal(mapSupabaseError({ code: "42501", message: "permission denied" }).status, 403);
  assert.ok(denied);
});

test("草稿未內含任何金鑰、URL 或 JWT", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../edge-functions-draft/legal-research/supabase-store-adapter.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /https?:\/\/[a-z0-9.-]*supabase/i);
  assert.doesNotMatch(src, /eyJ[A-Za-z0-9_-]{10,}/);
  assert.doesNotMatch(src, /sb_secret_[A-Za-z0-9]/);
  assert.equal(createSupabaseStoreAdapter({}).deployed, false);
});
