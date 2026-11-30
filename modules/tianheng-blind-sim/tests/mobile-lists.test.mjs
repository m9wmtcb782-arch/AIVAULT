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
  // 純新增：main 的每一行都依序出現在目前檔案中（沒有刪改既有行）
  const cl = cur.split('\n'); let k = 0;
  for (const line of main.split('\n')) { while (k < cl.length && cl[k] !== line) k++; assert.ok(k < cl.length, '既有行被改動：' + line.slice(0, 60)); k++; }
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

test('手機 390px 導覽鈕（WebKit）：四個鈕在頁首自己一列，任何捲動位置都不蓋住內容，且都還能用；只追加', (t) => {
  try { execFileSync('python3', ['-c', 'import playwright']); } catch { t.skip('沒有 Python Playwright'); return; }
  const page = readFileSync(resolve(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  assert.match(page, /id="thm-mobile-nav-css"/);
  assert.match(page, /#thm-navbar\{display:contents\}/);
  const out = JSON.parse(execFileSync('python3', ['-B', resolve(ROOT, 'modules/tianheng-blind-sim/tests/mobile_nav_check.py'), ROOT], { timeout: 240000 }).toString().trim().split('\n').pop());
  assert.deepEqual(out.errors, []);
  assert.equal(out.positions.length, 5);
  for (const p of out.positions) {
    assert.equal(p.hitCount, 0, `${p.name}（scrollY=${p.scrollY}）被蓋住：${p.hits.join('、')}`);
    assert.equal(p.buttons.length, 4);
    assert.ok(p.scrollW <= 390, `橫向捲動 ${p.scrollW}`);
  }
  const top = out.positions[0].buttons;
  assert.ok(top.every((b) => b.y >= 0 && b.y + b.h <= 80 && b.x >= 0 && b.x + b.w <= 390), JSON.stringify(top));
  for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) {
    const a = top[i], b = top[j];
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, '按鈕彼此重疊');
  }
  assert.equal(out.home_href, 'aivault-home.html');
  assert.deepEqual(out.jumps, { 'thbs-audit-data-jump': true, 'thbs-tianheng-issues-jump': true, 'thbs-sim-console-jump': true });
});
