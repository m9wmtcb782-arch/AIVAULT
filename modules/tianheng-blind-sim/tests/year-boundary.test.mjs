import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yearCompleteness } from '../src/parse.mjs';

test('年度完整性以台北時間判斷：台北 1 月 1 日凌晨已是新的一年', () => {
  // 2027-01-01 03:00 台北＝2026-12-31 19:00 UTC；修正前會誤判成 115 年仍是當年
  assert.equal(yearCompleteness('116', '2027-01-01T03:00:00+08:00'), 'possibly_incomplete_current_year');
  assert.equal(yearCompleteness('115', '2027-01-01T03:00:00+08:00'), 'complete_year_expected');
  // 台北 12 月 31 日 23:59 仍是 115 年
  assert.equal(yearCompleteness('115', '2026-12-31T23:59:00+08:00'), 'possibly_incomplete_current_year');
  assert.equal(yearCompleteness('116', '2026-12-31T23:59:00+08:00'), 'future_or_unknown');
  // 既有下載時間的結果不變
  assert.equal(yearCompleteness('115', '2026-11-29T10:27:54+08:00'), 'possibly_incomplete_current_year');
  assert.equal(yearCompleteness('114', '2026-11-29T10:27:54+08:00'), 'complete_year_expected');
});
