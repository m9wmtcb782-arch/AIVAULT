import test from "node:test";
import assert from "node:assert/strict";
import { parseTaiwanOfficialDate, assessOfficialSourceFreshness } from "../backend/official-source-freshness.mjs";

test("parses ROC Chinese date to Gregorian ISO date",()=>{
  assert.equal(parseTaiwanOfficialDate("民國 115 年 10 月 22 日"),"2026-10-22");
});
test("parses ROC slash date",()=>{
  assert.equal(parseTaiwanOfficialDate("115/12/24"),"2026-12-24");
});
test("parses Gregorian date",()=>{
  assert.equal(parseTaiwanOfficialDate("2026-12-24"),"2026-12-24");
});
test("rejects impossible calendar dates",()=>{
  assert.equal(parseTaiwanOfficialDate("2026-02-30"),null);
  assert.equal(parseTaiwanOfficialDate("民國 115 年 13 月 1 日"),null);
});
test("rejects arbitrary or missing date input",()=>{
  assert.equal(parseTaiwanOfficialDate("截止日未知"),null);
  assert.equal(parseTaiwanOfficialDate(null),null);
});
test("marks recent official cutoff within configured window",()=>{
  const r=assessOfficialSourceFreshness({cutoffDate:"2026/12/24",retrievedAt:"2026-12-31",maxAgeDays:14});
  assert.equal(r.status,"WITHIN_CONFIGURED_WINDOW");
  assert.equal(r.ageDays,7);
});
test("marks old official cutoff stale",()=>{
  const r=assessOfficialSourceFreshness({cutoffDate:"民國 115 年 10 月 22 日",retrievedAt:"2026-12-31",maxAgeDays:14});
  assert.equal(r.status,"STALE_SOURCE_CUTOFF");
  assert.equal(r.ageDays,70);
});
test("does not claim freshness when cutoff is absent or future",()=>{
  assert.equal(assessOfficialSourceFreshness({retrievedAt:"2026-12-31"}).status,"FRESHNESS_UNKNOWN");
  assert.equal(assessOfficialSourceFreshness({cutoffDate:"2027-01-02",retrievedAt:"2026-12-31"}).status,"CUTOFF_AFTER_RETRIEVAL");
});
