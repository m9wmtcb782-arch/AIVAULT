import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { decide, AUTO_DIR, POLICY } from '../tools/auto-update-weights.mjs';

test('自動更新：資料沒變就不重訓、不寫檔', () => {
  const r = decide({ write: false });
  assert.equal(r.skipped, true);
  assert.match(r.reason, /沒有變/);
});

test('自動更新：同一份資料決定性（權重檔 SHA 相同），只依驗證決定，寫出理由；目前維持固定', () => {
  const a = decide({ force: true, write: false }), b = decide({ force: true, write: false });
  assert.equal(a.doc.sha256, b.doc.sha256);
  assert.equal(a.doc.learned.provenance.official_findings_used, false);
  assert.deepEqual(a.doc.validation.years, [a.doc.learned.provenance.split.val[0], a.doc.learned.provenance.split.val[1]]);
  assert.ok(a.doc.learned.provenance.split.train[1] < a.doc.learned.provenance.split.val[0]);
  assert.equal(a.doc.gate.decision, 'keep_fixed');
  assert.ok(a.doc.gate.reasons.some((s) => s.includes('維持固定')));
  assert.equal(POLICY.max_recall_drop, 0.05);
  const committed = JSON.parse(readFileSync(join(AUTO_DIR, a.file), 'utf8'));
  assert.equal(committed.sha256, a.doc.sha256);
});

test('自動更新不覆寫 v1 權重檔', () => {
  const v1 = readFileSync(join(AUTO_DIR, '../tianheng-weights.v1.json'));
  decide({ force: true, write: false });
  assert.equal(createHash('sha256').update(readFileSync(join(AUTO_DIR, '../tianheng-weights.v1.json'))).digest('hex'), createHash('sha256').update(v1).digest('hex'));
});
