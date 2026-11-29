import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importSourcePackage, retrieveOfficialSource } from '../src/index.mjs';
import { retrieveOfficialSource as retrieve } from '../src/import.mjs';
import { loadSourcePackage } from './helpers.mjs';

test('匯入真實財政部 16910 快照並核對 SHA-256 與列數', async () => {
  const pkg = await loadSourcePackage('mof-tax-budget-actual-16910.csv');
  const result = await importSourcePackage(pkg);
  assert.equal(result.source.source_id, 'MOF-TAX-BUDGET-ACTUAL-16910');
  assert.equal(result.source.content_sha256, pkg.content_sha256);
  assert.ok(result.parsed.records.length > 100);
  const y114 = result.parsed.records.find((r) => r.fiscal_year === '114' && r.item === '總計');
  assert.ok(y114, '應含 114 年總計');
  assert.equal(typeof y114.actual_thousand, 'number');
  assert.equal(typeof y114.budget_thousand, 'number');
  const y115 = result.parsed.records.find((r) => r.fiscal_year === '115' && r.item === '總計');
  if (y115) assert.equal(y115.completeness, 'possibly_incomplete_current_year');
});

test('匯入真實主計總處 114 年決算簡明表', async () => {
  const pkg = await loadSourcePackage('dgbas-114-revenue-expenditure-brief.xml');
  const result = await importSourcePackage(pkg);
  assert.equal(result.parsed.kind, 'dgbas-central-final-brief-177589');
  const tax = result.parsed.records.find((r) => r.item.includes('稅課收入'));
  assert.ok(tax);
  assert.equal(tax.fiscal_year, '114');
  assert.equal(typeof tax.budget, 'number');
  assert.equal(typeof tax.final_account, 'number');
});

test('空資料被拒絕', async () => {
  await assert.rejects(() => importSourcePackage(''), { code: 'EMPTY_DATA' });
  await assert.rejects(() => importSourcePackage(null), { code: 'EMPTY_DATA' });
});

test('錯誤格式被拒絕', async () => {
  await assert.rejects(() => importSourcePackage('{'), { code: 'FORMAT_ERROR' });
  await assert.rejects(() => importSourcePackage('{"format":"nope"}'), { code: 'FORMAT_ERROR' });
  await assert.rejects(() => importSourcePackage('項目別,實徵淨額(千元)'), { code: 'FORMAT_ERROR' });
});

test('完整性錯誤：雜湊不符', async () => {
  const pkg = await loadSourcePackage('mof-tax-budget-actual-16910.csv');
  pkg.content_sha256 = '0'.repeat(64);
  await assert.rejects(() => importSourcePackage(pkg), { code: 'INTEGRITY_ERROR' });
});

test('重複資料被拒絕', async () => {
  const pkg = await loadSourcePackage('dgbas-114-revenue-expenditure-brief.xml');
  const first = await importSourcePackage(pkg);
  const seen = new Set([first.source.content_sha256]);
  await assert.rejects(() => importSourcePackage(pkg, { seenHashes: seen }), { code: 'DUPLICATE_DATA' });
});

test('服務失敗：下載函式拋錯或回傳空值', async () => {
  await assert.rejects(
    () => retrieve({ download_url: 'https://example.invalid' }, async () => { throw new Error('network down'); }),
    { code: 'SERVICE_FAILURE' }
  );
  await assert.rejects(
    () => retrieve({ download_url: 'https://example.invalid' }, async () => ''),
    { code: 'SERVICE_FAILURE' }
  );
});
