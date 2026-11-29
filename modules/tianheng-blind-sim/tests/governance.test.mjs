import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNoIllegalityConclusion } from '../src/index.mjs';

test('允許「不是違法判定」等排除用語，但拒絕實質違法結論', () => {
  assert.doesNotThrow(() => assertNoIllegalityConclusion([
    { case_id: 'ok', subject_key: 'k', rationale_summary: '列為待查項目。此為官方統計轉述，不是違法判定。', conclusion: 'anomaly_detected' }
  ]));
  assert.throws(
    () => assertNoIllegalityConclusion([
      { case_id: 'bad', subject_key: 'k', rationale_summary: '本案構成違法並應起訴。', conclusion: 'illegal' }
    ]),
    { code: 'GOVERNANCE_ILLEGALITY' }
  );
});
