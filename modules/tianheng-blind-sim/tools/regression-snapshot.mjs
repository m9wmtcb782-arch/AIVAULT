#!/usr/bin/env node
/**
 * 產生／比對「固定模式」回歸快照。
 * 用法：node regression-snapshot.mjs <模組根目錄> [輸出檔]
 * 以指定模組根目錄（例如 main 的 checkout）的 src 跑同一批真實資料，記錄每個情境的發現數、發現內容 SHA-256、危險指數。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function snapshot(moduleRoot, options = {}) {
  const M = resolve(moduleRoot);
  const ROOT = resolve(M, '../..');
  const imp = (p) => import(pathToFileURL(join(M, p)).href);
  const { reasonTianheng } = await imp('src/reason.mjs');
  const { overallRiskIndex } = await imp('src/risk-index.mjs');
  const { parseMofTaxBudgetCsv, parseCsv } = await imp('src/parse.mjs');
  const { rowsToSources } = await imp('src/db-client.mjs');
  const { checkOfficialTableIntegrity } = await imp('src/integrity-check.mjs');
  const { importOfficialCatalogItem, importSourcePackage } = await imp('src/import.mjs');
  const { loadSourcePackage } = await imp('tests/helpers.mjs');
  const AUDIT = join(ROOT, 'data/national-audit');
  const sha = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
  const run = (sources) => reasonTianheng(sources, options.reasonOptions || {});
  const out = {};
  const record = (name, sources) => {
    const r = run(sources);
    const g = overallRiskIndex(r.findings);
    out[name] = { findings: r.findings.length, findings_sha256: sha(r.findings), risk_index: g.value, risk_scores_sha256: sha(g.scores), assumption_card_sha256: sha(r.assumption_card) };
  };

  const officialSummary = ['110', '111', '112', '113', '114'].map((y) => {
    const parsed = JSON.parse(readFileSync(join(AUDIT, `parsed/NAO-${y}-各級政府總決算修正及審定數額彙總.json`), 'utf8'));
    return { source: { source_id: `NAO-${y}-FINAL-AUDIT-SUMMARY`, content_sha256: parsed.sha256, dataset_page: parsed.official_page, original_filename: parsed.original_filename }, parsed };
  });
  record('official-summary-110-114', officialSummary);
  for (const s of officialSummary) record(`official-summary-${s.parsed.fiscal_year || s.source.source_id}`, [s]);

  const csv = readFileSync(join(AUDIT, 'raw/MOF-TAX-BUDGET-ACTUAL-16910.csv'), 'utf8');
  const parsed = parseMofTaxBudgetCsv(csv, { retrieved_at: '2026-11-29T02:00:00+08:00' });
  record('mof-full', [{ source: { source_id: 'MOF-TAX-BUDGET-ACTUAL-16910', content_sha256: 'd32289942780950eed0dc63ae7c5449bb4b15d6b7a89047dffe65b584b7ba3aa' }, parsed }]);
  const years = [...new Set(parsed.records.map((r) => r.fiscal_year))];
  for (const y of years) {
    const rows = parsed.records.filter((r) => r.fiscal_year === y).map((r, i) => ({
      dataset_id: 'MOF-TAX-BUDGET-ACTUAL-16910', fiscal_year: r.fiscal_year, agency: '財政部統計處', account: r.item,
      budget: r.budget_thousand, final_realized: r.actual_thousand, audited: null, audit_adjustment: null, unit: parsed.unit,
      source_sha256: 'd32289942780950eed0dc63ae7c5449bb4b15d6b7a89047dffe65b584b7ba3aa', extra: { ...r, doc_kind: parsed.kind, record_index: i }
    }));
    const datasets = [{ id: 'MOF-TAX-BUDGET-ACTUAL-16910', name: '全國賦稅收入實徵淨額與預算數之比較', agency: '財政部統計處', fiscal_year: null, sha256: rows[0].source_sha256, official_page: 'https://data.gov.tw/dataset/16910' }];
    record(`mof-db-${y}`, rowsToSources(datasets, rows));
  }

  const manifest = JSON.parse(readFileSync(join(AUDIT, 'manifest.json'), 'utf8'));
  const pipeline = [];
  for (const id of ['NAO-114-TAX-SUPPLEMENT-REFUND', 'NAO-114-FINAL-REVENUE-ADJUSTMENT', 'NAO-114-FINAL-EXPENDITURE-CUT', 'NAO-114-BUDGET-SUPERVISION', 'NAO-114-PERFORMANCE-AUDIT', 'NAO-114-GENERAL-AUDIT-WORK', 'NAO-110-CENTRAL-FINAL-AUDIT-VOL1']) {
    const e = manifest.datasets.find((d) => d.id === id);
    pipeline.push(await importOfficialCatalogItem(e, JSON.parse(readFileSync(join(AUDIT, e.parsed_file), 'utf8'))));
  }
  pipeline.push(await importSourcePackage(await loadSourcePackage('mof-tax-budget-actual-16910.csv'), { seenHashes: new Set() }));
  pipeline.push(await importSourcePackage(await loadSourcePackage('dgbas-114-revenue-expenditure-brief.xml'), { seenHashes: new Set() }));
  record('pipeline-run', pipeline);
  record('pipeline-plus-summary', pipeline.concat(officialSummary));

  // 表內數字檢核（網頁的整體危險指數來自這裡）：每個年度
  const rowsAll = parseCsv(readFileSync(join(AUDIT, 'parsed/all_records.csv'), 'utf8'));
  const head = rowsAll[0];
  const objs = rowsAll.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, ['budget', 'final_realized', 'audited', 'audit_adjustment'].includes(h) ? (r[i] === '' ? null : Number(r[i])) : r[i]])));
  for (const y of [...new Set(objs.map((o) => o.fiscal_year))].sort()) {
    const f = checkOfficialTableIntegrity(objs.filter((o) => o.fiscal_year === y));
    const g = overallRiskIndex(f);
    out[`integrity-${y}`] = { findings: f.length, findings_sha256: sha(f), risk_index: g.value, risk_scores_sha256: sha(g.scores) };
  }
  return out;
}

if (process.argv[2]) {
  const snap = await snapshot(process.argv[2]);
  const doc = { format: 'tianheng-fixed-mode-regression-v1', note: '由 origin/main 的天衡引擎對倉庫內真實資料產生；固定模式必須與此完全一致。', scenarios: snap };
  if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(doc, null, 2) + '\n');
  else console.log(JSON.stringify(doc, null, 2));
}
