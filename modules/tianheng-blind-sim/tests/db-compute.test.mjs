import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reasonTianheng } from '../src/reason.mjs';
import { checkOfficialTableIntegrity } from '../src/integrity-check.mjs';
import { overallRiskIndex } from '../src/risk-index.mjs';
import { rowsToSources, dbRowToCanonical, loadSupabaseConfig, fetchFiscalYears } from '../src/db-client.mjs';
import { parseMofTaxBudgetCsv } from '../src/parse.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function mofByYear(year) {
  const csv = readFileSync(join(ROOT, 'data/national-audit/raw/MOF-TAX-BUDGET-ACTUAL-16910.csv'), 'utf8');
  const parsed = parseMofTaxBudgetCsv(csv, { retrieved_at: '2026-11-29T02:00:00+08:00' });
  const records = parsed.records.filter((r) => r.fiscal_year === year);
  const rows = records.map((r, i) => ({
    dataset_id: 'MOF-TAX-BUDGET-ACTUAL-16910',
    fiscal_year: r.fiscal_year,
    agency: '財政部統計處',
    account: r.item,
    budget: r.budget_thousand,
    final_realized: r.actual_thousand,
    audited: null,
    audit_adjustment: null,
    unit: parsed.unit,
    source_sha256: 'd32289942780950eed0dc63ae7c5449bb4b15d6b7a89047dffe65b584b7ba3aa',
    extra: { ...r, doc_kind: parsed.kind, record_index: i }
  }));
  const datasets = [{
    id: 'MOF-TAX-BUDGET-ACTUAL-16910',
    name: '全國賦稅收入實徵淨額與預算數之比較',
    agency: '財政部統計處',
    fiscal_year: null,
    sha256: rows[0].source_sha256,
    official_page: 'https://data.gov.tw/dataset/16910'
  }];
  return { rows, datasets, sources: rowsToSources(datasets, rows), canonical: rows.map(dbRowToCanonical) };
}

describe('computation from DB-shaped official rows', () => {
  it('does not hardcode fiscal years inside the db client', () => {
    const src = readFileSync(join(ROOT, 'modules/tianheng-blind-sim/src/db-client.mjs'), 'utf8');
    assert.doesNotMatch(src, /fiscal_year\s*=\s*['"]11[0-5]['"]/);
    assert.doesNotMatch(src, /years\s*=\s*\[\s*['"]110['"]/);
  });

  it('different years recompute to different rule-engine output from the same official CSV', () => {
    const a = mofByYear('110');
    const b = mofByYear('114');
    assert.ok(a.rows.length > 0 && b.rows.length > 0);
    const fa = reasonTianheng(a.sources).findings;
    const fb = reasonTianheng(b.sources).findings;
    const keysA = fa.map((f) => f.subject_key).sort().join('|');
    const keysB = fb.map((f) => f.subject_key).sort().join('|');
    assert.notEqual(keysA, keysB);
    assert.ok(fa.every((f) => String(f.fiscal_year) === '110'));
    assert.ok(fb.every((f) => String(f.fiscal_year) === '114'));
  });

  it('integrity results change when the same DB row is altered, proving checks recompute', () => {
    const base = [{
      fiscal_year: '114', agency: '甲', account: '歲入',
      final_realized: 50, audit_adjustment: 2, audited: 52,
      source_sha256: 'c'.repeat(64), dataset_id: 'X', extra: { table_title: 't', doc_kind: 'demo' }
    }];
    assert.equal(checkOfficialTableIntegrity(base).length, 0);
    const tweaked = [{ ...base[0], audited: 40 }];
    const findings = checkOfficialTableIntegrity(tweaked);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].computed_value, 52);
    assert.equal(findings[0].reported_value, 40);
    const g0 = overallRiskIndex([]);
    const g1 = overallRiskIndex(findings);
    assert.equal(g0.value, 0);
    assert.ok(g1.value > 0);
  });

  it('loadSupabaseConfig and year fetch use the provided runtime / RPC, not baked-in years', async () => {
    const runtime = 'var SUPABASE_URL = "https://example.supabase.co";\nvar ANON_KEY = "test-anon-key";\n';
    const cfg = await loadSupabaseConfig(async () => ({ ok: true, text: async () => runtime }));
    assert.equal(cfg.url, 'https://example.supabase.co');
    assert.equal(cfg.key, 'test-anon-key');
    const years = await fetchFiscalYears(cfg, async (url, opts) => {
      assert.match(url, /\/rest\/v1\/rpc\/national_audit_fiscal_years$/);
      assert.equal(opts.method, 'POST');
      return { ok: true, json: async () => [{ fiscal_year: '112' }, { fiscal_year: '111' }] };
    });
    assert.deepEqual(years, ['111', '112']);
  });
});
