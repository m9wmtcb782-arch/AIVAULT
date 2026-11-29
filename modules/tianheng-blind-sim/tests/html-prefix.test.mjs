import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

test('ai-tax-jarvis-command.html 既有 1–296 行與 origin/main 完全一致，只在 </script> 之後新增', () => {
  const current = readFileSync(resolve(ROOT, 'ai-tax-jarvis-command.html'));
  const main = execFileSync('git', ['show', 'origin/main:ai-tax-jarvis-command.html'], { cwd: ROOT });
  const marker = Buffer.from('</script>\n');
  // 原始頁面第一個 </script> 仍是第 296 行；#98 之後 origin/main 尾端另有新增 script，不可用 lastIndexOf。
  const mainEnd = main.indexOf(marker);
  assert.ok(mainEnd >= 0);
  const mainPrefix = main.subarray(0, mainEnd + marker.length);
  const lineCount = mainPrefix.toString('utf8').slice(0, -1).split('\n').length;
  assert.equal(lineCount, 296);
  const curPrefix = current.subarray(0, mainPrefix.length);
  assert.ok(curPrefix.equals(mainPrefix), '既有 </script> 以前的位元組被改動了');
  const added = current.subarray(mainPrefix.length).toString('utf8');
  assert.match(added, /id="th-blind-sim"/);
  assert.match(added, /測試模型/);
  assert.match(added, /National Audit Public Dataset Repository/);
  assert.ok(added.includes('</body>'));
  // 後續修正可以縮短 </script> 之後的新增區；不得改動既有 1–296 行。
  assert.match(added, /id="thbs-home-link"/);
  assert.match(added, /href="aivault-home.html"/);
  assert.match(added, /🔙首頁/);
  assert.match(added, /data\/national-audit\/parsed\//);
  assert.equal(added.includes('3,179,601,069,573'), false);
  assert.equal(added.includes('3179601069573'), false);
  assert.match(added, /id="thbs-tianheng-issues"/);
  assert.match(added, /⚖️ 天衡AI 發現的問題/);
  assert.match(added, /id="thbs-tianheng-issues-jump"/);
  assert.match(added, /reasonTianheng/);
  assert.match(added, /id="thbs-sim-console"/);
  assert.match(added, /天衡×審計部 模擬控制台/);
  assert.match(added, /id="thbs-btn-import"/);
  assert.match(added, /id="thbs-btn-run"/);
  assert.match(added, /id="thbs-btn-export-pdf"/);
  assert.match(added, /exportLightProjectReport/);
  assert.match(added, /buildReportHtml/);
  assert.match(added, /fetchFiscalYears/);
  assert.match(added, /checkOfficialTableIntegrity/);
  assert.match(added, /thbs-report-frame/);
  assert.equal(added.includes('window.print('), false);
  assert.match(added, /child\.print\(/);
});
