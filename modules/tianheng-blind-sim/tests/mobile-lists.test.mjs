import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

test('手機版列表精簡：只追加（1–296 行與 main 相同、既有內容不刪），≤768px 才變橫列卡片，SHA 縮 8 碼可展開、時間縮短、長表分頁不丟資料', () => {
  const cur = readFileSync(resolve(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  const main = execFileSync('git', ['show', 'origin/main:ai-tax-jarvis-command.html'], { cwd: ROOT }).toString('utf8');
  assert.equal(cur.split('\n').slice(0, 296).join('\n'), main.split('\n').slice(0, 296).join('\n'));
  const i = cur.indexOf('<!-- 追加區塊（2026-11-30）：手機版');
  assert.ok(i > 0);
  // 追加區塊之外與 main 完全相同（純新增）
  const block = cur.slice(i, cur.lastIndexOf('</body>'));
  assert.equal(cur.replace(block, ''), main);
  const css = block.slice(block.indexOf('<style'), block.indexOf('</style>'));
  const mq = css.indexOf('@media (max-width:768px)');
  assert.ok(mq > 0);
  // 桌機只有「隱藏短版／按鈕」兩條規則；卡片樣式都在媒體查詢內
  assert.deepEqual(css.slice(0, mq).split('\n').filter((l) => l.includes('{')).map((l) => l.trim()), ['table[data-thm] .thm-short{display:none}', '.thm-morebtn{display:none}']);
  assert.match(css, /flex-wrap:wrap/);
  assert.match(css, /word-break:normal/);
  assert.match(block, /t\.slice\(0, 8\)/);
  assert.match(block, /<details class="thm-short">/);
  assert.match(block, /class="thm-full"/);
  assert.match(block, /顯示更多/);
  assert.match(block, /MutationObserver/);
  assert.equal(/\.remove\(\)/.test(block.replace('btn.remove()', '')), false, '不得刪除資料列');
});
