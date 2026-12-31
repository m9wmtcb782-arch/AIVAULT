import test from "node:test";
import assert from "node:assert/strict";
import { fetchAndParseOfficialLawPage } from "../backend/official-law-page-pipeline.mjs";

function response(body, {
  status = 200,
  url = "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
  contentType = "text/html; charset=utf-8",
} = {}) {
  return {
    status,
    url,
    headers: { get(name) {
      if (name.toLowerCase() === "content-type") return contentType;
      if (name.toLowerCase() === "content-length") return String(new TextEncoder().encode(body).length);
      return null;
    } },
    async text() { return body; },
  };
}

const html = `<!doctype html>
<html><head><title>官方法規頁</title></head>
<body>
<h1>法規名稱：民法</h1>
<p>公布日期：民國 18 年 05 月 23 日</p>
<p>修正日期：民國 110 年 01 月 20 日</p>
<p>法規類別：民事</p>
<p>生效狀態：現行法規</p>
<h2>第 一 編 總則</h2>
<h3>第 1 條</h3>
<p>民事，法律所未規定者，依習慣；無習慣者，依法理。</p>
<p>法規整編資料截止日：民國 115 年 12 月 24 日</p>
<footer>本網站係提供法規資訊。</footer>
</body></html>`;

test("fetches, extracts and parses an official law page with provenance", async () => {
  const result = await fetchAndParseOfficialLawPage("B0000001", {
    fetchImpl: async () => response(html),
    now: () => "2026-12-31T00:00:00.000Z",
  });
  assert.equal(result.ok, true);
  assert.equal(result.stage, "COMPLETE_WITH_LIMITATIONS");
  assert.equal(result.sourceId, "taiwan_law_portal_page");
  assert.equal(result.pcode, "B0000001");
  assert.equal(result.parsed.title, "民法");
  assert.equal(result.parsed.promulgationDate, "1929-05-23");
  assert.equal(result.parsed.amendmentDate, "2021-01-20");
  assert.equal(result.parsed.effectiveStatus, "EXPLICITLY_CURRENT");
  assert.equal(result.parsed.compilationCutoffDate, "2026-12-24");
  assert.equal(result.parsed.articles[0].number, "1");
  assert.ok(result.retrievedAt);
  assert.ok(result.limitations.length >= 3);
});

test("stops at fetch stage on non-200 official response", async () => {
  const result = await fetchAndParseOfficialLawPage("B0000001", {
    fetchImpl: async () => response("", { status: 503 }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.stage, "FETCH");
  assert.equal(result.error, "HTTP_STATUS_NOT_OK");
});

test("does not return success when extracted page has no recognizable legal fields", async () => {
  const result = await fetchAndParseOfficialLawPage("B0000001", {
    fetchImpl: async () => response("<html><body><p>maintenance page</p></body></html>"),
  });
  assert.equal(result.ok, false);
  assert.equal(result.stage, "PARSE");
  assert.equal(result.error, "OFFICIAL_PAGE_FIELDS_NOT_RECOGNIZED");
});
