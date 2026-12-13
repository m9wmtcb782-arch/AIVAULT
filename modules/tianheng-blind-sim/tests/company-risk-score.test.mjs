import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { scoreFromX, FACTORS, LABEL } from '../src/company-risk-score.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const rd = (p) => JSON.parse(readFileSync(join(ROOT, 'data/national-audit/risk-backtest/', p), 'utf8'));
test('前端計分與建置腳本完全一致（每一檔重算相同）', () => {
  const cur = rd('scores-current.json'); assert.ok(cur.rows.length > 1000);
  for (const r of cur.rows) { const s = scoreFromX(r.x, cur.params); assert.equal(s.score, r.score, r.code); assert.equal(s.bucket, r.bucket, r.code); }
});
test('參數有版本、因子齊全、標示非投資建議', () => {
  const p = rd('params.json'); assert.match(p.v1.version, /^risk-v1/); assert.match(p.v2.version, /^risk-v2/);
  for (const k of FACTORS) { assert.ok(k in p.v1.weights); assert.ok(k in p.v2.weights); }
  assert.equal(rd('backtest.json').label, LABEL);
});
test('回測：時間切分（訓練 110–111、驗證 112、保留測試 113）且四個截點都有樣本', () => {
  const b = rd('backtest.json'); assert.deepEqual(b.v2.params.train, [110, 111]); assert.deepEqual(b.v2.params.test, [113]);
  for (const k of ['train_110_111', 'validation_112', 'test_113']) { assert.ok(b.v1.by_set[k].n > 500); assert.ok(b.v1.by_set[k].auc > 0); }
  assert.ok(b.case_studies.some((c) => c.code === '2603') && b.case_studies.some((c) => c.code === '0050'));
});
test('頁面有風險評估區塊並載入面板', () => {
  const h = readFileSync(join(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  assert.match(h, /id="thrk-panel"/); assert.match(h, /risk-backtest-panel\.mjs/);
});
