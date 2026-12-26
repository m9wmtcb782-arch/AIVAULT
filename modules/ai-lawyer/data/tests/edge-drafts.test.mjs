import test from "node:test";
import assert from "node:assert/strict";
import { LEGAL_ROUTES, detectRoute, dispatchLegalRoute, extractArticleKey, inHalfOpenInterval } from "../edge-functions-draft/legal-research/route-handler.mjs";
import { detectIngestMode, handleAiLawyerIngest, sha256Hex, validateStandardRecord, STANDARD_COLUMNS } from "../edge-functions-draft/dark-star-legal-ingest/ai-lawyer-ingest-handler.mjs";

const CANONICAL = ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "research", "statutes", "judgments", "sentiment", "voice-session"];

function fakeDb(tables = {}, opts = {}) {
  const calls = [];
  return {
    calls,
    async select(table, o = {}) {
      calls.push({ table, o });
      if (opts.missing) return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public." + table + "' in the schema cache" } };
      let rows = tables[table] ?? [];
      for (const [k, v] of Object.entries(o.filters ?? {})) rows = rows.filter((r) => r[k] === v);
      for (const [k, v] of Object.entries(o.ilike ?? {})) {
        const needle = v.replace(/%/g, "").toLowerCase();
        rows = rows.filter((r) => String(r[k] ?? "").toLowerCase().includes(needle));
      }
      return { data: rows.slice(0, o.limit ?? 10), error: null };
    },
    async rpc() { return { data: [], error: null }; },
  };
}

test("11 條路由與 Bot 01 權威契約完全一致", () => {
  assert.deepEqual([...LEGAL_ROUTES], CANONICAL);
});

test("向後相容：沒有 route 參數 → legacy（v29）", () => {
  assert.equal(detectRoute("https://x/functions/v1/legal-research", { query: "民法第184條", kind: "law" }).legacy, true);
  assert.equal(detectRoute("https://x/functions/v1/legal-research", null).legacy, true);
  assert.equal(detectRoute("https://x/functions/v1/legal-research?route=", {}).legacy, true);
  assert.equal(detectRoute("https://x/?route=statutes", {}).route, "statutes");
  assert.equal(detectRoute("https://x/", { route: "/api/legal/judgments" }).route, "judgments");
});

test("條號擷取：阿拉伯數字、中文數字、之", () => {
  assert.equal(extractArticleKey("民法第184條"), "184");
  assert.equal(extractArticleKey("民法 第 184 條"), "184");
  assert.equal(extractArticleKey("民法第一百八十四條"), "184");
  assert.equal(extractArticleKey("刑法第 6-1 條"), "6-1");
  assert.equal(extractArticleKey("刑法第6條之1"), "6-1");
});

test("半開區間 [from, to)", () => {
  assert.equal(inHalfOpenInterval("2024-01-01", "2020-01-01", "2024-01-01"), false);
  assert.equal(inHalfOpenInterval("2023-12-31", "2020-01-01", "2024-01-01"), true);
  assert.equal(inHalfOpenInterval("2024-01-01", "2024-01-01", null), true);
  assert.equal(inHalfOpenInterval("2024-01-01", null, null), false);
});

test("未知 route → 400 INVALID_ROUTE；暫定 health 標示 provisional", async () => {
  const r = await dispatchLegalRoute({ method: "POST", url: "https://x/", body: { route: "health" } }, { db: fakeDb() });
  assert.equal(r.status, 400);
  assert.equal(r.body.error.code, "INVALID_ROUTE");
  assert.equal(r.body.error.provisional, true);
});

