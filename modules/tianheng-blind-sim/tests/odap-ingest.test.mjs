import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { classify, kindOf, renderAll, renderItem } from '../src/source-status.mjs';
const ROOT = new URL('../../../', import.meta.url);
const J = (p) => JSON.parse(fs.readFileSync(new URL(p, ROOT), 'utf8'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const man = J('data/national-audit/odap-manifest.json');
const fa = J('data/national-audit/final-amount-tables/final-amount-110-114.json');

test('odap 原始檔：115 個全部抓到、無失敗，gz 解壓後的 SHA-256 與清單相符，列數吻合', () => {
  assert.equal(man.failed.length, 0); assert.equal(man.files.length, 115);
  let rows = 0;
  for (const f of man.files) {
    const gz = fs.readFileSync(new URL('data/national-audit/' + f.file, ROOT));
    assert.equal(sha(gz), f.gz_sha256, f.file + ' gz SHA-256');
    const raw = zlib.gunzipSync(gz); assert.equal(sha(raw), f.raw_sha256, f.file + ' 原始 SHA-256');
    assert.equal(raw.length, f.raw_bytes); assert.equal(JSON.parse(raw.toString('utf8')).length, f.rows); rows += f.rows;
  }
  assert.equal(rows, 228830);
});
test('最終審定數額表：5 年度全部勾稽通過，來源 PDF 的 SHA-256 與檔案相符，每列標示來源頁', () => {
  assert.equal(fa.all_checks_pass, true);
  for (const [fy, y] of Object.entries(fa.years)) {
    assert.equal(y.rows.length, 17, fy);
    const pdf = fs.readFileSync(new URL('data/national-audit/' + y.source.file, ROOT)); assert.equal(sha(pdf), y.source.sha256, fy + ' PDF SHA-256');
    assert.ok(y.source.pdf_page >= 1 && y.source.page_label, fy + ' 缺來源頁');
    for (const r of y.rows) assert.equal(r.audit_adjustment, r.audited - r.final_realized, fy + ' ' + r.account + ' 審定數－決算數');
  }
});
test('ingested 分類：綠色顯示、不被當成失敗、摘要列出已納入數量，且不會被誤歸為「真正失敗」', () => {
  assert.equal(kindOf({ ui_kind: 'ingested' }), 'ingested');
  const st = J('data/national-audit/source-status.json').failed_sources;
  const g = classify(st); assert.equal(g.ingested.length, 2);
  for (const it of g.ingested) { assert.equal(it.status, 'INGESTED'); assert.match(it.reason, /odap-20261213/); assert.match(it.reason, /0 筆不符/); assert.match(it.reason, /REVERT\.sql/); assert.match(renderItem(it), /#1d6b36/); }
  assert.match(renderAll(st), /已納入資料庫 2/);
  assert.equal(g.failed.length, 0);
});
test('REVERT.sql 只刪 ODAP-／NAO-FINAL-AMOUNT- 資料集，不碰 RLS 與資料表', () => {
  const s = fs.readFileSync(new URL('data/national-audit/odap/REVERT.sql', ROOT), 'utf8');
  assert.match(s, /delete from public\.national_audit_public_datasets where id like 'ODAP-%' or id like 'NAO-FINAL-AMOUNT-%'/);
  assert.ok(!/drop |alter |disable row level|truncate/i.test(s.replace(/--.*$/gm, '')));
});
