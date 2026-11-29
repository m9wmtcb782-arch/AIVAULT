import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createBlindSession, reasonTianheng, importNaoResults, NAO_FORMAT } from '../src/index.mjs';
import { loadSourcePackage } from './helpers.mjs';

const SRC = dirname(fileURLToPath(import.meta.url));

function fixtureNao(cases) {
  return {
    format: NAO_FORMAT,
    origin: 'TEST_FIXTURE',
    disclaimer: '這是測試夾具，不是審計部 AI 的真實結果，也不是審計成果。',
    source_fingerprints: ['test'],
    cases
  };
}

test('reasonTianheng 若被傳入審計部 AI 答案必須失敗', () => {
  assert.throws(
    () => reasonTianheng([], { nao_results: [{ subject_key: 'x' }] }),
    { code: 'BLIND_VIOLATION' }
  );
  assert.throws(
    () => reasonTianheng([], { auditOfficeAi: {} }),
    { code: 'BLIND_VIOLATION' }
  );
});

test('推理模組原始碼不讀取審計部 AI 結果欄位', async () => {
  const text = await readFile(join(SRC, '../src/reason.mjs'), 'utf8');
  assert.match(text, /盲測隔離/);
  assert.match(text, /BLIND_VIOLATION/);
  const stripped = text.replace(/const forbidden = \[[\s\S]*?BLIND_VIOLATION[\s\S]*?throw err;\s*\}/, '');
  assert.equal(/vault\.nao|nao\.cases|nao_results/.test(stripped), false);
});

test('工作階段在天衡完成前不會露出審計部 AI 案件', async () => {
  const session = createBlindSession({ actor: 'test' });
  await session.importSource(await loadSourcePackage('dgbas-114-revenue-expenditure-brief.xml'));
  const visible = await session.importNao(fixtureNao([
    {
      subject_key: '114|budget|財產收入|budget_final_gap',
      anomaly: true,
      risk_level: 'critical',
      conclusion: 'anomaly_detected',
      evidence: [{ source_id: 'TEST' }],
      facts: ['測試夾具列']
    }
  ]));
  assert.equal(visible.findings_visible, false);
  assert.equal(visible.case_count, 1);
  assert.equal(session.naoOriginVisible().findings_visible, false);
  assert.equal(typeof session.getNaoCases, 'undefined');
  await assert.rejects(() => session.runCompare(), { code: 'COMPARE_BLOCKED' });
  const run = await session.runTianheng();
  assert.ok(run.finding_count >= 1);
  const compared = await session.runCompare();
  assert.ok(compared.report.sha256);
  assert.equal(compared.report.nao_is_test_fixture, true);
});

test('審計部 AI 結果封存後不得覆寫', async () => {
  const session = createBlindSession();
  await session.importNao(fixtureNao([
    { subject_key: 'a', anomaly: true, evidence: [{ source_id: 'T' }], facts: ['x'] }
  ]));
  await assert.rejects(
    () => session.importNao(fixtureNao([
      { subject_key: 'b', anomaly: false, evidence: [{ source_id: 'T' }], facts: ['y'] }
    ])),
    { code: 'NAO_IMMUTABLE' }
  );
});

test('測試夾具必須自我標示，否則拒絕', async () => {
  await assert.rejects(
    () => importNaoResults({
      format: NAO_FORMAT,
      origin: 'TEST_FIXTURE',
      disclaimer: '正式結果',
      source_fingerprints: [],
      cases: []
    }),
    { code: 'FORMAT_ERROR' }
  );
});

test('推理模組原始碼不讀取官方審核意見基準檔', async () => {
  const text = await readFile(join(SRC, '../src/reason.mjs'), 'utf8');
  assert.equal(text.includes('data/national-audit/baseline/findings.json'), false);
  assert.equal(text.includes('loadOfficialFindingsBaseline'), false);
  assert.match(text, /官方審核意見基準/);
  assert.throws(
    () => reasonTianheng([{ parsed: { kind: 'dgbas-central-final-brief-177589', records: [] } }], { humanBaseline: { cases: [] } }),
    { code: 'BLIND_VIOLATION' }
  );
});
