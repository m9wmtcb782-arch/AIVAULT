#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createBlindSession, SOURCE_FORMAT } from '../src/index.mjs';
import { loadSourcePackage } from '../tests/helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const AUDIT = join(ROOT, 'data/national-audit');
const OUT_JSON = join(AUDIT, 'reports', 'tianheng-blind-sim-report.json');
const OUT_PDF = join(AUDIT, 'reports', 'tianheng-blind-sim-report.pdf');
const COPY_DIR = '/workspace/tianheng-blind-sim-output';

const manifest = JSON.parse(await readFile(join(AUDIT, 'manifest.json'), 'utf8'));
const session = createBlindSession({ actor: 'pipeline-20261129' });

async function loadParsed(rel) {
  return JSON.parse(await readFile(join(AUDIT, rel), 'utf8'));
}

const officialIds = [
  'NAO-114-TAX-SUPPLEMENT-REFUND',
  'NAO-114-FINAL-REVENUE-ADJUSTMENT',
  'NAO-114-FINAL-EXPENDITURE-CUT',
  'NAO-114-BUDGET-SUPERVISION',
  'NAO-114-PERFORMANCE-AUDIT',
  'NAO-114-GENERAL-AUDIT-WORK',
  'NAO-110-CENTRAL-FINAL-AUDIT-VOL1'
];
for (const id of officialIds) {
  const entry = manifest.datasets.find((d) => d.id === id);
  const parsed = await loadParsed(entry.parsed_file);
  await session.importOfficial(entry, parsed);
}

await session.importSource(await loadSourcePackage('mof-tax-budget-actual-16910.csv'));
await session.importSource(await loadSourcePackage('dgbas-114-revenue-expenditure-brief.xml'));

const tianheng = await session.runTianheng();
const officialBaselinePath = join(AUDIT, 'baseline/findings.json');
try {
  await session.importBaseline(officialBaselinePath);
} catch (err) {
  console.error('baseline import skipped:', err && err.message);
}


function fixtureFrom(findings) {
  const cases = [];
  const used = new Set();
  // overlap on some supplements and budget gaps
  for (const f of findings) {
    if (['official_supplement', 'budget_final_gap', 'official_revenue_adjustment'].includes(f.kind)) {
      cases.push({
        subject_key: f.subject_key,
        fiscal_year: f.fiscal_year,
        item: f.item,
        dimension: f.dimension,
        kind: f.kind,
        anomaly: f.anomaly,
        risk_level: f.risk_level,
        conclusion: f.conclusion,
        title: '【測試模型】' + f.title,
        facts: f.facts,
        evidence: f.evidence,
        recommendations: ['測試模型對照建議，不能當成審計部正式建議。'],
        claim_types: ['fact']
      });
      used.add(f.subject_key);
    }
  }
  // conflict: flip one audited_vs_budget if present, else first unused
  const flip = findings.find((f) => f.kind === 'audited_vs_budget') || findings.find((f) => !used.has(f.subject_key));
  if (flip) {
    cases.push({
      subject_key: flip.subject_key,
      fiscal_year: flip.fiscal_year,
      dimension: flip.dimension,
      kind: flip.kind,
      anomaly: false,
      risk_level: 'low',
      conclusion: 'no_anomaly',
      title: '【測試模型】此標的判定為無異常（故意相反，僅供驗證分歧分類）',
      facts: ['測試模型夾具故意與天衡相反，不是審計部意見。'],
      evidence: flip.evidence || [{ source_id: 'TEST_FIXTURE' }],
      claim_types: ['assumption']
    });
    used.add(flip.subject_key);
  }
  // nao-only
  cases.push({
    subject_key: '114|tax|測試模型獨有項目|fixture_only',
    fiscal_year: '114',
    dimension: 'tax',
    kind: 'fixture_only',
    anomaly: true,
    risk_level: 'medium',
    conclusion: 'anomaly_detected',
    title: '【測試模型】獨有案件，用來驗證「只有審計部 AI 發現」分類',
    facts: ['此案件僅存在於測試夾具。'],
    evidence: [{ source_id: 'TEST_FIXTURE', dataset_page: 'n/a' }],
    claim_types: ['assumption']
  });
  // insufficient: no evidence
  cases.push({
    subject_key: '114|budget|測試模型無證據|no_evidence',
    fiscal_year: '114',
    dimension: 'budget',
    kind: 'no_evidence',
    anomaly: true,
    risk_level: 'high',
    conclusion: 'anomaly_detected',
    title: '【測試模型】故意省略證據，用來驗證「證據不足」分類',
    facts: [],
    evidence: [],
    claim_types: ['assumption']
  });
  return {
    format: 'tianheng-nao-ai-results-v1',
    origin: 'TEST_FIXTURE',
    disclaimer: '這是測試夾具／測試模型，不是審計部 AI 的真實結果，也不是審計成果。僅供驗證交叉比對程式。',
    source_fingerprints: session.getSourceCatalog().map((s) => s.content_sha256),
    cases
  };
}

