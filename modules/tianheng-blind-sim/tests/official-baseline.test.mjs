import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOfficialFindingsBaseline } from '../src/baseline.mjs';
import { reasonTianheng } from '../src/reason.mjs';
import { compareFindings } from '../src/compare.mjs';
import { computeMetrics } from '../src/metrics.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const BASELINE = join(ROOT, 'data/national-audit/baseline/findings.json');

function loadOfficialSources() {
  return ['110', '111', '112', '113', '114'].map((y) => {
    const parsed = JSON.parse(readFileSync(
      join(ROOT, `data/national-audit/parsed/NAO-${y}-各級政府總決算修正及審定數額彙總.json`),
      'utf8'
    ));
    return {
      source: {
        source_id: `NAO-${y}-FINAL-AUDIT-SUMMARY`,
        content_sha256: parsed.sha256,
        dataset_page: parsed.official_page,
        original_filename: parsed.original_filename
      },
      parsed
    };
  });
}

test('官方 84 筆審核意見：天衡推理不得讀取基準；完成後可算漏查率，誤判率因無負例仍 BLOCKED', async () => {
  const loaded = await loadOfficialFindingsBaseline(BASELINE);
  assert.equal(loaded.present, true);
  assert.equal(loaded.origin, 'OFFICIAL_AUDIT_REPORT');
  assert.equal(loaded.cases.length, 84);
  assert.equal(loaded.cases.filter((c) => c.anomaly === true || c.anomaly == null).length, 84);
  assert.equal(loaded.cases.filter((c) => c.anomaly === false).length, 0);
  assert.ok(loaded.cases.every((c) => c.page >= 1 && /^[0-9a-f]{64}$/.test(c.source_sha256)));

  assert.throws(
    () => reasonTianheng(loadOfficialSources(), { officialBaseline: loaded }),
    { code: 'BLIND_VIOLATION' }
  );
  assert.throws(
    () => reasonTianheng(loadOfficialSources(), { findingsBaseline: loaded }),
    { code: 'BLIND_VIOLATION' }
  );

  const run = reasonTianheng(loadOfficialSources());
  assert.ok(run.findings.length >= 1);
  const leaked = (run.findings || []).some((f) =>
    String(f.subject_key || '').startsWith('NAO-112-114-PRSB') ||
    String(f.subject_key || '').startsWith('NAO-114-FLI') ||
    String(f.title || '').includes('就學貸款補助方案')
  );
  assert.equal(leaked, false);

  const cmp = compareFindings(run, { cases: [], origin: 'TEST_FIXTURE', disclaimer: '測試模型，不是官方審計部 AI 結果' });
  const m = computeMetrics(cmp, { officialBaseline: loaded });
  assert.equal(m.miss_rate.status, 'COMPUTED');
  assert.equal(m.miss_rate.baseline_anomaly_count, 84);
  assert.ok(m.miss_rate.tianheng >= 0 && m.miss_rate.tianheng <= 1);
  assert.equal(m.false_positive_rate.status, 'BLOCKED');
  assert.match(m.false_positive_rate.reason, /負例/);
});
