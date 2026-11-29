import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFindings, computeMetrics, COMPARE_CLASSES } from '../src/index.mjs';

function finding(key, extra = {}) {
  return {
    subject_key: key,
    fiscal_year: '114',
    dimension: 'tax',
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

test('五類比對：共同、僅天衡、僅審計部側、相反、證據不足', () => {
  const tianheng = {
    findings: [
      finding('both-key'),
      finding('th-only'),
      finding('conflict-key', { anomaly: true, conclusion: 'anomaly_detected', risk_level: 'high' }),
      finding('thin-evidence', { facts: [], evidence: [] })
    ]
  };
  const nao = {
    origin: 'TEST_FIXTURE',
    test_fixture: true,
    cases: [
      finding('both-key'),
      finding('nao-only', { title: '【測試模型】獨有' }),
      finding('conflict-key', { anomaly: false, conclusion: 'no_anomaly', risk_level: 'low' }),
      finding('no-ev', { facts: [], evidence: [], title: '【測試模型】無證據' })
    ]
  };
  const cmp = compareFindings(tianheng, nao);
  const by = Object.fromEntries(cmp.results.map((r) => [r.subject_key, r.class]));
  assert.equal(by['both-key'], COMPARE_CLASSES.BOTH);
  assert.equal(by['th-only'], COMPARE_CLASSES.TIANHENG_ONLY);
  assert.equal(by['nao-only'], COMPARE_CLASSES.NAO_ONLY);
  assert.equal(by['conflict-key'], COMPARE_CLASSES.CONFLICT);
  assert.equal(by['no-ev'], COMPARE_CLASSES.INSUFFICIENT);
  assert.equal(by['thin-evidence'], COMPARE_CLASSES.INSUFFICIENT);
  assert.equal(cmp.nao_is_test_fixture, true);
  const m = computeMetrics(cmp);
  assert.equal(m.both_count, 1);
  assert.equal(m.tianheng_independent_count, 1);
  assert.equal(m.nao_independent_count, 1);
  assert.equal(m.conflict_count, 1);
  assert.equal(m.miss_rate.status, 'BLOCKED');
  assert.equal(m.false_positive_rate.status, 'BLOCKED');
  assert.match(m.note, /測試/);
});

test('未完成推理或未匯入時比對被阻擋', () => {
  assert.throws(() => compareFindings(null, { cases: [] }), { code: 'COMPARE_BLOCKED' });
  assert.throws(() => compareFindings({ findings: [] }, null), { code: 'COMPARE_BLOCKED' });
});
