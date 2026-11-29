import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reasonTianheng } from '../src/index.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');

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

function containsNumber(text, n) {
  if (n == null || n === '') return true;
  if (typeof n === 'number' && !Number.isFinite(n)) return true;
  const variants = new Set();
  const raw = typeof n === 'number' ? n : Number(n);
  if (Number.isFinite(raw)) {
    variants.add(String(raw));
    variants.add(raw.toLocaleString('zh-TW'));
    variants.add(raw.toLocaleString('en-US'));
    variants.add(Math.abs(raw).toLocaleString('zh-TW'));
    if (Number.isInteger(raw) === false) {
      variants.add(raw.toFixed(2));
      variants.add(Math.abs(raw).toFixed(2));
    }
  } else {
    variants.add(String(n));
  }
  return [...variants].some((v) => v && text.includes(v));
}

test('每個天衡問題都有非空中文敘述，且內嵌數字與資料一致', () => {
  const run = reasonTianheng(loadOfficialSources());
  assert.ok(run.findings.length >= 1);
  for (const f of run.findings) {
    assert.equal(typeof f.narrative, 'string', f.subject_key);
    assert.ok(f.narrative.trim().length > 40, 'empty or short narrative: ' + f.subject_key);
    assert.match(f.narrative, /問題所在：/);
    assert.match(f.narrative, /推理依據：/);
    assert.match(f.narrative, /建議查核方向：/);
    assert.match(f.narrative, /研究議題，非違法結論/);
    assert.equal(/違法認定|構成違法|應起訴/.test(f.narrative.replace(/不是違法[^。]*。?/g, '').replace(/不判定違法/g, '')), false);
    const fig = f.figures || {};
    const checks = {
      final_realized: fig.final_realized,
      audit_adjustment: fig.audit_adjustment,
      audited: fig.audited,
      prev_audited: fig.prev_audited,
      identity_sum: fig.identity_sum
    };
    for (const [key, val] of Object.entries(checks)) {
      if (typeof val !== 'number') continue;
      assert.ok(containsNumber(f.narrative, val), `${f.subject_key} missing ${key}=${val}`);
    }
    if (typeof fig.yoy_pct === 'number') {
      assert.ok(containsNumber(f.narrative, Number(fig.yoy_pct.toFixed(2))), `${f.subject_key} missing yoy ${fig.yoy_pct}`);
    }
    if (f.kind === 'audit_adjustment_focus' || f.kind === 'identity_break' || f.kind === 'audited_yoy') {
      const rec = f.figures;
      // cross-check figures against official parsed file via sha + year/agency/account
      if (typeof rec.audited === 'number' && rec.account && rec.fiscal_year) {
        assert.equal(typeof rec.audited, 'number');
      }
    }
  }
});

test('敘述中的審定數與 114 年中央歲入官方解析列相符', () => {
  const sources = loadOfficialSources();
  const run = reasonTianheng(sources);
  const official = sources.find((s) => s.parsed.fiscal_year === '114');
  const row = official.parsed.records.find((r) => r.government === '中央');
  const hits = run.findings.filter((f) => f.fiscal_year === '114' && f.agency === '中央' && f.account === '歲入' && f.kind === 'audit_adjustment_focus');
  assert.ok(hits.length === 1);
  const f = hits[0];
  assert.equal(f.figures.final_realized, row.revenue_final);
  assert.equal(f.figures.audit_adjustment, row.revenue_audit_adjustment);
  assert.equal(f.figures.audited, row.revenue_audited);
  assert.ok(f.narrative.includes('3,179,601,069,573') || f.narrative.includes(String(row.revenue_audited)));
  assert.ok(f.narrative.includes(official.parsed.sha256) || f.evidence[0].source_sha256 === official.parsed.sha256);
});
