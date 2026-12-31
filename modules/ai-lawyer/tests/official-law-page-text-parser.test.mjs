import test from "node:test";
import assert from "node:assert/strict";
import { parseOfficialLawPageText } from "../backend/official-law-page-text-parser.mjs";

const officialPageText = [
  "所有條文",
  "法規名稱：  | 【10†中央法規標準法】 【11†EN】",
  "修正日期：  | 民國 93 年 05 月 19 日",
  "法規類別：  | 行政 ＞ 院本部 ＞ 通用目",
  "第 一 章 總則",
  "【17†第 1 條】",
  "中央法規之制定、施行、適用、修正及廢止，除憲法規定外，依本法之規定。",
  "【18†第 2 條】",
  "法律得定名為法、律、條例或通則。",
  "本網站係提供法規之最新動態資訊及資料檢索。",
  "法規整編資料截止日：民國 115 年 12 月 24 日",
  "瀏覽人次總計：1,000 人",
].join("\n");

test("parses official law metadata and article text from extracted page text", () => {
  const result = parseOfficialLawPageText(officialPageText, { retrievedAt: "2026-12-31" });
  assert.equal(result.ok, true);
  assert.equal(result.sourceId, "taiwan_law_portal_page");
  assert.equal(result.title, "中央法規標準法");
  assert.equal(result.amendmentDate, "2004-05-19");
  assert.equal(result.category, "行政 ＞ 院本部 ＞ 通用目");
  assert.equal(result.compilationCutoffDate, "2026-12-24");
  assert.equal(result.retrievedAt, "2026-12-31");
  assert.equal(result.articleCount, 2);
  assert.equal(result.articles[0].number, "1");
  assert.match(result.articles[0].text, /中央法規之制定/);
});

test("does not infer repeal from the word repeal inside an article", () => {
  const result = parseOfficialLawPageText(officialPageText);
  assert.equal(result.effectiveStatus, "UNSPECIFIED_ON_PAGE");
});

test("accepts an explicit effective-status field only", () => {
  const result = parseOfficialLawPageText(officialPageText + "\n生效狀態：現行法規");
  assert.equal(result.effectiveStatus, "EXPLICITLY_CURRENT");
});

test("marks explicit not-yet-effective status without guessing an effective date", () => {
  const result = parseOfficialLawPageText(officialPageText + "\n法規狀態：部分條文尚未生效");
  assert.equal(result.effectiveStatus, "PARTIALLY_OR_NOT_YET_EFFECTIVE");
});

test("returns null for missing or malformed dates", () => {
  const result = parseOfficialLawPageText(officialPageText.replace("民國 93 年 05 月 19 日", "未知日期"));
  assert.equal(result.amendmentDate, null);
});

test("rejects empty text and unrelated text", () => {
  assert.deepEqual(parseOfficialLawPageText("  "), { ok: false, error: "EMPTY_PAGE_TEXT" });
  assert.deepEqual(parseOfficialLawPageText("這不是法規頁面"), { ok: false, error: "OFFICIAL_PAGE_FIELDS_NOT_RECOGNIZED" });
});

test("does not fabricate historical versions when the history tab is only a link", () => {
  const result = parseOfficialLawPageText(officialPageText + "\n沿革\n立法歷程(附帶決議)");
  assert.equal("history" in result, false);
  assert.equal("versions" in result, false);
});

test("parses official promulgation date and hyphenated article numbers", () => {
  const withExtraArticle = officialPageText.replace(
    "本網站係提供法規之最新動態資訊及資料檢索。",
    "第 1-1 條\n新增條文內容。\n本網站係提供法規之最新動態資訊及資料檢索。"
  );
  const result = parseOfficialLawPageText(withExtraArticle + "\n公布日期：民國 36 年 01 月 01 日");
  assert.equal(result.promulgationDate, "1947-01-01");
  assert.equal(result.articles[2].number, "1-1");
  assert.match(result.articles[2].text, /新增條文內容/);
});

test("parses the official 生效狀態 label used on current statute pages", () => {
  const result = parseOfficialLawPageText(officialPageText + "\n生效狀態：※本法規部分或全部條文尚未生效，最後生效日期：未定");
  assert.equal(result.effectiveStatus, "PARTIALLY_OR_NOT_YET_EFFECTIVE");
});
