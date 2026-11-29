import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { amountFactor, findingRiskScore, overallRiskIndex, RISK_FORMULA_ZH } from '../src/risk-index.mjs';

describe('risk-index', () => {
  it('returns G=0 with an honest note when there are no findings', () => {
    const g = overallRiskIndex([]);
    assert.equal(g.value, 0);
    assert.equal(g.n, 0);
    assert.match(g.note, /沒有發現表內數字不符/);
    assert.equal(g.formula, RISK_FORMULA_ZH);
  });

  it('recomputes from the finding amounts; different diffs change the score', () => {
    const low = findingRiskScore({ risk_level: 'low', difference: 0 });
    const mid = findingRiskScore({ risk_level: 'low', difference: 1e9 });
    const hi = findingRiskScore({ risk_level: 'critical', difference: 1e9 });
    assert.ok(mid > low);
    assert.ok(hi > mid);
    assert.equal(amountFactor(1e9), 1);
    const g = overallRiskIndex([
      { subject_key: 'a', risk_level: 'high', difference: 100 },
      { subject_key: 'b', risk_level: 'low', difference: 0 }
    ]);
    assert.equal(g.n, 2);
    assert.ok(g.value > 0 && g.value <= 100);
  });
});
