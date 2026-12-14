import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEntityRows, rowsToCsv, renderEntityHtml, entityNotice } from '../src/entity-findings.mjs';
import { MANIFEST } from '../src/company-tax-manifest.mjs';

const D = new URL('../../../data/national-audit/company-tax-110-115/', import.meta.url);
const j = JSON.parse(readFileSync(new URL('company-financials.json', D), 'utf8'));
const fin = j.rows.map((a) => Object.fromEntries(j.cols.map((c, i) => [c, a[i]])));
const flags = JSON.parse(readFileSync(new URL('flags-all.json', D), 'utf8'));
const top = JSON.parse(readFileSync(new URL('flags-top.json', D), 'utf8')).top;

test('115 年：每筆旗標都有企業名稱、類型、指標、門檻與來源，依嚴重度排序（真實快照）', () => {
  assert.equal(flags.length, MANIFEST.flags_total);
  const rows = buildEntityRows(flags, fin, top, ['115']);
  const expected = flags.filter((f) => f[1] - 1911 === 115).length;
  assert.equal(rows.length, expected);
  assert.ok(rows.length > 100);
  for (const r of rows) {
    assert.ok(r.entity_name && r.entity_type === '企業' && r.entity_code);
    assert.ok(r.indicator && r.threshold && r.source_url.startsWith('https://mopsov.twse.com.tw/') && r.source_row);
    assert.equal(r.tax_id, null, '來源不含統編，不可編造');
    assert.ok(Number.isFinite(r.value));
  }
  const rank = { high: 3, medium: 2, low: 1 };
  for (let i = 1; i < rows.length; i++) assert.ok(rank[rows[i - 1].severity] >= rank[rows[i].severity]);
  const nanya = rows.find((r) => r.entity_code === '2408' && r.rule === 'YOY_MAD');
  assert.ok(nanya && nanya.entity_name === '南亞科' && nanya.value === 21704714 && nanya.baseline === 459602 && nanya.severity === 'high');
  assert.ok(nanya.cause.includes('稅前淨利'));
});

test('只依所選年度過濾；沒有該年度就回空，不用別年補', () => {
  assert.equal(buildEntityRows(flags, fin, top, ['999']).length, 0);
  const a = buildEntityRows(flags, fin, top, ['114']);
  assert.ok(a.every((r) => r.roc_year === '114'));
});

test('CSV 與 HTML：含統一編號欄（空白）、基金會與 115 年彙總說明', () => {
  const rows = buildEntityRows(flags, fin, top, ['115']).slice(0, 3);
  const csv = rowsToCsv(rows);
  assert.match(csv, /統一編號/);
  assert.equal(csv.trim().split('\n').length, 4);
  const html = renderEntityHtml(rows, ['115'], 100);
  assert.match(html, /南亞科|企業/);
  assert.match(entityNotice(['115']), /基金會.*沒有匯入/);
  assert.match(entityNotice(['115']), /115 年的國家審計資料.*彙總/);
  assert.doesNotMatch(entityNotice(['114']), /115 年的國家審計資料/);
});
