import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

test('手機版列表精簡：≤768px 才變橫列卡片，SHA 縮 8 碼可展開、時間縮短、長表分頁不丟資料（2026-12-01 整頁改版後不再要求只追加）', () => {
  const cur = readFileSync(resolve(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  const i = cur.indexOf('<!-- 追加區塊（2026-11-30）：手機版');
  assert.ok(i > 0);
  const block = cur.slice(i, cur.lastIndexOf('</body>'));
  const css = block.slice(block.indexOf('<style'), block.indexOf('</style>'));
  const mq = css.indexOf('@media (max-width:768px)');
  assert.ok(mq > 0);
  // 桌機只有「隱藏短版／按鈕」兩條規則；卡片樣式都在媒體查詢內
  assert.deepEqual(css.slice(0, mq).split('\n').filter((l) => l.includes('{')).map((l) => l.trim()), ['table[data-thm] .thm-short,[data-thm] .thm-short{display:none}', '.thm-morebtn{display:none}', '.thm-toggle{display:none}']);
  assert.match(css, /flex-wrap:wrap/);
  assert.match(css, /word-break:normal/);
  assert.match(block, /t\.slice\(0, 8\)/);
  assert.match(block, /<details class="thm-short">/);
  assert.match(block, /class="thm-full"/);
  assert.match(block, /顯示更多/);
  assert.match(block, /MutationObserver/);
  assert.equal(/\.remove\(\)/.test(block.replace('btn.remove()', '')), false, '不得刪除資料列');
});

test('手機 390px 實機檢查（WebKit）：不橫向捲動、沒有一字一行、表格欄寬 ≥ 3 字、之後才渲染的清單也轉成卡片；桌機不變', (t) => {
  let out;
  try { execFileSync('python3', ['-c', 'import playwright']); } catch { t.skip('沒有 Python Playwright'); return; }
  out = JSON.parse(execFileSync('python3', ['-B', resolve(ROOT, 'modules/tianheng-blind-sim/tests/mobile_layout_check.py'), ROOT], { timeout: 240000 }).toString().trim().split('\n').pop());
  assert.deepEqual(out.errors, []);
  assert.ok(out.scrollW <= out.W, `橫向捲動：${out.scrollW} > ${out.W}`);
  assert.deepEqual(out.squeezed, []);
  assert.deepEqual(out.narrowCells, []);
  assert.deepEqual(out.notConverted, []);
  assert.equal(out.toggle_open, true);
  assert.equal(out.sha_short_visible, true);
  assert.deepEqual(out.desktop, { fullShaVisible: true, shortHidden: true, tableHeadVisible: true });
});