test("statutes：繁中法規＋條號查詢，回應含契約必要欄位", async () => {
  const db = fakeDb({
    ai_lawyer_statutes: [{ id: "s1", statute_code: "B0000001", title: "民法", status: "current", official_url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001" }],
    ai_lawyer_statute_articles: [
      { id: "a1", statute_id: "s1", version_id: "v1", entry_type: "article", article_key: "184", article_no_raw: "第 184 條", content: "測試", content_sha256: "a".repeat(64) },
      { id: "a2", statute_id: "s1", version_id: "v2", entry_type: "article", article_key: "184", article_no_raw: "第 184 條", content: "測試2", content_sha256: "b".repeat(64) },
    ],
    ai_lawyer_statute_versions: [
      { id: "v1", statute_id: "s1", version_label: "V1", effective_from: "2020-01-01", effective_to: "2024-01-01", content_sha256: "c".repeat(64) },
      { id: "v2", statute_id: "s1", version_label: "V2", effective_from: "2024-01-01", effective_to: null, content_sha256: "d".repeat(64) },
    ],
  });
  const r = await dispatchLegalRoute({ method: "POST", url: "https://x/", body: { route: "statutes", query: "民法第184條", as_of_date: "2024-01-01" } }, { db });
  assert.equal(r.status, 200);
  for (const k of ["ok", "route", "jurisdiction", "data", "sources", "verification_status", "execution_status", "requires_human_review", "ai_disclosure", "generated_at"]) assert.ok(k in r.body, k);
  assert.equal(r.body.data.article_key, "184");
  assert.equal(r.body.data.point_in_time.version_id, "v2");
  assert.deepEqual(r.body.data.articles.map((a) => a.id), ["a2"]);
  assert.equal(r.body.verification_status, "NOT VERIFIED");
  const g = await dispatchLegalRoute({ method: "GET", url: "https://x/?route=statutes&query=民法第一百八十四條" , body: null }, { db });
  assert.equal(g.status, 200);
  assert.equal(g.body.data.article_key, "184");
});

test("資料表未建立 → 503 SCHEMA_NOT_READY", async () => {
  for (const route of ["statutes", "judgments", "research", "sentiment"]) {
    const r = await dispatchLegalRoute({ method: "POST", url: "https://x/", body: { route, query: "測試" } }, { db: fakeDb({}, { missing: true }) });
    assert.equal(r.status, 503, route);
    assert.equal(r.body.error.code, "SCHEMA_NOT_READY");
  }
});

test("公開搜尋路由拒絕案件機密欄位", async () => {
  const r = await dispatchLegalRoute({ method: "POST", url: "https://x/", body: { route: "sentiment", query: "x", case_id: "c1" } }, { db: fakeDb() });
  assert.equal(r.status, 400);
  assert.equal(r.body.error.code, "CONFIDENTIAL_IN_PUBLIC_SEARCH");
});

test("需登入路由：未登入 401；已登入但未實作 501", async () => {
  const a = await dispatchLegalRoute({ method: "POST", url: "https://x/", body: { route: "intake" } }, { db: fakeDb() });
  assert.equal(a.status, 401);
  const b = await dispatchLegalRoute({ method: "POST", url: "https://x/", body: { route: "case-analysis" }, authHeader: "Bearer x" }, { db: fakeDb(), getUser: async () => ({ id: "u1" }) });
  assert.equal(b.status, 501);
  assert.equal(b.body.data.delegated_to, "bot03");
  const c = await dispatchLegalRoute({ method: "GET", url: "https://x/?route=intake", body: null }, { db: fakeDb() });
  assert.equal(c.status, 405);
});

test("as_of_date 格式錯誤 → 400", async () => {
  const r = await dispatchLegalRoute({ method: "POST", url: "https://x/", body: { route: "statutes", query: "民法", as_of_date: "2024/01/01" } }, { db: fakeDb() });
  assert.equal(r.status, 400);
});

// ---------------- ingest ----------------

function memDb() {
  const records = [];
  const conflicts = [];
  const failures = [];
  const batches = [];
  const news = [];
  const key = (r) => [r.source_id, r.jurisdiction, r.document_type, r.citation ?? "", r.version_label].join("|");
  return {
    records, conflicts, failures, batches, news,
    async createBatch(row) { const id = "b" + (batches.length + 1); batches.push({ id, ...row }); return { id }; },
    async finishBatch(id, patch) { Object.assign(batches.find((b) => b.id === id), patch); return {}; },
    async logFailure(row) { failures.push(row); return {}; },
    async findExisting(r) {
      return { byId: records.find((x) => x.record_id === r.record_id) ?? null, byVersion: records.find((x) => key(x) === key(r) && x.record_status !== "QUARANTINED") ?? null };
    },
    async findQuarantinedSameHash(r) { return records.some((x) => key(x) === key(r) && x.record_status === "QUARANTINED" && x.content_sha256 === r.content_sha256); },
    async insertRecord(row) { records.push({ record_status: "ACTIVE", ...row }); return {}; },
    async insertConflict(row) { conflicts.push(row); return {}; },
    async insertJudgment() { return {}; },
    async insertNews(row) { if (news.some((n) => n.source_url === row.source_url)) return { duplicate: true }; news.push(row); return {}; },
  };
}

async function rec(over = {}, text = "內容甲") {
  const sha = await sha256Hex(text);
  return {
    content_text: text,
    record: {
      record_id: over.record_id ?? "11111111-1111-5111-8111-111111111111",
      source_id: "TEST_SOURCE", jurisdiction: "TW", document_type: "statute", title: "測試標題", citation: "T1",
      source_url: "https://example.org/x", published_at: null, retrieved_at: "2026-12-19T00:00:00Z",
      effective_from: null, effective_to: null, version_label: "v1", license_status: "OPEN_LICENSE",
      verification_status: "PENDING", content_sha256: sha, ingestion_status: "PENDING", verified_at: null, verified_by: null,
      created_at: "2026-12-19T00:00:00Z", updated_at: "2026-12-19T00:00:00Z", ...over,
    },
  };
}

test("ingest：沒有 mode 或非 ai_lawyer_ mode → legacy（v30 PRC 流程）", () => {
  assert.equal(detectIngestMode({ title: "中华人民共和国宪法", content: "x" }).legacy, true);
  assert.equal(detectIngestMode({ mode: "other" }).legacy, true);
  assert.equal(detectIngestMode({ mode: "ai_lawyer_statutes_open_data" }).legacy, false);
});

test("ingest：20 欄位驗證", async () => {
  assert.equal(STANDARD_COLUMNS.length, 20);
  const ok = validateStandardRecord((await rec()).record);
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const bad = validateStandardRecord((await rec({ verification_status: "NOT_VERIFIED", source_url: "http://x" })).record);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.code === "INVALID_VERIFICATION_STATUS"));
  assert.ok(bad.errors.some((e) => e.code === "HTTPS_REQUIRED"));
});

