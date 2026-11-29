import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkOfficialTableIntegrity } from '../src/integrity-check.mjs';

const shaA = 'a'.repeat(64);
const shaB = 'b'.repeat(64);

describe('checkOfficialTableIntegrity', () => {
  it('throws BLIND_VIOLATION if official findings or nao results are passed in', () => {
    assert.throws(() => checkOfficialTableIntegrity([], { officialFindings: [] }), { code: 'BLIND_VIOLATION' });
    assert.throws(() => checkOfficialTableIntegrity([], { baseline: {} }), { code: 'BLIND_VIOLATION' });
  });

  it('reports a real identity mismatch and stays silent when 審定＝決算＋修正', () => {
    const ok = checkOfficialTableIntegrity([{
      fiscal_year: '114', agency: '中央', account: '歲入', final_realized: 100, audit_adjustment: 7, audited: 107,
      source_sha256: shaA, extra: { table_title: '測' }
    }]);
    assert.equal(ok.length, 0);
    const bad = checkOfficialTableIntegrity([{
      fiscal_year: '114', agency: '中央', account: '歲入', final_realized: 100, audit_adjustment: 7, audited: 90,
      source_sha256: shaA, extra: { table_title: '測' }
    }]);
    assert.equal(bad.length, 1);
    assert.equal(bad[0].kind, 'identity_mismatch');
    assert.equal(bad[0].computed_value, 107);
    assert.equal(bad[0].reported_value, 90);
    assert.equal(bad[0].difference, 17);
    assert.match(bad[0].narrative, /研究議題，非違法結論/);
  });

  it('does not flag 合計 that equals leaf agencies when intermediate 各機關 subtotals are present', () => {
    const rows = [
      { fiscal_year: '110', agency: '合計', account: '歲入', audited: 100, source_sha256: shaA, extra: { table_title: '彙總' } },
      { fiscal_year: '110', agency: '中央政府', account: '歲入', audited: 60, source_sha256: shaA, extra: { table_title: '彙總' } },
      { fiscal_year: '110', agency: '直轄市各機關', account: '歲入', audited: 40, source_sha256: shaA, extra: { table_title: '彙總' } },
      { fiscal_year: '110', agency: '臺北市', account: '歲入', audited: 25, source_sha256: shaA, extra: { table_title: '彙總' } },
      { fiscal_year: '110', agency: '新北市', account: '歲入', audited: 15, source_sha256: shaA, extra: { table_title: '彙總' } },
    ];
    assert.equal(checkOfficialTableIntegrity(rows).length, 0);
  });

  it('flags a 合計 that does not equal the leaf sum', () => {
    const rows = [
      { fiscal_year: '110', agency: '合計', account: '歲入', audited: 90, source_sha256: shaA, extra: { table_title: '彙總' } },
      { fiscal_year: '110', agency: '中央政府', account: '歲入', audited: 60, source_sha256: shaA, extra: { table_title: '彙總' } },
      { fiscal_year: '110', agency: '臺北市', account: '歲入', audited: 40, source_sha256: shaA, extra: { table_title: '彙總' } },
    ];
    const findings = checkOfficialTableIntegrity(rows);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, 'subtotal_mismatch');
    assert.equal(findings[0].computed_value, 100);
    assert.equal(findings[0].reported_value, 90);
  });

  it('does not merge totals from two source files that happen to share a table title', () => {
    const rows = [
      { fiscal_year: '110', agency: '合計', account: '歲入', audited: 10, source_sha256: shaA, extra: { table_title: '彙總' } },
      { fiscal_year: '110', agency: '甲', account: '歲入', audited: 10, source_sha256: shaA, extra: { table_title: '彙總' } },
      { fiscal_year: '110', agency: '合計', account: '歲入', audited: 20, source_sha256: shaB, extra: { table_title: '彙總' } },
      { fiscal_year: '110', agency: '乙', account: '歲入', audited: 20, source_sha256: shaB, extra: { table_title: '彙總' } },
    ];
    assert.equal(checkOfficialTableIntegrity(rows).length, 0);
  });

  it('does not merge monthly and annual sheets of the same metric when each period 合計 is exact', () => {
    const sha = 'd'.repeat(64);
    const rows = [];
    for (const [period, sheet, total, a, b] of [
      ['114年1月', '1', 10, 6, 4],
      ['114年1-12月', '年', 100, 60, 40],
    ]) {
      rows.push(
        { fiscal_year: '114', agency: '合計', account: '審核會計報告(件)', final_realized: total, unit: '件', source_sha256: sha, extra: { period, sheet, table_title: '工作概況' } },
        { fiscal_year: '114', agency: '審計部', account: '審核會計報告(件)', final_realized: a, unit: '件', source_sha256: sha, extra: { period, sheet, table_title: '工作概況' } },
        { fiscal_year: '114', agency: '臺北市審計處', account: '審核會計報告(件)', final_realized: b, unit: '件', source_sha256: sha, extra: { period, sheet, table_title: '工作概況' } },
      );
    }
    assert.equal(checkOfficialTableIntegrity(rows).length, 0);
    const broken = rows.map((r) => (r.agency === '合計' && r.extra.sheet === '年' ? { ...r, final_realized: 90 } : r));
    const findings = checkOfficialTableIntegrity(broken);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].computed_value, 100);
    assert.equal(findings[0].reported_value, 90);
    assert.match(findings[0].narrative, /件/);
  });
});
