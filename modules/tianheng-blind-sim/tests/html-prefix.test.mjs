import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

test('ai-tax-jarvis-command.html 保留既有功能與識別碼；1–296 行凍結已由 2026-12-01 整頁改版指示解除', () => {
  const current = readFileSync(resolve(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  assert.match(current, /id="th-blind-sim"/);
  assert.match(current, /測試模型/);
  assert.match(current, /National Audit Public Dataset Repository/);
  assert.ok(current.includes('</body>'));
  assert.match(current, /id="thbs-home-link"/);
  assert.match(current, /href="aivault-home.html"/);
  assert.match(current, /返回首頁/);
  assert.match(current, /data\/national-audit\/parsed\//);
  assert.equal(current.includes('3,179,601,069,573'), false);
  assert.equal(current.includes('3179601069573'), false);
  assert.match(current, /id="thbs-tianheng-issues"/);
  assert.match(current, /⚖️ 天衡AI 發現的問題/);
  assert.match(current, /id="thbs-tianheng-issues-jump"/);
  assert.match(current, /reasonTianheng/);
  assert.match(current, /id="thbs-sim-console"/);
  assert.match(current, /天衡×審計部 模擬控制台/);
  assert.match(current, /id="thbs-btn-import"/);
  assert.match(current, /id="thbs-btn-run"/);
  assert.match(current, /id="thbs-btn-export-pdf"/);
  assert.match(current, /exportLightProjectReport/);
  assert.match(current, /buildReportHtml/);
  assert.match(current, /fetchFiscalYears/);
  assert.match(current, /checkOfficialTableIntegrity/);
  assert.match(current, /thbs-report-frame/);
  assert.equal(current.includes('window.print('), false);
  assert.match(current, /child\.print\(/);
  assert.match(current, /id="siafic-shell"/);
  assert.match(current, /data\/tianheng\/indicators-125\.json/);
});
