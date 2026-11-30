#!/usr/bin/env node
/**
 * 固定 vs 變動 vs 應需求變動：以天衡引擎端到端跑真實 16910 資料，比較 111–114 測試年度。
 * 標籤＝當年真實實徵結果套天衡規則（或嚴格門檻）。不使用 84 筆官方審核意見（BLOCKED）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reasonTianheng } from '../src/reason.mjs';
import { overallRiskIndex } from '../src/risk-index.mjs';
import { parseMofTaxBudgetCsv } from '../src/parse.mjs';
import { resolveWeights } from '../src/weights.mjs';
import { featuresFromRecords, ruleLabel, strictLabel } from '../../adaptive-weights/tasks/tianheng-tax.mjs';
import { binaryReport, roundReport } from '../../adaptive-weights/src/metrics.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const TEST_YEARS = ['111', '112', '113', '114'];

export function evaluate() {
  const doc = JSON.parse(readFileSync(join(ROOT, 'modules/tianheng-blind-sim/weights/tianheng-weights.v1.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const entry = manifest.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910');
  const csv = readFileSync(join(ROOT, 'data/national-audit/raw', entry.original_filename), 'utf8');
  const parsed = parseMofTaxBudgetCsv(csv, { retrieved_at: entry.downloaded_at });
  const sources = [{ source: { source_id: entry.id, content_sha256: entry.sha256, dataset_page: 'https://data.gov.tw/dataset/16910' }, parsed }];
  const rows = featuresFromRecords(parsed.records).rows.filter((r) => TEST_YEARS.includes(String(r.year)) && r.y != null);

  const modes = {
    fixed: resolveWeights(doc, { mode: 'fixed' }),
    mutable: resolveWeights(doc, { mode: 'mutable' }),
    on_demand_strict10: resolveWeights(doc, { mode: 'on_demand', overlay: 'strict10' }),
    auto_default: resolveWeights(doc, { mode: 'auto', request: {} }),
    auto_early_warning: resolveWeights(doc, { mode: 'auto', request: { early_warning: true } }),
    auto_strict_task: resolveWeights(doc, { mode: 'auto', request: { task: 'strict10' } })
  };
  const out = { test_years: TEST_YEARS, labelled_rows: rows.length, note_115: '115 年資料可能不完整，沒有標籤，只列出發現數與預警數，不算正確率。', modes: {} };
  for (const [name, W] of Object.entries(modes)) {
    const run = reasonTianheng(sources, { weights: W });
    const per = {};
    for (const y of [...TEST_YEARS, '115']) {
      const fy = run.findings.filter((f) => String(f.fiscal_year) === y);
      const rule = fy.filter((f) => f.kind !== 'learned_early_warning');
      const pred = fy.filter((f) => f.kind === 'learned_early_warning');
      per[y] = {
        rule_findings: rule.length,
        rule_anomalies: rule.filter((f) => f.anomaly).length,
        prediction_findings: pred.length,
        risk_index_rule_findings: overallRiskIndex(rule).value,
        risk_index_all_findings: overallRiskIndex(fy).value
      };
    }
    let task = null;
    if (run.early_warning) {
      const pmap = new Map(run.early_warning.scores.map((s) => [s.fiscal_year + '|' + s.item, s.p]));
      const p = rows.map((r) => pmap.get(String(r.year) + '|' + r.item));
      if (p.some((v) => v == null)) throw new Error('引擎沒有對所有測試列打分');
      task = {
        rule_anomaly: roundReport(binaryReport(rows.map((r) => r.y), p)),
        strict10: roundReport(binaryReport(rows.map((r) => r.y_strict), p))
      };
    } else {
      // 固定模式沒有事前預警；對照＝去年被固定門檻判異常就預測今年異常
      task = {
        note: '固定模式沒有事前預警能力；以「去年被固定門檻判異常→預測今年異常」當對照。',
        rule_anomaly: roundReport(binaryReport(rows.map((r) => r.y), rows.map((r) => (r.x[3] ? 0.99 : 0.01)))),
        strict10: roundReport(binaryReport(rows.map((r) => r.y_strict), rows.map((r) => (Math.abs(r.x[0]) > 0.1 ? 0.99 : 0.01))))
      };
    }
    out.modes[name] = { weights: run.weights, per_year: per, early_warning_task: task, early_warning_summary: run.early_warning && { ...run.early_warning, scores: run.early_warning.scores.length } };
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = evaluate();
  writeFileSync(join(ROOT, 'modules/tianheng-blind-sim/weights/eval-111-114.json'), JSON.stringify(r, null, 2) + '\n');
  for (const [k, v] of Object.entries(r.modes)) {
    console.log(k, v.weights.mode, v.weights.version_sha256.slice(0, 12), '|', v.weights.reason);
    console.log('  per_year', JSON.stringify(v.per_year));
    console.log('  rule task', JSON.stringify(v.early_warning_task.rule_anomaly));
    console.log('  strict task', JSON.stringify(v.early_warning_task.strict10));
  }
}
