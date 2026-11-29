import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  importOfficialFindingsBaseline,
  loadOfficialFindingsBaseline,
  computeMetrics,
  compareFindings,
  reasonTianheng,
  createBlindSession,
  BASELINE_FORMAT
} from '../src/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, '../fixtures/official-findings.baseline.test-fixture.json');

function finding(key, extra = {}) {
  return {
    subject_key: key,
    fiscal_year: '114',
    agency: '中央',
    account: '歲入',
    kind: 'test',
    anomaly: true,
    risk_level: 'medium',
    conclusion: 'anomaly_detected',
    title: key,
    facts: ['事實'],
    evidence: [{ source_id: 'SRC' }],
    ...extra
  };
}

test('沒有基準檔時漏查率與誤判率為 BLOCKED', async () => {
  const loaded = await loadOfficialFindingsBaseline(join(HERE, 'no-such-baseline.json'));
  assert.equal(loaded.present, false);
  const cmp = compareFindings({ findings: [finding('both-key')] }, {
    origin: 'TEST_FIXTURE',
    test_fixture: true,
    cases: [finding('both-key')]
  });
  const m = computeMetrics(cmp);
  assert.equal(m.miss_rate.status, 'BLOCKED');
  assert.equal(m.false_positive_rate.status, 'BLOCKED');
});

test('測試夾具基準存在時可計算漏查率；無負例則誤判率仍 BLOCKED，有負例則可計算', async () => {
  const baseline = await importOfficialFindingsBaseline(await readFile(FIXTURE, 'utf8'));
  assert.equal(baseline.present, true);
  assert.equal(baseline.test_fixture, true);
  assert.equal(baseline.format, BASELINE_FORMAT);
  assert.equal(baseline.cases[0].page, 12);
  assert.match(baseline.cases[0].source_sha256, /^[0-9a-f]{64}$/);

  const tianheng = {
    findings: [
      finding('both-key'),
      finding('fp-key', { agency: '測試機關', account: '負例' })
    ]
  };
  const nao = {
    origin: 'TEST_FIXTURE',
    test_fixture: true,
    cases: [finding('both-key')]
  };
  const cmp = compareFindings(tianheng, nao);
  const m = computeMetrics(cmp, { officialBaseline: baseline });
  assert.equal(m.miss_rate.status, 'COMPUTED');
  // both-key found, miss-key missing → 1/2
  assert.equal(m.miss_rate.tianheng, 0.5);
  assert.equal(m.false_positive_rate.status, 'COMPUTED');
  assert.equal(m.false_positive_rate.tianheng, 0.5);
});

test('天衡推理若被傳入基準或來源中夾帶基準必須失敗', () => {
  assert.throws(() => reasonTianheng([], { officialBaseline: { cases: [] } }), { code: 'BLIND_VIOLATION' });
  assert.throws(() => reasonTianheng([], { baseline: { cases: [] } }), { code: 'BLIND_VIOLATION' });
  assert.throws(() => reasonTianheng([
    { parsed: { kind: 'tianheng-official-audit-findings-baseline-v1', records: [] } }
  ]), { code: 'BLIND_VIOLATION' });
});

test('工作階段可在推理前匯入基準，但推理函數不會看到基準內容', async () => {
  const { loadSourcePackage } = await import('./helpers.mjs');
  const session = createBlindSession({ actor: 'baseline-test' });
  const visible = await session.importBaseline(await readFile(FIXTURE, 'utf8'));
  assert.equal(visible.present, true);
  assert.equal(visible.findings_visible, false);
  assert.equal(typeof session.getBaselineCases, 'undefined');
  await session.importSource(await loadSourcePackage('dgbas-114-revenue-expenditure-brief.xml'));
  const run = await session.runTianheng();
  assert.ok(run.finding_count >= 1);
  const leaked = (run.findings || []).some((f) => String(f.title || '').includes('用來驗證漏查') || String(f.title || '').includes('官方審核意見'));
  assert.equal(leaked, false);
});
