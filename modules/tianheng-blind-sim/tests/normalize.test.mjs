import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCanonicalRecords, reasonTianheng } from '../src/index.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const parsed114 = JSON.parse(readFileSync(
  join(ROOT, 'data/national-audit/parsed/NAO-114-各級政府總決算修正及審定數額彙總.json'),
  'utf8'
));

test('官方寬表正規化為標準欄位，且 114 年中央歲入審定數與原文一致', () => {
  const rows = toCanonicalRecords(parsed114);
  assert.equal(rows.length, 24 * 3);
  const rec = rows.find((r) => r.agency === '中央' && r.account === '歲入' && r.fiscal_year === '114');
  assert.ok(rec);
  assert.equal(rec.budget, null);
  assert.equal(rec.final_realized, 3177653113940);
  assert.equal(rec.audit_adjustment, 1947955633);
  assert.equal(rec.audited, 3179601069573);
  assert.equal(rec.source_sha256, 'ac80d0344d5843152ab66721919a1a14e6b02cc6262d8a7a5e68461a39398f95');
  for (const key of ['fiscal_year', 'agency', 'account', 'budget', 'final_realized', 'audited', 'audit_adjustment', 'source_sha256']) {
    assert.ok(key in rec, key);
  }
});

test('天衡對真實審定彙總做十步推理，且不接收審計部 AI 結論', async () => {
  const src = {
    source: {
      source_id: 'NAO-114-FINAL-AUDIT-SUMMARY',
      content_sha256: parsed114.sha256,
      dataset_page: parsed114.official_page,
      original_filename: parsed114.original_filename
    },
    parsed: parsed114
  };
  const run = reasonTianheng([src]);
  assert.equal(run.engine.model_status, 'BLOCKED');
  assert.equal(run.reasoning_steps.length, 10);
  assert.deepEqual(run.reasoning_steps.map((s) => s.name), [
    '完整性', '數字與單位', '預決算差異', '跨年度', '跨機關',
    '異常偵測', '證據追溯', '風險分級', '改善建議', '歷史案例驗證'
  ]);
  const budgetStep = run.reasoning_steps.find((s) => s.name === '預決算差異');
  assert.equal(budgetStep.status, 'insufficient');
  assert.ok(run.findings.some((f) => f.kind === 'budget_absent'));
  assert.ok(run.findings.every((f) => f.legality_judgment !== 'illegal'));
  assert.ok(run.findings.some((f) => (f.evidence || []).some((e) => e.source_sha256 === parsed114.sha256)));
});
