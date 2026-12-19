// AIVAULT AI LAWYER — Bot 02 Wave 5：第二層公開新聞／輿情安全中繼資料儲存測試
import test from "node:test";
import assert from "node:assert/strict";
import { assertSafePublicQuery, packageLayer2Record, createPublicResearchStore } from "../live-research/public-research-store.mjs";
import { STANDARD_COLUMNS } from "../core/versioning-core.mjs";

// 以下皆為合成測試資料，不是真實個人資料
const META = { source_url: "https://example.gov.tw/news/1", title: "測試公告標題", published_at: "2026-01-02", retrieved_at: "2026-12-19T12:00:00Z", summary: "測試摘要", document_type: "announcement" };

function cats(q, o = {}) {
  const r = assertSafePublicQuery(q, { ...o, throwOnDetect: false });
  return r.ok ? [] : r.error.categories;
}

test("機密防護：身分證字號（大小寫）", () => {
  assert.deepEqual(cats("查 A123456789 相關新聞"), ["TW_NATIONAL_ID"]);
  assert.deepEqual(cats("查 a223456789"), ["TW_NATIONAL_ID"]);
  assert.throws(() => assertSafePublicQuery("A123456789"), (e) => e.code === "CONFIDENTIAL_IN_PUBLIC_SEARCH");
});

test("機密防護：手機、市話、+886", () => {
  assert.ok(cats("0912-345-678").includes("PHONE"));
  assert.ok(cats("0912345678").includes("PHONE"));
  assert.ok(cats("02-23456789").includes("PHONE"));
  assert.ok(cats("+886 912 345 678").includes("PHONE"));
});

test("機密防護：Email、法院案號、當事人姓名", () => {
  assert.deepEqual(cats("聯絡 someone@example.com"), ["EMAIL"]);
  assert.deepEqual(cats("110年度訴字第123號 判決"), ["TW_COURT_CASE_NO"]);
  assert.deepEqual(cats("112 年度 金重訴 字 第 5 號"), ["TW_COURT_CASE_NO"]);
  assert.deepEqual(cats("車禍新聞", { confidentialNames: ["王小明"] }), []);
  assert.deepEqual(cats("王小明 車禍", { confidentialNames: ["王小明"] }), ["PARTY_NAME"]);
  assert.deepEqual(cats("李大同 合約", { partyNames: ["李大同"] }), ["PARTY_NAME"]);
  assert.deepEqual(cats("原告王○○ 請求"), ["PARTY_NAME_PATTERN"]);
  assert.deepEqual(cats("被告：陳大文 詐欺"), ["PARTY_NAME_PATTERN"]);
});

test("機密防護：錯誤不洩漏原始敏感字串；一般法律查詢通過", () => {
  const r = assertSafePublicQuery("A123456789 0912345678 someone@example.com", { throwOnDetect: false });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "CONFIDENTIAL_IN_PUBLIC_SEARCH");
  const s = JSON.stringify(r);
  for (const secret of ["A123456789", "0912345678", "someone@example.com"]) assert.ok(!s.includes(secret), secret);
  try { assertSafePublicQuery("王小明", { confidentialNames: ["王小明"] }); assert.fail(); } catch (e) { assert.ok(!JSON.stringify({ m: e.message, c: e.categories }).includes("王小明")); }
  assert.deepEqual(assertSafePublicQuery("民法第184條 侵權行為"), { ok: true, categories: [], match_counts: {} });
  assert.deepEqual(cats("勞動基準法第38條 特別休假"), []);
});

test("標準 20 欄位包裝：保留來源欄位、layer=LIVE_RESEARCH、只存中繼資料", () => {
  const r = packageLayer2Record(META);
  for (const c of STANDARD_COLUMNS) assert.ok(c in r, c);
  assert.equal(r.layer, "LIVE_RESEARCH");
  assert.equal(r.source_url, META.source_url);
  assert.equal(r.published_at, "2026-01-02");
  assert.equal(r.retrieved_at, META.retrieved_at);
  assert.match(r.content_sha256, /^[0-9a-f]{64}$/);
  assert.equal(r.license_status, "LICENSE_REVIEW_REQUIRED");
  assert.equal(r.verification_status, "NOT VERIFIED");
  assert.equal(r.full_text_allowed, false);
  assert.equal(r.metadata_only, true);
  assert.equal(r.effective_from, null);
});

test("拒絕全文欄位、CONFIRMED、非 https 來源", () => {
  assert.throws(() => packageLayer2Record({ ...META, full_text: "全文…" }), (e) => e.code === "PUBLIC_FULL_TEXT_NOT_ALLOWED");
  assert.throws(() => packageLayer2Record({ ...META, content: "全文…" }), (e) => e.code === "PUBLIC_FULL_TEXT_NOT_ALLOWED");
  assert.throws(() => packageLayer2Record({ ...META, full_text_allowed: true }), (e) => e.code === "PUBLIC_FULL_TEXT_NOT_ALLOWED");
  assert.throws(() => packageLayer2Record({ ...META, verification_status: "CONFIRMED" }), (e) => e.code === "LAYER2_CONFIRMED_NOT_ALLOWED");
  assert.throws(() => packageLayer2Record({ ...META, source_url: "http://example.gov.tw/x" }), (e) => e.code === "SOURCE_URL_HTTPS_REQUIRED");
  assert.throws(() => packageLayer2Record({ ...META, content_sha256: "0".repeat(64) }), (e) => e.code === "CONTENT_SHA256_MISMATCH");
  assert.equal(packageLayer2Record({ ...META, verification_status: "REQUIRES REVIEW" }).verification_status, "REQUIRES REVIEW");
});

test("預設離線：不呼叫注入的 fetcher；重複中繼資料 SKIPPED_DUPLICATE；不得升級 CONFIRMED", async () => {
  let calls = 0;
  const store = createPublicResearchStore({ fetcher: async () => { calls++; return []; } });
  const res = await store.search("民法 修正 新聞");
  assert.equal(res.status, "OFFLINE_NO_FETCH");
  assert.equal(res.network_calls, 0);
  assert.equal(calls, 0);
  await assert.rejects(() => store.search("A123456789"), (e) => e.code === "CONFIDENTIAL_IN_PUBLIC_SEARCH");
  const [a] = store.ingestMetadata(META);
  const [b] = store.ingestMetadata(META);
  assert.equal(a.ingestion_status, "INGESTED");
  assert.equal(b.ingestion_status, "SKIPPED_DUPLICATE");
  assert.equal(store.list().length, 1);
  assert.throws(() => store.setVerificationStatus(META.source_url, "CONFIRMED"), (e) => e.code === "LAYER2_CONFIRMED_NOT_ALLOWED");
  assert.equal(store.setVerificationStatus(META.source_url, "REQUIRES REVIEW").verification_status, "REQUIRES REVIEW");
});

test("明確啟用並注入 fetcher 時才呼叫；機密查詢在呼叫前就被擋下", async () => {
  let calls = 0;
  const store = createPublicResearchStore({ allowNetwork: true, fetcher: async () => { calls++; return [META]; } });
  await assert.rejects(() => store.search("0912345678"), (e) => e.code === "CONFIDENTIAL_IN_PUBLIC_SEARCH");
  assert.equal(calls, 0);
  const r = await store.search("民法 新聞");
  assert.equal(r.status, "FETCHED_VIA_INJECTED_FETCHER");
  assert.equal(calls, 1);
  assert.equal(store.list()[0].full_text_allowed, false);
});