test("ingest：非 service role → 403；未知 ai_lawyer mode → 400", async () => {
  const a = await handleAiLawyerIngest({ body: { mode: "ai_lawyer_statutes_open_data", items: [await rec()] }, isServiceRole: false }, { db: memDb() });
  assert.equal(a.status, 403);
  const b = await handleAiLawyerIngest({ body: { mode: "ai_lawyer_unknown", items: [{}] }, isServiceRole: true }, { db: memDb() });
  assert.equal(b.status, 400);
});

test("ingest：新增 → 重送同內容略過 → 同版本不同雜湊停止並隔離，原紀錄不變", async () => {
  const db = memDb();
  const item = await rec();
  const r1 = await handleAiLawyerIngest({ body: { mode: "ai_lawyer_statutes_open_data", items: [item] }, isServiceRole: true }, { db });
  assert.equal(r1.body.summary.inserted, 1);
  const snapshot = JSON.stringify(db.records[0]);
  const r2 = await handleAiLawyerIngest({ body: { mode: "ai_lawyer_statutes_open_data", items: [item] }, isServiceRole: true }, { db });
  assert.equal(r2.body.summary.skipped_duplicate, 1);
  assert.equal(db.records.length, 1);
  const tampered = await rec({ record_id: "22222222-2222-5222-8222-222222222222" }, "內容乙（竄改）");
  const r3 = await handleAiLawyerIngest({ body: { mode: "ai_lawyer_statutes_open_data", items: [tampered] }, isServiceRole: true }, { db });
  assert.equal(r3.body.summary.halted_conflict, 1);
  assert.equal(r3.body.ok, false);
  assert.equal(JSON.stringify(db.records[0]), snapshot);
  assert.equal(db.records[1].record_status, "QUARANTINED");
  assert.equal(db.records[1].verification_status, "REQUIRES REVIEW");
  assert.equal(db.conflicts.length, 1);
  assert.equal(db.failures.length, 1);
  assert.equal(db.batches.at(-1).status, "failed");
  const r4 = await handleAiLawyerIngest({ body: { mode: "ai_lawyer_statutes_open_data", items: [tampered] }, isServiceRole: true }, { db });
  assert.equal(r4.body.summary.halted_conflict, 1);
  assert.equal(db.records.length, 2, "相同衝突內容不重複隔離保存");
});

test("ingest：內容與宣稱 SHA-256 不符 → 失敗並記錄", async () => {
  const db = memDb();
  const item = await rec();
  item.content_text = "被改過的內容";
  const r = await handleAiLawyerIngest({ body: { mode: "ai_lawyer_judgments_upload", items: [item] }, isServiceRole: true }, { db });
  assert.equal(r.body.summary.failed, 1);
  assert.equal(r.body.results[0].code, "CONTENT_HASH_MISMATCH");
  assert.equal(db.failures.length, 1);
});

test("ingest：新聞 metadata；全文未授權時拒絕", async () => {
  const db = memDb();
  const r = await handleAiLawyerIngest({ body: { mode: "ai_lawyer_news_metadata", items: [
    { source_name: "測試來源", source_url: "https://example.org/n1", title: "標題" },
    { source_name: "測試來源", source_url: "https://example.org/n1", title: "標題" },
    { source_name: "測試來源", source_url: "https://example.org/n2", title: "標題2", full_text: "全文" },
  ] }, isServiceRole: true }, { db });
  assert.equal(r.body.summary.inserted, 1);
  assert.equal(r.body.summary.skipped_duplicate, 1);
  assert.equal(r.body.summary.failed, 1);
});

test("ingest：資料表未建立 → 503 SCHEMA_NOT_READY", async () => {
  const db = memDb();
  db.createBatch = async () => ({ error: { code: "42P01", message: "relation \"public.ai_lawyer_import_batches\" does not exist" } });
  const r = await handleAiLawyerIngest({ body: { mode: "ai_lawyer_statutes_open_data", items: [await rec()] }, isServiceRole: true }, { db });
  assert.equal(r.status, 503);
});
