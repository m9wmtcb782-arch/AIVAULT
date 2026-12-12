import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classify, kindOf, renderAll, renderItem } from '../src/source-status.mjs';
const J = (p) => JSON.parse(fs.readFileSync(new URL('../../../' + p, import.meta.url), 'utf8'));
const status = J('data/national-audit/source-status.json');
const blocked = J('scripts/national-audit/blocked_sources.json');
const manifest = J('data/national-audit/manifest.json');
const fetchLog = J('data/national-audit/fetch-log.json');

test('沒標分類的紀錄一律當「真正失敗」，不會被預設成沒事', () => {
  assert.equal(kindOf({ name: 'x' }), 'failed'); assert.equal(kindOf({ ui_kind: 'whatever' }), 'failed');
  assert.equal(kindOf({ ui_kind: 'unavailable' }), 'unavailable');
  assert.equal(classify([{ a: 1 }, { ui_kind: 'not_ingested' }]).failed.length, 1);
});
test('每筆來源狀態都有網址、最後檢查時間與具體原因，畫面不再出現空白「官方頁：。」', () => {
  assert.ok(status.failed_sources.length >= 1);
  for (const it of status.failed_sources) {
    assert.ok(it.dataset || it.official_url, it.name + ' 缺網址'); assert.ok(it.checked_at, it.name + ' 缺檢查時間');
    assert.ok((it.reason || '').length > 20, it.name + ' 缺具體原因');
    const h = renderItem(it); assert.ok(!/官方頁：<br>|官方頁：。/.test(h)); assert.ok(h.includes('最後檢查'));
  }
  assert.ok(!/官方頁：。/.test(renderAll(status.failed_sources)));
});
test('fetch-log 與 blocked_sources 的每個失敗都出現在 source-status（不隱藏）', () => {
  const names = new Set(status.failed_sources.map((x) => x.name)); const ids = new Set(status.failed_sources.map((x) => x.id));
  for (const b of blocked) assert.ok(names.has(b.name), '漏掉 ' + b.name);
  for (const [id, e] of Object.entries(fetchLog)) if (e.status && e.status !== 'DOWNLOADED') assert.ok(ids.has(id), '漏掉 fetch-log 失敗 ' + id);
});
test('manifest.blocked_sources 與 blocked_sources.json 一致', () => { assert.deepEqual(manifest.blocked_sources, blocked); });
test('已可連線的來源不得再標成「下載失敗」，官方不提供的要寫明原因', () => {
  const g = classify(status.failed_sources);
  for (const it of g.not_ingested) { assert.match(it.reason, /HTTP 200/); assert.match(it.reason, /CORS|Access-Control/); assert.match(it.reason, /尚未驗證/); }
  for (const it of g.unavailable) assert.ok(/不提供|擋住|防護/.test(it.reason));
});
test('真正失敗的來源仍然以紅色顯示（不被新分類吞掉）', () => {
  const h = renderAll([{ name: '假想來源', status: 'FAILED', official_url: 'https://example.test/x', reason: 'HTTP 404 找不到檔案，測試用', checked_at: '2026-12-13T00:00:00+08:00' }]);
  assert.match(h, /來源下載或解析失敗：假想來源/); assert.match(h, /真正失敗 1/); assert.match(h, /#662233/);
});
test('查證資料檔不存在時只問一次、回傳 null（尚未載入），不丟錯', async () => {
  const { loadVerdictDoc } = await import('../browser/tax-leads-data.mjs'); let n = 0;
  const f = async () => { n++; return { ok: false, status: 404 }; };
  assert.equal(await loadVerdictDoc(f), null); assert.equal(await loadVerdictDoc(f), null); assert.equal(n, 1);
});
