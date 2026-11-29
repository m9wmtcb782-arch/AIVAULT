import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collectCleanFiscalYears, isCleanFiscalYear, renderChapter7Html } from '../src/console-view.mjs';
import { compareFindings } from '../src/compare.mjs';
import { computeMetrics } from '../src/metrics.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PARSED = join(ROOT, 'data/national-audit/parsed');

function walkParsed(dir, acc = []) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) walkParsed(p, acc);
    else if (ent.name.endsWith('.json') && !ent.name.endsWith('.meta.json')) acc.push(p);
  }
  return acc;
}

test('isCleanFiscalYear 只接受兩至三碼純數字會計年度', () => {
  for (const y of ['110', '111', '112', '113', '114', '115', '90', '99']) {
    assert.equal(isCleanFiscalYear(y), true, y);
  }
  for (const y of ['110度', '1141-12月', '民國90至115', '114年度', '114年', '114年1-12月', '', '1141', '1', '2024', '  ', null, undefined]) {
    assert.equal(isCleanFiscalYear(y), false, String(y));
  }
});

test('collectCleanFiscalYears 忽略 manifest 期間雜值，只留 parsed fiscal_year', () => {
  const docs = [
    { fiscal_year: '114', records: [{ fiscal_year: '114' }, { fiscal_year: '113' }] },
    { fiscal_year: '110度', period: '民國90至115', year: '1141-12月', records: [{ fiscal_year: '110' }, { fiscal_year: '1141-12月' }, { fiscal_year: '民國90至115' }] },
    { records: [{ fiscal_year: '112' }] }
  ];
  assert.deepEqual(collectCleanFiscalYears(docs), ['110', '112', '113', '114']);
});

test('倉庫 parsed 檔的 fiscal_year 收集結果不含期間雜值，且含 110–114', () => {
  const docs = walkParsed(PARSED).map((p) => JSON.parse(readFileSync(p, 'utf8')));
  const years = collectCleanFiscalYears(docs);
  assert.deepEqual(years, ['110', '111', '112', '113', '114']);
  assert.equal(years.some((y) => /度|月|民國|至/.test(y) || y.length > 3), false);
});

test('第七章文案含比對指標、漏查率 COMPUTED、誤判率 BLOCKED、審計部側測試模型', async () => {
  const baseline = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/baseline/findings.json'), 'utf8'));
  const run = { findings: [{ subject_key: 'demo|114|中央|歲入', anomaly: true, fiscal_year: '114', agency: '中央', account: '歲入', evidence: [{ source_sha256: 'a'.repeat(64) }] }] };
  const cmp = compareFindings(run, { cases: [], origin: 'TEST_FIXTURE', test_fixture: true, disclaimer: '測試模型' });
  const metrics = computeMetrics(cmp, { officialBaseline: baseline });
  assert.equal(metrics.miss_rate.status, 'COMPUTED');
  assert.equal(metrics.false_positive_rate.status, 'BLOCKED');
  const html = renderChapter7Html(metrics, { naoIsTestFixture: true });
  assert.match(html, /測試模型/);
  assert.match(html, /比對指標/);
  assert.match(html, /共同 /);
  assert.match(html, /僅天衡 /);
  assert.match(html, /漏查率/);
  assert.match(html, /COMPUTED/);
  assert.match(html, /誤判率/);
  assert.match(html, /BLOCKED/);
  assert.doesNotMatch(html, /尚未執行模擬/);
});

test('metrics.mjs 不再匯入含 node:fs 的 baseline.mjs，瀏覽器可載入比對模組', async () => {
  const src = readFileSync(join(ROOT, 'modules/tianheng-blind-sim/src/metrics.mjs'), 'utf8');
  assert.match(src, /from '\.\/baseline-match\.mjs'/);
  assert.doesNotMatch(src, /from '\.\/baseline\.mjs'/);
  assert.doesNotMatch(src, /node:fs/);
  const matchSrc = readFileSync(join(ROOT, 'modules/tianheng-blind-sim/src/baseline-match.mjs'), 'utf8');
  assert.doesNotMatch(matchSrc, /node:/);
  const cmpSrc = readFileSync(join(ROOT, 'modules/tianheng-blind-sim/src/compare.mjs'), 'utf8');
  assert.doesNotMatch(cmpSrc, /node:/);
  // 實際載入 computeMetrics（模組圖不可碰到 fs）
  const { computeMetrics: cm } = await import(pathToFileURL(join(ROOT, 'modules/tianheng-blind-sim/src/metrics.mjs')).href);
  const empty = cm({ results: [], nao_is_test_fixture: true });
  assert.equal(empty.miss_rate.status, 'BLOCKED');
});

test('控制台頁面以 parsed fiscal_year 填年度、並把第七章寫成 renderChapter7Html 結果', () => {
  const html = readFileSync(join(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  const added = html.slice(html.indexOf('</script>\n') + '</script>\n'.length);
  assert.match(added, /fetchFiscalYears/);
  assert.match(added, /fetchRowsForYears/);
  assert.match(added, /renderChapter7Html/);
  assert.match(added, /thbs-ch7-body/);
  assert.match(added, /console-view\.mjs/);
  assert.doesNotMatch(added, /datasetYear/);
  assert.match(added, /test_fixture:\s*true/);
});
