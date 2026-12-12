import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const R = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const ui = R('../browser/pdf-export-ui.mjs');
const html = R('../../../ai-tax-jarvis-command.html');

test('iOS：分享必須由新的點擊同步呼叫——shareNow 內 navigator.share 之前沒有 await', () => {
  const m = /function shareNow\([\s\S]*?\n}\n/.exec(ui);
  assert.ok(m, 'shareNow 存在');
  assert.ok(!/\bawait\b/.test(m[0]), 'shareNow 不可 await');
  assert.ok(/navigator\.share\(/.test(m[0]));
});
test('iOS：產生完成後不在 await 之後自動 share／window.open／a.click（iOS 分支）', () => {
  const ios = /if \(isIOS\(\)\) \{[\s\S]*?\} else \{/.exec(ui)[0];
  assert.ok(!/window\.open|\.click\(\)|navigator\.share\(/.test(ios.replace(/shareNow\(file, name, host\)/g, '')), 'iOS 分支只顯示按鈕與連結');
  assert.ok(/thbs-pdf-share/.test(ios) && /thbs-pdf-open/.test(ui));
});
test('原本的「匯出 PDF」按鈕改走真正的 PDF 產生；列印版保留為備用按鈕', () => {
  assert.match(html, /id="thbs-btn-export-pdf"/);
  assert.match(html, /id="thbs-btn-print-view"/);
  const h = /getElementById\('thbs-btn-export-pdf'\)\.addEventListener\('click'[\s\S]*?\n  \}\);/.exec(html)[0];
  assert.match(h, /window\.__thbsExportPdf\('full'\)/);
});
test('稅收面板都有 PDF 匯出按鈕，且呼叫 tax 匯出', () => {
  assert.match(R('../browser/tax-monthly-panel.mjs'), /id="thtm-pdf"[\s\S]*__thbsExportPdf\('tax', root\)/);
  assert.match(R('../browser/tax-finer-panel.mjs'), /id="thtf-pdf"[\s\S]*__thbsExportPdf\('tax', root\)/);
});
test('頁面沒有被工具層污染的 <\\/script> 跳脫', () => { assert.ok(!html.includes('<\\/script>')); });
test('PDF 斷行：數字與檔名不從中間拆開', () => {
  const s = R('../browser/pdf-export.mjs');
  assert.match(s, /A-Za-z0-9\.,%/);
  assert.match(s, /stream\.push/);
});
