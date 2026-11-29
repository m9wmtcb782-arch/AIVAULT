import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, sha256Hex, canonicalJson } from '../src/index.mjs';

test('報告含指紋且同一輸入可重算相同 SHA-256', async () => {
  const input = {
    sources: [{ source: { source_id: 'X', content_sha256: 'a'.repeat(64), title: 't', agency: 'a', period: '114', dataset_page: 'u', record_count: 1 } }],
    tianheng: { findings: [{ subject_key: 'k', title: '示範', risk_level: 'low', evidence: [{ source_id: 'X' }], facts: ['f'] }] },
    comparison: { results: [], nao_origin: 'TEST_FIXTURE', nao_is_test_fixture: true },
    metrics: { miss_rate: { status: 'BLOCKED' }, false_positive_rate: { status: 'BLOCKED' } },
    log: [{ at: '2026-11-29T00:00:00.000Z', action: 'test', version: 'v1' }]
  };
  const a = await buildReport(input);
  const b = await buildReport(input);
  assert.equal(a.format, 'tianheng-blind-sim-report-v1');
  assert.equal(a.sha256, b.sha256);
  assert.equal(a.nao_is_test_fixture, true);
  const again = await sha256Hex(canonicalJson({
    format: a.format,
    sources: a.sources,
    tianheng_findings: a.tianheng_findings,
    integrity_findings: a.integrity_findings,
    risk_index: a.risk_index,
    comparison: a.comparison,
    metrics: a.metrics,
    engine: a.engine
  }));
  assert.equal(again, a.sha256);
  assert.equal(a.sha256.length, 64);
});