const fixture = fixtureFrom(tianheng.findings);
await mkdir(join(HERE, '../fixtures'), { recursive: true });
await writeFile(join(HERE, '../fixtures/nao-ai-results.test-fixture.json'), JSON.stringify(fixture, null, 2) + '\n');

await session.importNao(fixture);
const { comparison, metrics, report } = await session.runCompare();

await mkdir(join(AUDIT, 'reports'), { recursive: true });
await writeFile(OUT_JSON, JSON.stringify(report, null, 2) + '\n');

const py = spawnSync('python3', [join(ROOT, 'tools/tianheng-report/generate_report.py'), '--input', OUT_JSON, '--output', OUT_PDF, '--schema-dir', join(ROOT, 'docs/tianheng-audit')], { encoding: 'utf8' });
if (py.status !== 0) {
  console.error(py.stdout, py.stderr);
  process.exit(py.status || 1);
}

// verify PDF
const txt = spawnSync('pdftotext', ['-enc', 'UTF-8', OUT_PDF, '-'], { encoding: 'utf8' });
if (txt.status !== 0) process.exit(txt.status);
const text = txt.stdout;
const needed = ['天衡', '雙盲', 'SHA-256', '測試模型', 'BLOCKED', '封面', '目的與範圍', '資料來源', '風險分級', '限制與免責'];
const missing = needed.filter((k) => !text.includes(k));
if (missing.length) {
  console.error('PDF missing expected Chinese sections:', missing);
  process.exit(2);
}
if (text.replace(/\s/g, '').length < 400) {
  console.error('PDF text too short / possibly blank');
  process.exit(3);
}

await mkdir(COPY_DIR, { recursive: true });
spawnSync('cp', [OUT_PDF, join(COPY_DIR, 'tianheng-blind-sim-report.pdf')]);
spawnSync('cp', [OUT_JSON, join(COPY_DIR, 'tianheng-blind-sim-report.json')]);
const ppmDir = join(COPY_DIR, 'pdf-preview');
await mkdir(ppmDir, { recursive: true });
const ppm = spawnSync('pdftoppm', ['-png', '-r', '110', '-f', '1', '-l', '6', OUT_PDF, join(ppmDir, 'page')], { encoding: 'utf8' });
if (ppm.status !== 0) {
  console.error(ppm.stderr);
  process.exit(ppm.status || 4);
}

// mark simulated in a copy of manifest? do not rewrite raw; write reports index
const index = {
  generated_at: report.generated_at,
  sha256: report.sha256,
  pdf: 'data/national-audit/reports/tianheng-blind-sim-report.pdf',
  json: 'data/national-audit/reports/tianheng-blind-sim-report.json',
  tianheng_findings: tianheng.finding_count,
  metrics,
  nao_is_test_fixture: true,
  data_version: 'v1-20261129'
};
await writeFile(join(AUDIT, 'reports', 'index.json'), JSON.stringify(index, null, 2) + '\n');

console.log(JSON.stringify({
  ok: true,
  sha256: report.sha256,
  findings: tianheng.finding_count,
  classes: Object.fromEntries(
    ['both', 'tianheng_only', 'nao_only', 'conflict', 'insufficient'].map((c) => [c, (comparison.results.filter((r) => r.class === c).length)])
  ),
  metrics,
  pdf: OUT_PDF,
  pdf_bytes: (await import('node:fs')).statSync(OUT_PDF).size,
  pdf_chars: text.replace(/\s/g, '').length,
  copy: COPY_DIR
}, null, 2));
